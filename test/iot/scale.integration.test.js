import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import express from "express";

const databaseUrl = process.env.SCALE_TEST_DATABASE_URL;

test("protocolo da balança com PostgreSQL", { skip: !databaseUrl }, async () => {
  process.env.DATABASE_URL = databaseUrl;
  const { default: prisma } = await import("../../src/config/prisma.js");
  const { signToken } = await import("../../src/config/jwt.js");
  const { default: scaleRoutes } = await import("../../src/routes/scale.js");
  const { confirmarPesagem } = await import("../../src/services/scaleService.js");
  const deviceId = `test-${randomUUID()}`;
  const sku = `sku-${deviceId}`;
  const code = () => randomBytes(16).toString("hex");
  const app = express();
  app.use("/api/iot/scale", scaleRoutes);
  const server = app.listen(0, "127.0.0.1");
  const contas = [];

  try {
    await once(server, "listening");
    const url = `http://127.0.0.1:${server.address().port}/api/iot/scale`;
    const request = async (method, path, body, user) => {
      const headers = { "Content-Type": "application/json" };
      if (user) headers.Authorization = `Bearer ${signToken(user.id)}`;
      const res = await fetch(url + path, { method, headers, body: JSON.stringify(body) });
      assert.equal(res.headers.get("cache-control"), "no-store");
      return { status: res.status, body: res.status === 204 ? null : await res.json() };
    };
    for (const nome of ["loja-A", "loja-B"]) {
      contas.push(await prisma.user.create({ data: {
        email: `${nome}-${deviceId}@example.test`, storeName: nome, passwordHash: "fixture",
        emailVerifiedAt: new Date(), plano: "COMPLETO",
        items: { create: { sku, mlb: `MLB-${nome}`, largura: 20, altura: 15, comprimento: 30, pesoReal: 1 } },
      } }));
    }
    const [dono, outraConta] = contas;
    const pareamento = { deviceId, pairingCode: code() };
    const registro = () => request("POST", "/register", pareamento);
    const handshake = () => request("POST", "/handshake", pareamento);
    const abrir = (body, user = dono) => request("POST", "/session", { deviceId, sku, ...body }, user);
    const status = (id, user = dono) => request("GET", `/session/${id}`, undefined, user);
    const enviar = (body) => request("POST", "/measurement", { deviceId, pesoKg: 2.5, ...body });
    const item = (user) => prisma.item.findFirstOrThrow({ where: { userId: user.id, sku } });

    assert.equal((await registro()).status, 201);
    assert.equal((await registro()).status, 201);
    assert.equal((await handshake()).status, 204);
    assert.equal((await request("POST", "/session", { ...pareamento, sku })).status, 401);
    assert.equal((await abrir({ sku: "SKU de outra loja", pairingCode: pareamento.pairingCode })).status, 404);

    const criada = await abrir({ pairingCode: pareamento.pairingCode });
    assert.equal(criada.status, 201);
    const { bindingId, sessionId } = criada.body;
    assert.equal((await status(sessionId)).body.status, "pending");
    assert.equal((await status(sessionId, outraConta)).status, 404);
    assert.equal((await abrir({ pairingCode: pareamento.pairingCode }, outraConta)).status, 404);
    const outro = { deviceId, pairingCode: code() };
    assert.equal((await request("POST", "/register", outro)).status, 201);
    assert.equal((await request("POST", "/handshake", outro)).status, 204);

    const grant = await handshake();
    assert.equal(grant.status, 200);
    assert.deepEqual(Object.keys(grant.body).sort(), ["expiresIn", "sessionToken"]);
    const { sessionToken } = grant.body;
    assert.match(sessionToken, /^[a-f0-9]{64}$/);
    assert.ok(grant.body.expiresIn > 0 && grant.body.expiresIn <= 120);
    const polling = await handshake();
    assert.equal(polling.body.sessionToken, sessionToken);
    assert.ok(polling.body.expiresIn <= grant.body.expiresIn);
    const guardado = await prisma.scaleSession.findUniqueOrThrow({ where: { id: sessionId } });
    assert.notEqual(guardado.tokenHash, sessionToken);
    assert.equal(guardado.expiresAt.toISOString(), criada.body.expiresAt);
    assert.equal((await enviar({ sessionToken, deviceId: "outra-balanca" })).status, 404);
    assert.equal((await enviar({ sessionToken, pesoKg: "2.5" })).status, 400);
    assert.equal((await enviar({ sessionToken, pesoKg: 10.01 })).status, 400);
    assert.equal((await enviar({ sessionToken, pesoKg: 0.019 })).status, 400);

    await assert.rejects(confirmarPesagem({ deviceId, sessionToken, pesoKg: 3, capturadoEm: "inválido" }));
    assert.equal((await item(dono)).pesoReal, 1);
    assert.equal((await status(sessionId)).body.status, "pending");

    const payload = { sessionToken, capturadoEm: "2026-11-29T14:05:00Z" };
    const recebidas = await Promise.all([enviar(payload), enviar(payload)]);
    assert.deepEqual(recebidas.map(({ status }) => status).sort(), [200, 201]);
    assert.deepEqual(recebidas[0].body, recebidas[1].body);
    assert.deepEqual((await enviar({ sessionToken, pesoKg: 9 })).body, recebidas[0].body);
    assert.equal((await status(sessionId)).body.pesoKg, 2.5);
    assert.equal((await item(dono)).pesoReal, 2.5);
    assert.equal((await item(dono)).largura, 20);
    assert.equal((await item(outraConta)).pesoReal, 1);
    assert.equal((await handshake()).status, 204);

    const expirada = (await abrir({})).body;
    const expiradaToken = (await handshake()).body.sessionToken;
    await prisma.scaleSession.update({ where: { id: expirada.sessionId }, data: { expiresAt: new Date(0) } });
    assert.equal((await status(expirada.sessionId)).body.status, "expired");
    assert.equal((await enviar({ sessionToken: expiradaToken })).status, 410);

    const atual = (await abrir({})).body;
    const substituta = (await abrir({})).body;
    assert.equal((await status(atual.sessionId)).body.status, "cancelled");
    const revogadaToken = (await handshake()).body.sessionToken;
    const revogar = (user) => request("DELETE", `/device/${bindingId}`, undefined, user);
    assert.equal((await revogar(outraConta)).status, 404);
    assert.equal((await revogar(dono)).status, 204);
    assert.equal((await status(substituta.sessionId)).body.status, "revoked");
    assert.equal((await handshake()).status, 404);
    assert.equal((await registro()).status, 404);
    assert.equal((await enviar({ sessionToken: revogadaToken })).status, 404);

    await prisma.scaleDevice.updateMany({ where: { deviceId, userId: null }, data: { expiresAt: new Date(0) } });
    assert.equal((await request("POST", "/handshake", outro)).status, 404);
    for (let i = 0; i < 11; i++) await registro();
    assert.equal((await registro()).status, 429);
  } finally {
    server.closeAllConnections();
    server.close();
    await prisma.scaleDevice.deleteMany({ where: { deviceId } });
    await prisma.user.deleteMany({ where: { id: { in: contas.map(({ id }) => id) } } });
    await prisma.$disconnect();
  }
});
