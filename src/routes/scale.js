import express, { Router } from "express";
import { config } from "../config/env.js";
import { requireApiAuth } from "../middleware/apiAuth.js";
import { criarLimitador, limitarPorIp } from "../middleware/rateLimit.js";
import {
  abrirSessao, confirmarPesagem, consultarAutorizacao, consultarSessao,
  registrarBalanca, revogarBalanca, ScaleError,
} from "../services/scaleService.js";

const router = Router();
const a = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const limite = (max) => limitarPorIp(criarLimitador({ max, janelaMs: 60_000 }));
const codigoPareamento = /^[a-f0-9]{32}$/i;
const tokenOpaco = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const horarioIso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const json = express.json({ limit: "4kb" });

function texto(valor, regex, campo) {
  if (typeof valor !== "string" || !regex.test(valor)) {
    throw new ScaleError(400, `${campo} inválido.`);
  }
  return valor;
}

function lerDeviceId(body) {
  return texto(body?.deviceId, /^[a-z0-9_.-]{1,100}$/i, "deviceId");
}

function lerPareamento(body) {
  return texto(body?.pairingCode, codigoPareamento, "pairingCode").toLowerCase();
}

function lerCaptura(valor) {
  if (valor === undefined) return null;
  const data = new Date(texto(valor, horarioIso, "capturadoEm"));
  if (!Number.isFinite(data.getTime())) throw new ScaleError(400, "capturadoEm inválido.");
  return data;
}

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (config.isProduction && !req.secure) {
    return res.status(403).json({ error: "Conexão HTTPS obrigatória." });
  }
  next();
});

router.post("/register", limite(15), json, a(async (req, res) => {
  await registrarBalanca({ deviceId: lerDeviceId(req.body), pairingCode: lerPareamento(req.body) });
  res.status(201).json({ ok: true });
}));

// O firmware consulta o handshake a cada segundo. O limite comporta vários
// dispositivos atrás de um mesmo IP sem aliviar o limite de novos registros.
router.post("/handshake", limite(600), json, a(async (req, res) => {
  const grant = await consultarAutorizacao({ deviceId: lerDeviceId(req.body), pairingCode: lerPareamento(req.body) });
  if (!grant) return res.status(204).end();
  res.json(grant);
}));

router.post("/measurement", limite(120), json, a(async (req, res) => {
  const { pesoKg, capturadoEm, sessionToken } = req.body || {};
  if (!Number.isFinite(pesoKg) || pesoKg < 0.020 || pesoKg > 10) {
    throw new ScaleError(400, "Informe pesoKg entre 0,020 e 10 kg.");
  }
  const { repetida, resultado } = await confirmarPesagem({
    deviceId: lerDeviceId(req.body),
    sessionToken: texto(sessionToken, tokenOpaco, "sessionToken"),
    pesoKg,
    capturadoEm: lerCaptura(capturadoEm),
  });
  res.status(repetida ? 200 : 201).json(resultado);
}));

router.post("/session", limite(60), a(requireApiAuth), json, a(async (req, res) => {
  const sku = typeof req.body?.sku === "string" ? req.body.sku.trim() : "";
  if (!sku) throw new ScaleError(400, "SKU ausente.");
  const dados = await abrirSessao(req.user.id, {
    deviceId: lerDeviceId(req.body),
    pairingCode: req.body.pairingCode === undefined ? undefined : lerPareamento(req.body),
    sku,
  });
  res.status(201).json(dados);
}));

router.get("/session/:id", limite(600), a(requireApiAuth), a(async (req, res) => {
  res.json(await consultarSessao(req.user.id, texto(req.params.id, uuid, "ID da sessão")));
}));

router.delete("/device/:id", limite(30), a(requireApiAuth), a(async (req, res) => {
  await revogarBalanca(req.user.id, texto(req.params.id, uuid, "ID do vínculo"));
  res.status(204).end();
}));

router.use((req, res) => res.status(404).json({ error: "Rota não encontrada." }));

// Erros do parser podem conter o corpo inteiro da requisição. Evite repassá-los
// ao logger global, que também seria capaz de exibir parâmetros do Prisma.
router.use((err, req, res, next) => {
  if (err instanceof ScaleError) return res.status(err.status).json({ error: err.message });
  if (err.status === 413) return res.status(413).json({ error: "Corpo da requisição muito grande." });
  if (err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: "Requisição inválida." });
  }
  console.error("[API IoT] Falha interna no protocolo de pesagem.");
  res.status(500).json({ error: "Falha interna no protocolo de pesagem." });
});

export default router;
