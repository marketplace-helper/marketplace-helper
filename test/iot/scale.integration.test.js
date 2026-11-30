import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import bcrypt from "bcryptjs";
import cookieSession from "cookie-session";
import express from "express";

const databaseUrl = process.env.SCALE_TEST_DATABASE_URL;

test("Web e Mobile leem a pesagem enviada ao SKU pela mesma API", { skip: !databaseUrl }, async () => {
  process.env.DATABASE_URL = databaseUrl;
  const { default: prisma } = await import("../../src/config/prisma.js");
  const { default: api } = await import("../../src/routes/api.js");
  const { default: web } = await import("../../src/routes/index.js");
  const app = express();
  app.use(express.json(), express.urlencoded({ extended: false }));
  app.use(cookieSession({ keys: ["fixture"] }));
  app.use("/api", api);
  app.use("/", web);
  const server = app.listen(0, "127.0.0.1");
  const contas = [];
  const sku = "SKU-" + randomUUID();
  const senha = "SenhaDeTeste1";

  try {
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const passwordHash = await bcrypt.hash(senha, 4);
    for (const nome of ["A", "B"]) {
      contas.push(await prisma.user.create({ data: {
        email: `${nome.toLowerCase()}-${randomUUID()}@example.test`,
        storeName: nome, passwordHash, emailVerifiedAt: new Date(), plano: "COMPLETO",
        items: { create: { sku, mlb: randomUUID(), largura: 20, pesoReal: 1 } },
      } }));
    }
    const [dono, outraConta] = contas;
    const loginApi = await fetch(base + "/api/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: dono.email, password: senha }),
    });
    assert.equal(loginApi.status, 200);
    const { token } = await loginApi.json();
    const loginWeb = async (user) => {
      const res = await fetch(base + "/login", {
        method: "POST", redirect: "manual",
        body: new URLSearchParams({ email: user.email, password: senha }),
      });
      assert.equal(res.status, 302);
      return res.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
    };
    const [cookieDono, cookieOutraConta] = await Promise.all(contas.map(loginWeb));
    const lerNaWeb = async (cookie, codigo = sku) => {
      const res = await fetch(base + "/medir/peso?sku=" + encodeURIComponent(codigo), {
        headers: { Cookie: cookie },
      });
      assert.equal(res.headers.get("cache-control"), "no-store");
      return { status: res.status, dados: await res.json() };
    };
    const enviar = (authorization, dados) => fetch(base + "/api/iot/medidas", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: authorization },
      body: JSON.stringify(dados),
    });

    const inicial = (await lerNaWeb(cookieDono)).dados;
    assert.equal(inicial.pesoReal, 1);
    assert.equal(inicial.pesagemId, null);
    assert.equal((await enviar("", { sku, pesoKg: 2.5 })).status, 401);
    for (const dados of [{ sku: {}, pesoKg: 2.5 }, { sku }, { sku, pesoKg: null }, { sku, pesoKg: "2kg" }]) {
      assert.equal((await enviar("Bearer " + token, dados)).status, 400);
    }
    assert.equal((await lerNaWeb(cookieDono)).dados.pesoReal, 1);
    assert.equal((await enviar("Bearer " + token, { sku: "SKU inválido", pesoKg: 2.5 })).status, 404);
    assert.equal((await enviar("Bearer " + token, { sku, pesoKg: 2.5 })).status, 201);
    const leitura = await lerNaWeb(cookieDono);
    assert.equal(leitura.dados.pesoReal, 2.5);
    assert.ok(leitura.dados.pesagemId);
    assert.equal(leitura.dados.largura, 20);
    assert.equal((await enviar("Bearer " + token, { sku, pesoKg: 2.5 })).status, 201);
    const repetida = (await lerNaWeb(cookieDono)).dados;
    assert.equal(repetida.pesoReal, 2.5);
    assert.ok(repetida.pesagemId);
    assert.notEqual(repetida.pesagemId, leitura.dados.pesagemId);
    assert.equal((await enviar("Bearer " + token, { sku, altura: 30 })).status, 201);
    const soDimensao = (await lerNaWeb(cookieDono)).dados;
    assert.equal(soDimensao.altura, 30);
    assert.equal(soDimensao.pesagemId, repetida.pesagemId);
    const outraLoja = (await lerNaWeb(cookieOutraConta)).dados;
    assert.equal(outraLoja.pesoReal, 1);
    assert.equal(outraLoja.pesagemId, null);
    assert.equal((await lerNaWeb(cookieDono, "SKU inválido")).status, 404);

    const produtos = await fetch(base + "/api/produtos?search=" + encodeURIComponent(sku), {
      headers: { Authorization: "Bearer " + token },
    });
    assert.equal(produtos.status, 200);
    assert.equal((await produtos.json()).products.find((produto) => produto.sku === sku).pesoReal, 2.5);
  } finally {
    server.closeAllConnections();
    server.close();
    await prisma.user.deleteMany({ where: { id: { in: contas.map(({ id }) => id) } } });
    await prisma.$disconnect();
  }
});
