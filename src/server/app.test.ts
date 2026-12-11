import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Próximo dia de seg a sex a partir de amanhã (sábado abre só às 08:00). */
function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6);
  return isoOf(d);
}

/** Próximo domingo. */
function nextSunday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() !== 0);
  return isoOf(d);
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { app, env, req };
}

const BOOKING = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Teste Aluno", telefone: "(81) 99999-8888",
  aula_id: 1, professor_id: 1, data: nextWorkday(), hora: "08:00",
  termo_aceito: true, ...over,
});

test("API: seed do piloto carrega treinos, personal e pacotes", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/aulas");
  assert.equal(res.status, 200);
  assert.equal(body.aulas.length, 2);
  const treino = body.aulas.find((a: any) => a.name === "Treino");
  assert.equal(treino.price, 80);
  assert.equal(treino.duration, 60);
  assert.equal(treino.capacidade, undefined);
  const exp = body.aulas.find((a: any) => a.name === "Aula experimental");
  assert.equal(exp.duration, 45);
  const prof = await req("/api/public/professores");
  assert.equal(prof.body.professores.length, 1);
  assert.ok(prof.body.professores.some((p: any) => p.name === "Lucas Mendes"));
  const pacotes = await req("/api/public/pacotes");
  assert.equal(pacotes.body.pacotes.length, 4);
  assert.equal(pacotes.body.pacotes[0].nome, "Aula avulsa");
  assert.equal(pacotes.body.pacotes.find((p: any) => p.nome === "Mensal 8 aulas").preco, 520);
  assert.equal(pacotes.body.pacotes.find((p: any) => p.nome === "Trimestral 36 aulas").preco, 1800);
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.pix.configurado, false);
});

test("API: agendamento público cria AGD-N com termo e código", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  assert.equal(res.status, 201);
  assert.equal(body.identifier, "AGD-1");
  assert.equal(body.booking.status, "agendado");
  assert.equal(body.total, 80);
  assert.equal(body.booking.start_time, "08:00");
  assert.equal(body.booking.end_time, "09:00");
  assert.equal(body.sinal_valor, 0);
  assert.equal(body.pix_payload, "");
  assert.equal(body.credito_origem, "avulso");
  assert.equal(body.lista_espera, undefined);
  const meus = await req("/api/public/meus-agendamentos?telefone=(81) 99999-8888");
  assert.equal(meus.body.agendamentos.length, 1);
  assert.equal(meus.body.agendamentos[0].identifier, "AGD-1");
});

test("API: agendamento rejeita telefone sem DDD, termo não aceito e domingo fechado", async () => {
  const { req } = setup();
  const noDdd = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ telefone: "99999-8888" }) });
  assert.equal(noDdd.res.status, 400);
  const noTermo = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ termo_aceito: false }) });
  assert.equal(noTermo.res.status, 400);
  const domingo = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ data: nextSunday() }) });
  assert.equal(domingo.res.status, 400);
  assert.ok(String(domingo.body.error).includes("não atende"));
  const noAula = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ aula_id: 99 }) });
  assert.equal(noAula.res.status, 400);
});

test("API: disponibilidade lista horários livres um a um; domingo vem vazio", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const { res, body } = await req(`/api/public/disponibilidade?aula_id=1&professor_id=1&data=${date}`);
  assert.equal(res.status, 200);
  assert.ok(body.horarios.some((h: any) => h.hora === "08:00"));
  assert.ok(body.horarios.some((h: any) => h.hora === "07:00"));
  assert.equal(body.horarios.find((h: any) => h.hora === "08:00").disponivel, true);
  assert.ok(!body.horarios.some((h: any) => h.hora === "20:30"));
  const sunday = await req(`/api/public/disponibilidade?aula_id=1&professor_id=1&data=${nextSunday()}`);
  assert.deepEqual(sunday.body.horarios, []);
});

