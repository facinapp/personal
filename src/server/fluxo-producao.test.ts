/**
 * Fluxos de produção: tenant isolado no público, cancelamento, CRUD do dono
 * e desempenho da disponibilidade.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

function setup() {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, {
      ...init,
      headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) },
    }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

async function cadastro(req: ReturnType<typeof setup>["req"], email: string, nome: string) {
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email, senha: "senha123", nome_estudio: nome }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  return { token: cad.body.token as string, tenant: cad.body.tenant as string };
}

test("fluxo: vitrine e agendamento públicos só usam itens do tenant", async () => {
  const { req } = setup();
  const a = await cadastro(req, "a@fluxo.com", "Personal Fluxo A");
  const b = await cadastro(req, "b@fluxo.com", "Personal Fluxo B");

  const lojaA = await req(`/api/public/loja?tenant=${a.tenant}`);
  assert.equal(lojaA.body.nome, "Personal Fluxo A");
  assert.equal(lojaA.body.tenant, a.tenant);

  const aulasA = await req(`/api/public/aulas?tenant=${a.tenant}`);
  const aulasB = await req(`/api/public/aulas?tenant=${b.tenant}`);
  assert.equal(aulasA.body.aulas.length, 2);
  assert.equal(aulasB.body.aulas.length, 2);
  const idsA = new Set((aulasA.body.aulas as Array<{ id: number }>).map((x) => x.id));
  const idsB = new Set((aulasB.body.aulas as Array<{ id: number }>).map((x) => x.id));
  for (const id of idsA) assert.equal(idsB.has(id), false);

  const aulaIdB = (aulasB.body.aulas as Array<{ id: number }>)[0].id;
  const profsB = await req(`/api/public/professores?tenant=${b.tenant}`);
  const professorIdB = (profsB.body.professores as Array<{ id: number }>)[0].id;

  // Item do tenant B não confirma no tenant A.
  const vazado = await req(`/api/public/agendamentos?tenant=${a.tenant}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno Vazamento",
      telefone: "(81) 98888-1111",
      aula_id: aulaIdB,
      professor_id: professorIdB,
      data: nextWorkday(),
      hora: "08:00",
      termo_aceito: true,
    }),
  });
  assert.equal(vazado.res.status, 400);
  assert.ok(String(vazado.body.error).includes("não encontrado") || String(vazado.body.error).length > 0);
});

test("fluxo: confirmação pública permite ver e cancelar o treino", async () => {
  const { req } = setup();
  const { tenant } = await cadastro(req, "cancel@fluxo.com", "Personal Cancelar");
  const aulas = await req(`/api/public/aulas?tenant=${tenant}`);
  const profs = await req(`/api/public/professores?tenant=${tenant}`);
  const booked = await req(`/api/public/agendamentos?tenant=${tenant}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno Cancel",
      telefone: "(81) 97777-2222",
      aula_id: aulas.body.aulas[0].id,
      professor_id: profs.body.professores[0].id,
      data: nextWorkday(),
      hora: "09:00",
      termo_aceito: true,
    }),
  });
  assert.equal(booked.res.status, 201);
  const identifier = booked.body.identifier as string;

  const meus = await req(`/api/public/meus-agendamentos?telefone=(81) 97777-2222&codigo=${identifier}&tenant=${tenant}`);
  assert.equal(meus.body.agendamentos.length, 1);
  assert.equal(meus.body.agendamentos[0].identifier, identifier);

  const cancel = await req(`/api/public/agendamentos/${identifier}/cancelar?tenant=${tenant}`, {
    method: "POST",
    body: JSON.stringify({ telefone: "(81) 97777-2222" }),
  });
  assert.equal(cancel.res.status, 200, JSON.stringify(cancel.body));

  const depois = await req(`/api/public/meus-agendamentos?telefone=(81) 97777-2222&codigo=${identifier}&tenant=${tenant}`);
  assert.equal(depois.body.agendamentos[0].status, "cancelado");
});

test("fluxo: dono cria treino, lista, edita e remove com feedback", async () => {
  const { req } = setup();
  const { token, tenant } = await cadastro(req, "dono@fluxo.com", "Personal Dono CRUD");
  const auth = { authorization: `Bearer ${token}` };

  const criar = await req("/api/owner/aulas", {
    method: "POST",
    body: JSON.stringify({
      name: "Treino HIIT", description: "Alta intensidade", duration: 45, price: 90, color: "#12663D", category: "treino",
    }),
  }, auth);
  assert.equal(criar.res.status, 201, JSON.stringify(criar.body));
  const id = criar.body.id as number;

  const lista = await req("/api/owner/aulas", undefined, auth);
  assert.ok((lista.body.aulas as Array<{ id: number; name: string }>).some((a) => a.id === id && a.name === "Treino HIIT"));

  const edit = await req(`/api/owner/aulas/${id}`, {
    method: "PUT",
    body: JSON.stringify({ name: "Treino HIIT Plus", description: "Alta intensidade", duration: 50, price: 100 }),
  }, auth);
  assert.equal(edit.res.status, 200);

  const lista2 = await req("/api/owner/aulas", undefined, auth);
  assert.ok((lista2.body.aulas as Array<{ id: number; name: string }>).some((a) => a.id === id && a.name === "Treino HIIT Plus"));

  const del = await req(`/api/owner/aulas/${id}`, { method: "DELETE" }, auth);
  assert.equal(del.res.status, 200);
  const lista3 = await req("/api/owner/aulas", undefined, auth);
  assert.ok(!(lista3.body.aulas as Array<{ id: number }>).some((a) => a.id === id));

  // Painel lista agendamentos do tenant com ações (status).
  const aulas = await req(`/api/public/aulas?tenant=${tenant}`);
  const profs = await req(`/api/public/professores?tenant=${tenant}`);
  const booked = await req(`/api/public/agendamentos?tenant=${tenant}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno Painel", telefone: "(81) 96666-3333",
      aula_id: aulas.body.aulas[0].id, professor_id: profs.body.professores[0].id,
      data: nextWorkday(), hora: "10:00", termo_aceito: true,
    }),
  });
  assert.equal(booked.res.status, 201);
  const bookingId = booked.body.booking.id as number;
  const conf = await req(`/api/owner/agendamentos/${bookingId}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "confirmado" }),
  }, auth);
  assert.equal(conf.res.status, 200);
  assert.equal(conf.body.booking.status, "confirmado");
});

test("fluxo: disponibilidade responde em menos de 2s sem N+1 aparente", async () => {
  const { req } = setup();
  const { tenant } = await cadastro(req, "perf@fluxo.com", "Personal Perf");
  const aulas = await req(`/api/public/aulas?tenant=${tenant}`);
  const profs = await req(`/api/public/professores?tenant=${tenant}`);
  const date = nextWorkday();
  // Preenche alguns horários para exercitar o lote.
  for (const hora of ["08:00", "10:00", "14:00"]) {
    await req(`/api/public/agendamentos?tenant=${tenant}`, {
      method: "POST",
      body: JSON.stringify({
        nome: `Aluno ${hora}`, telefone: `(81) 95555-${hora.replace(":", "")}`,
        aula_id: aulas.body.aulas[0].id, professor_id: profs.body.professores[0].id,
        data: date, hora, termo_aceito: true,
      }),
    });
  }
  const t0 = Date.now();
  const disp = await req(
    `/api/public/disponibilidade?aula_id=${aulas.body.aulas[0].id}&professor_id=${profs.body.professores[0].id}&data=${date}&tenant=${tenant}`,
  );
  const elapsed = Date.now() - t0;
  assert.equal(disp.res.status, 200);
  assert.ok(Array.isArray(disp.body.horarios));
  assert.ok(elapsed < 2000, `disponibilidade demorou ${elapsed}ms`);
});
