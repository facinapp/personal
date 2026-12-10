/**
 * Correção 1 — o token da conta valida na guarda do dono.
 * (a) cadastro → token acessa rota do dono com 200
 * (b) login → idem
 * (c) token do tenant A não acessa dados do tenant B
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { get } from "./db.ts";

function setup() {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, {
      ...init,
      headers: { "content-type": "application/json", ...(headers ?? {}) },
    }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req, db };
}

test("auth: cadastro cria owner_auth e o token acessa rota do dono com 200", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@token-a.com",
      senha: "senha123",
      nome_estudio: "Personal Token A",
    }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  assert.ok(cad.body.token);
  assert.equal(cad.body.tenant, "personal-token-a");

  const authRow = await get<{ jwt_secret: string; pin_hash: string }>(
    "SELECT jwt_secret, pin_hash FROM owner_auth WHERE tenant_id = ?",
    ["personal-token-a"],
  );
  assert.ok(authRow?.jwt_secret);
  assert.equal(authRow?.pin_hash, "");

  // Sem header de tenant: o Bearer carrega o tenant.
  const settings = await req("/api/settings", undefined, {
    authorization: `Bearer ${cad.body.token}`,
  });
  assert.equal(settings.res.status, 200, JSON.stringify(settings.body));
  assert.ok(typeof settings.body.nome === "string");

  const resumo = await req("/api/owner/resumo", undefined, {
    authorization: `Bearer ${cad.body.token}`,
  });
  assert.equal(resumo.res.status, 200, JSON.stringify(resumo.body));
});

test("auth: login cria owner_auth ausente e o token acessa rota do dono com 200", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@token-login.com",
      senha: "senha123",
      nome_estudio: "Personal Login",
    }),
  });
  assert.equal(cad.res.status, 201);

  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@token-login.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200);
  assert.ok(login.body.token);
  assert.equal(login.body.tenant, "personal-login");

  const me = await req("/api/owner/me", undefined, {
    authorization: `Bearer ${login.body.token}`,
  });
  assert.equal(me.res.status, 200, JSON.stringify(me.body));
  assert.equal(me.body.tenant, "personal-login");

  const aulas = await req("/api/owner/aulas", undefined, {
    authorization: `Bearer ${login.body.token}`,
  });
  assert.equal(aulas.res.status, 200);
  assert.ok(Array.isArray(aulas.body.aulas));
  assert.ok(aulas.body.aulas.length >= 1);
});

test("auth: token do tenant A não acessa dados do tenant B", async () => {
  const { req } = setup();
  const a = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "a@isolamento.com",
      senha: "senha123",
      nome_estudio: "Personal Isolamento A",
    }),
  });
  const b = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "b@isolamento.com",
      senha: "senha123",
      nome_estudio: "Personal Isolamento B",
    }),
  });
  assert.equal(a.res.status, 201);
  assert.equal(b.res.status, 201);
  assert.notEqual(a.body.tenant, b.body.tenant);

  // Token A com header apontando para B: a guarda usa o tenant do token.
  const comHeaderB = await req("/api/owner/aulas", undefined, {
    authorization: `Bearer ${a.body.token}`,
    "x-facin-tenant": b.body.tenant,
  });
  assert.equal(comHeaderB.res.status, 200);
  // Dados devolvidos são do tenant A (do token), não de B.
  const nomesA = (comHeaderB.body.aulas as Array<{ name: string }>).map((x) => x.name).sort();

  const soA = await req("/api/owner/aulas", undefined, {
    authorization: `Bearer ${a.body.token}`,
  });
  const nomesSoA = (soA.body.aulas as Array<{ name: string }>).map((x) => x.name).sort();
  assert.deepEqual(nomesA, nomesSoA);

  // Token A não altera settings de B: PUT usa tenant do token.
  await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ nome: "Nome Só Do A" }),
  }, { authorization: `Bearer ${a.body.token}` });

  const lojaA = await req(`/api/public/loja?tenant=${a.body.tenant}`);
  const lojaB = await req(`/api/public/loja?tenant=${b.body.tenant}`);
  assert.equal(lojaA.body.nome, "Nome Só Do A");
  assert.notEqual(lojaB.body.nome, "Nome Só Do A");
  assert.equal(lojaB.body.nome, "Personal Isolamento B");
});