test("API: conflito um a um — segundo treino no mesmo horário é recusado; sem lista de espera", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const first = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno 1", telefone: "(81) 99999-0001",
      aula_id: 1, professor_id: 1, data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(first.res.status, 201);
  const second = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno 2", telefone: "(81) 99999-0002",
      aula_id: 1, professor_id: 1, data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(second.res.status, 400);
  assert.ok(String(second.body.error).includes("ocupado"));
  // Sobreposição parcial (treino 60 min das 08:00) bloqueia 08:30.
  const overlap = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno 3", telefone: "(81) 99999-0003",
      aula_id: 1, professor_id: 1, data: date, hora: "08:30", termo_aceito: true,
    }),
  });
  assert.equal(overlap.res.status, 400);
  // Mesmo aluno não marca dois treinos no mesmo horário.
  const same = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno 1", telefone: "(81) 99999-0001",
      aula_id: 2, professor_id: 1, data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(same.res.status, 400);
});

test("API: filtro por tenant_id isola os dados", async () => {
  const { req } = setup();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  assert.equal(created.res.status, 201);
  const mine = await req("/api/owner/agendamentos");
  assert.equal(mine.body.agendamentos.length, 1);
  const other = await req("/api/owner/agendamentos", undefined, { "x-facin-tenant": "outro-personal" });
  assert.equal(other.body.agendamentos.length, 0);
  const svc = await req("/api/owner/aulas", {
    method: "POST",
    body: JSON.stringify({ name: "Treino da outra", duration: 30, price: 10 }),
  }, { "x-facin-tenant": "outro-personal" });
  assert.equal(svc.res.status, 201);
  const mineAulas = await req("/api/public/aulas");
  assert.ok(!mineAulas.body.aulas.some((a: any) => a.name === "Treino da outra"));
});

test("API: transições de status, realizado e falta", async () => {
  const { req } = setup();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  const id = created.body.booking.id as number;
  const skip = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  assert.equal(skip.res.status, 400);
  const confirm = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  assert.equal(confirm.res.status, 200);
  const noPay = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido" }) });
  assert.equal(noPay.res.status, 400);
  const done = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  assert.equal(done.res.status, 200);
  assert.equal(done.body.booking.status, "concluido");
  assert.equal(done.body.booking.forma_pagamento, "pix");
  const back = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  assert.equal(back.res.status, 400);
});

test("API: caixa do dia soma treinos concluídos e pacotes vendidos", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ data: date }) });
  const id = created.body.booking.id as number;
  const alunoId = created.body.booking.aluno_id as number;
  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  const before = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(before.body.total, 0);
  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  await req(`/api/owner/alunos/${alunoId}/pacote`, {
    method: "POST", body: JSON.stringify({ pacote_id: 2, forma_pagamento: "pix" }),
  });
  // Pacote comprado "hoje" (data do servidor), não necessariamente na data do treino.
  const after = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(after.body.total, 80);
  assert.equal(after.body.por_forma.pix, 80);
  assert.equal(after.body.treinos, 1);
  const resumo = await req(`/api/owner/resumo?data=${date}`);
  assert.equal(resumo.body.total, 1);
  assert.equal(resumo.body.receita, 80);
});

test("API: privacidade e health respondem", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/health");
  assert.equal(res.status, 200);
  assert.equal(body.app, "facin-personal");
  const priv = await req("/privacidade");
  assert.equal(priv.res.status, 200);
});

test("guarda: com AUD placeholder, /api/owner/* segue em modo piloto aberto", async () => {
  const { req } = setup({
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "PREENCHER_APOS_ACCESS",
  });
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const pub = await req("/api/public/aulas");
  assert.equal(pub.res.status, 200);
});

test("guarda: com Access configurado, /api/owner/* sem JWT é 401; rotas públicas seguem 200", async () => {
  const { req } = setup({
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
  });
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 401);
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.res.status, 401);
  const pub = await req("/api/public/aulas");
  assert.equal(pub.res.status, 200);
  assert.equal(pub.body.aulas.length, 2);
  const health = await req("/api/health");
  assert.equal(health.res.status, 200);
});

test("guarda: sem Access configurado, rotas do dono seguem em modo piloto aberto", async () => {
  const { req } = setup();
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const pacotes = await req("/api/owner/pacotes");
  assert.equal(pacotes.res.status, 200);
});
