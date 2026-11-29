import { createHash, createHmac, randomUUID } from "node:crypto";
import prisma from "../config/prisma.js";
import { config } from "../config/env.js";
import { setDimsForSku } from "./productService.js";

const REGISTRO_MS = 10 * 60_000;
const SESSAO_MS = 120_000;

export class ScaleError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const dispositivoIndisponivel = () => new ScaleError(404, "Balança indisponível ou registro expirado.");
const sessaoIndisponivel = () => new ScaleError(404, "Sessão de pesagem não encontrada.");
const skuInexistente = () => new ScaleError(404, "Nenhum anúncio com esse SKU.");
const assinatura = (dados) => createHmac("sha256", config.sessionSecret).update(dados).digest("hex");
const hashPareamento = (deviceId, codigo) => assinatura(JSON.stringify(["scale:pairing:v1", deviceId, codigo]));
// O UUID é aleatório. O HMAC permite repetir o token no handshake sem persistir o segredo em claro.
const tokenDaSessao = (id) => assinatura(`scale:token:v1:${id}`);
const hashToken = (token) => createHash("sha256").update(token).digest("hex");

function disponivel(device, agora) {
  return device && !device.revokedAt && (device.userId != null || device.expiresAt > agora);
}

// A mesma linha serializa pareamento, troca de sessão, revogação e confirmação.
async function travarDispositivo(tx, id) {
  const [device] = await tx.$queryRaw`
    SELECT id, "deviceId", "userId", "expiresAt", "revokedAt"
    FROM "ScaleDevice"
    WHERE id = ${id}::uuid
    FOR UPDATE
  `;
  return device;
}

export async function registrarBalanca({ deviceId, pairingCode }) {
  const pairingCodeHash = hashPareamento(deviceId, pairingCode);
  try {
    await prisma.scaleDevice.create({
      data: { deviceId, pairingCodeHash, expiresAt: new Date(Date.now() + REGISTRO_MS) },
      select: { id: true },
    });
  } catch (error) {
    if (error.code !== "P2002") throw error;
    // O firmware pode repetir o registro depois de perder a resposta HTTP.
    const existente = await prisma.scaleDevice.findUnique({ where: { pairingCodeHash } });
    if (!disponivel(existente, new Date())) throw dispositivoIndisponivel();
  }
}

export function abrirSessao(userId, { deviceId, pairingCode, sku }) {
  return prisma.$transaction(async (tx) => {
    const candidato = pairingCode
      ? await tx.scaleDevice.findUnique({ where: { pairingCodeHash: hashPareamento(deviceId, pairingCode) } })
      : await tx.scaleDevice.findFirst({
        where: { deviceId, userId, revokedAt: null },
        orderBy: [{ pairedAt: "desc" }, { id: "desc" }],
      });
    if (!candidato) throw dispositivoIndisponivel();

    const device = await travarDispositivo(tx, candidato.id);
    const agora = new Date();
    if (!disponivel(device, agora) || (device.userId != null && device.userId !== userId)) {
      throw dispositivoIndisponivel();
    }
    const anuncio = await tx.item.findFirst({ where: { userId, sku }, select: { id: true } });
    if (!anuncio) throw skuInexistente();
    if (device.userId == null) {
      await tx.scaleDevice.update({ where: { id: device.id }, data: { userId, pairedAt: agora } });
    }

    await tx.scaleSession.updateMany({
      where: { scaleDeviceId: device.id, confirmedAt: null, cancelledAt: null, expiresAt: { gt: agora } },
      data: { cancelledAt: agora },
    });
    const id = randomUUID();
    const expiresAt = new Date(Date.now() + SESSAO_MS);
    await tx.scaleSession.create({
      data: { id, scaleDeviceId: device.id, userId, sku, expiresAt, tokenHash: hashToken(tokenDaSessao(id)) },
      select: { id: true },
    });
    return { sessionId: id, bindingId: device.id, expiresAt };
  });
}

export async function consultarAutorizacao({ deviceId, pairingCode }) {
  const device = await prisma.scaleDevice.findUnique({
    where: { pairingCodeHash: hashPareamento(deviceId, pairingCode) },
  });
  if (!disponivel(device, new Date())) throw dispositivoIndisponivel();
  if (device.userId == null) return null;
  const sessao = await prisma.scaleSession.findFirst({
    where: { scaleDeviceId: device.id, confirmedAt: null, cancelledAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, expiresAt: true },
  });
  if (!sessao) return null;
  const expiresIn = Math.min(SESSAO_MS / 1000, Math.floor((sessao.expiresAt.getTime() - Date.now()) / 1000));
  if (expiresIn <= 0) return null;
  return { sessionToken: tokenDaSessao(sessao.id), expiresIn };
}

function resultadoConfirmado({ id, pesoKg, capturadoEm, confirmedAt }) {
  return { sessionId: id, pesoKg, capturadoEm, confirmadoEm: confirmedAt };
}

export async function confirmarPesagem({ deviceId, sessionToken, pesoKg, capturadoEm }) {
  const candidato = await prisma.scaleSession.findUnique({
    where: { tokenHash: hashToken(sessionToken) },
    select: { id: true, scaleDeviceId: true, device: { select: { deviceId: true } } },
  });
  if (!candidato || candidato.device.deviceId !== deviceId) throw sessaoIndisponivel();

  return prisma.$transaction(async (tx) => {
    const device = await travarDispositivo(tx, candidato.scaleDeviceId);
    if (!device || device.revokedAt) throw sessaoIndisponivel();
    const sessao = await tx.scaleSession.findUnique({ where: { id: candidato.id } });
    if (!sessao || sessao.userId !== device.userId) throw sessaoIndisponivel();
    if (sessao.confirmedAt) return { repetida: true, resultado: resultadoConfirmado(sessao) };
    if (sessao.cancelledAt || sessao.expiresAt <= new Date()) {
      throw new ScaleError(410, "A sessão de pesagem expirou ou foi cancelada.");
    }
    const produto = await setDimsForSku(sessao.userId, sessao.sku, { pesoReal: pesoKg }, tx);
    if (!produto.afetados) throw skuInexistente();
    const confirmada = await tx.scaleSession.update({
      where: { id: sessao.id },
      data: { pesoKg, capturadoEm, confirmedAt: new Date() },
    });
    return { repetida: false, resultado: resultadoConfirmado(confirmada) };
  });
}

export async function consultarSessao(userId, id) {
  const sessao = await prisma.scaleSession.findFirst({
    where: { id, userId },
    include: { device: { select: { revokedAt: true } } },
  });
  if (!sessao) throw sessaoIndisponivel();
  let status = "pending";
  if (sessao.confirmedAt) status = "confirmed";
  else if (sessao.device.revokedAt) status = "revoked";
  else if (sessao.cancelledAt) status = "cancelled";
  else if (sessao.expiresAt <= new Date()) status = "expired";
  return { ...resultadoConfirmado(sessao), status, expiresAt: sessao.expiresAt };
}

export async function revogarBalanca(userId, id) {
  const { count } = await prisma.scaleDevice.updateMany({
    where: { id, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) throw dispositivoIndisponivel();
}
