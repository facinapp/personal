/**
 * Camada de plano: contador de alunos ativos, carência de 72h, bloqueio só
 * de criação nova ligada à métrica, plano pago, isolamento por tenant e a
 * linha de marca do plano grátis.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";
import { bindDatabase, run } from "./db.ts";
import { seedTenant } from "./seed.ts";
import {
  mesSaoPaulo, registrarTreinoConcluido, estadoPlano, contarAlunosAtivos,
  podeAgendarAluno, definirPlano,
} from "./lib/plano.ts";
import { PLANO_CONFIG } from "./lib/plano-config.ts";

const SUPORTE = "segredo-do-suporte-facin-123";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Próximo dia de segunda a sexta (07:00 às 21:00 no padrão). */
function nextWeekday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6);
  return isoOf(d);
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: SUPORTE, ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { db, sqlite, req };
}

type Req = ReturnType<typeof setup>["req"];
const DATA = nextWeekday();

function telefone(n: number): string {
  return `(81) 98888-${String(1000 + n).padStart(4, "0")}`;
}

async function agendar(req: Req, n: number, hora: string, headers?: Record<string, string>, origem: "publico" | "painel" = "publico") {
  const path = origem === "painel" ? "/api/owner/agendamentos" : "/api/public/agendamentos";
  return req(path, {
    method: "POST",
    body: JSON.stringify({
      nome: `Aluno ${n}`, telefone: telefone(n), aula_id: 1, professor_id: 1,
      data: DATA, hora, termo_aceito: true,
    }),
  }, headers);
}

async function idDoAgendamento(req: Req, identifier: string, headers?: Record<string, string>): Promise<number> {
  const lista = await req(`/api/owner/agendamentos?data=${DATA}`, undefined, headers);
  return lista.body.agendamentos.find((a: any) => a.identifier === identifier).id;
}

async function concluir(req: Req, id: number, headers?: Record<string, string>) {
  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) }, headers);
  return req(`/api/owner/agendamentos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  }, headers);
}

/** Agenda e conclui um treino para cada aluno 1..n (um por hora, a partir das 07:00). */
async function alunosAtivos(req: Req, n: number, headers?: Record<string, string>) {
  for (let i = 1; i <= n; i++) {
    const hora = `${String(6 + i).padStart(2, "0")}:00`;
    const ag = await agendar(req, i, hora, headers);
    assert.equal(ag.res.status, 201, JSON.stringify(ag.body));
    const id = ag.body.booking?.id ?? await idDoAgendamento(req, ag.body.identifier, headers);
    const done = await concluir(req, id, headers);
    assert.equal(done.res.status, 200, JSON.stringify(done.body));
  }
}

async function expirarCarencia(tenant = "default") {
  const passado = new Date(Date.now() - (PLANO_CONFIG.carenciaHoras + 1) * 3600_000).toISOString();
  await run("UPDATE tenant_plano SET carencia_inicio = ? WHERE tenant_id = ?", [passado, tenant]);
}

/* ---------- Contador ---------- */

test("plano: contador só anda na conclusão do treino, uma vez por aluno no mês", async () => {
  const { req } = setup();
  const ag = await agendar(req, 1, "08:00");
  assert.equal(ag.res.status, 201);
  const id = ag.body.booking.id as number;

  let plano = await req("/api/owner/plano");
  assert.equal(plano.body.alunos_ativos, 0, "agendar não conta");

  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  plano = await req("/api/owner/plano");
  assert.equal(plano.body.alunos_ativos, 0, "confirmar não conta");

  const done = await concluir(req, id);
  assert.equal(done.res.status, 200);
  plano = await req("/api/owner/plano");
  assert.equal(plano.body.alunos_ativos, 1);

  // Segundo treino concluído do MESMO aluno no mês não soma.
  const ag2 = await agendar(req, 1, "10:00");
  assert.equal(ag2.res.status, 201);
  await concluir(req, ag2.body.booking.id);
  plano = await req("/api/owner/plano");
  assert.equal(plano.body.alunos_ativos, 1);

  // Falta não conta como aluno ativo.
  const ag3 = await agendar(req, 2, "12:00");
  await req(`/api/owner/agendamentos/${ag3.body.booking.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "falta" }) });
  plano = await req("/api/owner/plano");
  assert.equal(plano.body.alunos_ativos, 1);
  assert.equal(plano.body.teto, 5);
  assert.equal(plano.body.estado, "livre");
  assert.equal(plano.body.plano, "gratis");
});

test("plano: registrar a mesma conclusão de novo é idempotente", async () => {
  const { db } = makeTestDb();
  bindDatabase(db);
  const now = new Date("2026-12-10T15:00:00Z");
  const a = await registrarTreinoConcluido("t-idem", 7, 70, now);
  const b = await registrarTreinoConcluido("t-idem", 7, 70, now);
  const c = await registrarTreinoConcluido("t-idem", 7, 71, now);
  assert.equal(a.contou, true);
  assert.equal(b.contou, false);
  assert.equal(c.contou, false);
  assert.equal(await contarAlunosAtivos("t-idem", "2026-12"), 1);
});

test("plano: mês calculado em America/Sao_Paulo e virada de mês zera a contagem", async () => {
  const { db } = makeTestDb();
  bindDatabase(db);
  // 01/01 01:30 UTC ainda é 31/12 22:30 em São Paulo.
  assert.equal(mesSaoPaulo(new Date("2027-01-01T01:30:00Z")), "2026-12");
  assert.equal(mesSaoPaulo(new Date("2027-01-01T03:30:00Z")), "2027-01");

  const dezembro = new Date("2026-12-20T12:00:00Z");
  for (let i = 1; i <= 5; i++) await registrarTreinoConcluido("t-mes", i, i, dezembro);
  let e = await estadoPlano("t-mes", dezembro);
  assert.equal(e.alunos_ativos, 5);
  assert.equal(e.estado, "carencia");

  const janeiro = new Date("2027-01-02T12:00:00Z");
  e = await estadoPlano("t-mes", janeiro);
  assert.equal(e.mes, "2027-01");
  assert.equal(e.alunos_ativos, 0);
  assert.equal(e.estado, "livre");
  assert.equal(await podeAgendarAluno("t-mes", null, janeiro), true);

  // Mesmo aluno volta a contar no mês novo.
  await registrarTreinoConcluido("t-mes", 1, 99, janeiro);
  assert.equal(await contarAlunosAtivos("t-mes", "2027-01"), 1);
  assert.equal(await contarAlunosAtivos("t-mes", "2026-12"), 5);
});

/* ---------- Carência e bloqueio ---------- */

test("plano: atingir o teto abre carência de 72h sem bloquear nada", async () => {
  const { req } = setup();
  await alunosAtivos(req, 5);
  const plano = await req("/api/owner/plano");
  assert.equal(plano.body.alunos_ativos, 5);
  assert.equal(plano.body.estado, "carencia");
  assert.ok(plano.body.carencia_inicio);
  assert.ok(plano.body.horas_restantes > 70 && plano.body.horas_restantes <= 72);

  // Durante a carência, aluno novo continua agendando (público e painel).
  const novo = await agendar(req, 6, "13:00");
  assert.equal(novo.res.status, 201, JSON.stringify(novo.body));
  const novoPainel = await agendar(req, 7, "14:00", undefined, "painel");
  assert.equal(novoPainel.res.status, 201, JSON.stringify(novoPainel.body));
  const done = await concluir(req, novo.body.booking.id);
  assert.equal(done.res.status, 200);
  const depois = await req("/api/owner/plano");
  assert.equal(depois.body.alunos_ativos, 6);
  assert.equal(depois.body.estado, "carencia");
  assert.equal(depois.body.carencia_inicio, plano.body.carencia_inicio, "carência abre uma vez por mês");
});

test("plano: fim da carência bloqueia só agendamento de aluno novo; caixa, agenda e leitura seguem", async () => {
  const { req } = setup();
  await alunosAtivos(req, 5);
  // Aluno com treino já marcado antes do bloqueio.
  const marcado = await agendar(req, 8, "15:00");
  assert.equal(marcado.res.status, 201);
  await expirarCarencia();

  const plano = await req("/api/owner/plano");
  assert.equal(plano.body.estado, "bloqueado");

  // Aluno novo: barrado no público e no painel, com mensagem em PT-BR.
  const novo = await agendar(req, 9, "16:00");
  assert.equal(novo.res.status, 403);
  assert.equal(novo.body.codigo, "limite_mes");
  assert.match(novo.body.error, /alunos novos/);
  const novoPainel = await agendar(req, 9, "16:00", undefined, "painel");
  assert.equal(novoPainel.res.status, 403);
  assert.match(novoPainel.body.error, /limite de 5 alunos ativos/);
  const semCadastro = await req("/api/owner/alunos");
  assert.ok(!JSON.stringify(semCadastro.body).includes(telefone(9).replace(/\D/g, "")), "aluno barrado não é criado");

  // Aluno ativo no mês agenda de novo.
  const ativo = await agendar(req, 1, "17:00");
  assert.equal(ativo.res.status, 201, JSON.stringify(ativo.body));
  // Aluno com treino marcado (em andamento) também.
  const outro = await agendar(req, 8, "18:00");
  assert.equal(outro.res.status, 201, JSON.stringify(outro.body));

  // Agenda já marcada continua: concluir e cancelar funcionam.
  const fim = await concluir(req, marcado.body.booking.id);
  assert.equal(fim.res.status, 200);
  const cancel = await req(`/api/owner/agendamentos/${outro.body.booking.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "cancelado" }),
  });
  assert.equal(cancel.res.status, 200);

  // Caixa e leitura nunca travam.
  const caixa = await req(`/api/owner/caixa?data=${DATA}`);
  assert.equal(caixa.res.status, 200);
  assert.ok(caixa.body.total > 0);
  assert.equal((await req("/api/owner/alunos")).res.status, 200);
  assert.equal((await req(`/api/owner/agendamentos?data=${DATA}`)).res.status, 200);
  assert.equal((await req("/api/owner/resumo")).res.status, 200);
  // Cadastro de aluno e venda de pacote não são a métrica: seguem livres.
  const ficha = await req("/api/owner/alunos", { method: "POST", body: JSON.stringify({ name: "Ficha Nova", phone: "81977776666" }) });
  assert.equal(ficha.res.status, 201);
});

test("plano: aluno com pacote ativo não é barrado depois da carência", async () => {
  const { req } = setup();
  await alunosAtivos(req, 5);
  const ficha = await req("/api/owner/alunos", { method: "POST", body: JSON.stringify({ name: "Aluno 20", phone: "81988881020" }) });
  await req(`/api/owner/alunos/${ficha.body.id}/pacote`, { method: "POST", body: JSON.stringify({ pacote_id: 2, forma_pagamento: "pix" }) });
  await expirarCarencia();
  const ag = await agendar(req, 20, "19:00");
  assert.equal(ag.res.status, 201, JSON.stringify(ag.body));
  // O público não gasta o pacote; o personal desconta no painel.
  assert.equal(ag.body.credito_origem, "avulso");
  const usar = await req(`/api/owner/agendamentos/${ag.body.booking.id}/usar-pacote`, { method: "POST", body: "{}" });
  assert.equal(usar.res.status, 200, JSON.stringify(usar.body));
  assert.equal(usar.body.booking.credito_origem, "pacote");
});

/* ---------- Plano pago ---------- */

test("plano: pago nunca bloqueia e libera os recursos pagos", async () => {
  const { req } = setup();
  const ativa = await req("/api/suporte/plano", {
    method: "POST", body: JSON.stringify({ tenant: "default", plano: "pago", observacao: "Pix combinado" }),
  }, { "x-facin-suporte": SUPORTE });
  assert.equal(ativa.res.status, 200, JSON.stringify(ativa.body));
  assert.equal(ativa.body.plano.plano, "pago");
  assert.equal(ativa.body.plano.origem, "manual");
  assert.ok(ativa.body.plano.ativado_em);

  await alunosAtivos(req, 7);
  await expirarCarencia();
  const plano = await req("/api/owner/plano");
  assert.equal(plano.body.estado, "ilimitado");
  assert.equal(plano.body.teto, null);
  assert.equal(plano.body.alunos_ativos, 7);
  assert.equal(plano.body.carencia_inicio, "");
  assert.equal(plano.body.nome_plano, "Personal Pro");
  const novo = await agendar(req, 30, "15:00");
  assert.equal(novo.res.status, 201);

  for (const r of PLANO_CONFIG.recursosPagos) assert.equal(plano.body.recursos[r], true, r);
  const rel = await req(`/api/owner/relatorios?inicio=${DATA}&fim=${DATA}`);
  assert.equal(rel.res.status, 200, JSON.stringify(rel.body));
  assert.equal(rel.body.treinos.realizados, 7);
  assert.equal(rel.body.frequencia.length, 7);
  const cx = await req(`/api/owner/caixa/periodo?inicio=${DATA}&fim=${DATA}`);
  assert.equal(cx.res.status, 200);
  assert.equal(cx.body.avulsos.quantidade, 7);
  assert.equal(cx.body.avulsos.valor, 560);
  const prof = await req("/api/owner/professores", { method: "POST", body: JSON.stringify({ name: "Parceira" }) });
  assert.equal(prof.res.status, 201);
  const terceiro = await req("/api/owner/professores", { method: "POST", body: JSON.stringify({ name: "Terceiro" }) });
  assert.equal(terceiro.res.status, 403, "pago inclui 2 personais; o terceiro é usuário extra");
  const av = await req("/api/owner/alunos/1/avaliacoes", {
    method: "POST", body: JSON.stringify({ data: DATA, peso: 70, altura: 170, cintura: 80 }),
  });
  assert.equal(av.res.status, 201);
});

test("plano: grátis barra recursos pagos com mensagem clara e libera o básico", async () => {
  const { req } = setup();
  const plano = await req("/api/owner/plano");
  for (const r of PLANO_CONFIG.recursosPagos) assert.equal(plano.body.recursos[r], false, r);
  assert.equal(plano.body.limite_profissionais, 1);

  const rel = await req(`/api/owner/relatorios?inicio=${DATA}&fim=${DATA}`);
  assert.equal(rel.res.status, 403);
  assert.equal(rel.body.codigo, "recurso_pago");
  assert.match(rel.body.error, /Personal Pro/);
  assert.equal((await req(`/api/owner/caixa/periodo?inicio=${DATA}&fim=${DATA}`)).res.status, 403);
  const prof = await req("/api/owner/professores", { method: "POST", body: JSON.stringify({ name: "Parceira" }) });
  assert.equal(prof.res.status, 403);
  assert.match(prof.body.error, /segundo personal/);

  // Avaliação básica (peso e altura) é grátis; medidas completas são do Pro.
  const basica = await req("/api/owner/alunos/1/avaliacoes", {
    method: "POST", body: JSON.stringify({ data: DATA, peso: 70, altura: 170 }),
  });
  assert.equal(basica.res.status, 201);
  const completa = await req("/api/owner/alunos/1/avaliacoes", {
    method: "POST", body: JSON.stringify({ data: DATA, peso: 70, altura: 170, cintura: 80 }),
  });
  assert.equal(completa.res.status, 403);
  // Ler avaliações nunca trava.
  const lista = await req("/api/owner/alunos/1/avaliacoes");
  assert.equal(lista.res.status, 200);
  assert.equal(lista.body.avaliacoes.length, 1);

  // Caixa do dia (simples) continua grátis.
  assert.equal((await req(`/api/owner/caixa?data=${DATA}`)).res.status, 200);
});

test("plano: voltar para o grátis pelo suporte restaura o teto", async () => {
  const { db } = makeTestDb();
  bindDatabase(db);
  const now = new Date("2026-12-10T12:00:00Z");
  await definirPlano("t-volta", { plano: "pago", usuarios_extra: 1 }, now);
  let e = await estadoPlano("t-volta", now);
  assert.equal(e.limite_profissionais, 3);
  for (let i = 1; i <= 5; i++) await registrarTreinoConcluido("t-volta", i, i, now);
  assert.equal((await estadoPlano("t-volta", now)).estado, "ilimitado");
  await definirPlano("t-volta", { plano: "gratis" }, now);
  e = await estadoPlano("t-volta", now);
  assert.equal(e.estado, "carencia");
  assert.equal(e.limite_profissionais, 1);
});

/* ---------- Suporte ---------- */

test("plano: ação de suporte exige o secret e fica desligada sem ele", async () => {
  const { req } = setup();
  const body = JSON.stringify({ tenant: "default", plano: "pago" });
  assert.equal((await req("/api/suporte/plano", { method: "POST", body })).res.status, 401);
  assert.equal((await req("/api/suporte/plano", { method: "POST", body }, { "x-facin-suporte": "errado" })).res.status, 401);
  // Token do dono não ativa plano.
  assert.equal((await req("/api/suporte/plano", { method: "POST", body }, { authorization: "Bearer qualquer" })).res.status, 401);
  const invalido = await req("/api/suporte/plano", {
    method: "POST", body: JSON.stringify({ tenant: "default", plano: "vip" }),
  }, { "x-facin-suporte": SUPORTE });
  assert.equal(invalido.res.status, 400);

  const off = setup({ FACIN_SUPORTE_TOKEN: "" });
  assert.equal((await off.req("/api/suporte/plano", { method: "POST", body }, { "x-facin-suporte": "" })).res.status, 503);
  assert.equal((await req("/api/owner/plano")).body.plano, "gratis");
});

/* ---------- Isolamento ---------- */

test("plano: tenant A não vê nem afeta o uso do tenant B", async () => {
  const { db, req } = setup();
  const B = { "x-facin-tenant": "personal-b" };
  await alunosAtivos(req, 5);
  await expirarCarencia("default");
  bindDatabase(db);
  await seedTenant("personal-b", "Personal B");

  const a = await req("/api/owner/plano");
  assert.equal(a.body.estado, "bloqueado");
  const b = await req("/api/owner/plano", undefined, B);
  assert.equal(b.body.alunos_ativos, 0);
  assert.equal(b.body.estado, "livre");

  // B agenda aluno novo normalmente; uso de B não mexe no de A.
  const profB = await req("/api/owner/professores", undefined, B);
  const aulaB = await req("/api/owner/aulas", undefined, B);
  const agB = await req("/api/public/agendamentos?tenant=personal-b", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluna B", telefone: telefone(50), aula_id: aulaB.body.aulas[0].id,
      professor_id: profB.body.professores[0].id, data: DATA, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(agB.res.status, 201, JSON.stringify(agB.body));
  const done = await concluir(req, agB.body.booking.id, B);
  assert.equal(done.res.status, 200);
  assert.equal((await req("/api/owner/plano", undefined, B)).body.alunos_ativos, 1);
  assert.equal((await req("/api/owner/plano")).body.alunos_ativos, 5);

  // Ativar o pago em B não libera A.
  await req("/api/suporte/plano", { method: "POST", body: JSON.stringify({ tenant: "personal-b", plano: "pago" }) }, { "x-facin-suporte": SUPORTE });
  assert.equal((await req("/api/owner/plano")).body.plano, "gratis");
  assert.equal((await req("/api/owner/plano", undefined, B)).body.plano, "pago");
  // Concluir treino de B com o id na rota de A não conta em A.
  const cruzado = await req(`/api/owner/agendamentos/${agB.body.booking.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  });
  assert.equal(cruzado.res.status, 404);
  assert.equal((await req("/api/owner/plano")).body.alunos_ativos, 5);
});

/* ---------- Marca ---------- */

test("plano: linha de marca aparece no grátis e some no pago", async () => {
  const { req, sqlite } = setup();
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.marca_facin, true);
  const ag = await agendar(req, 1, "08:00");
  assert.equal(ag.body.marca_facin, true);
  // Só um booleano: nada de plano, uso ou dado de outro tenant na rota pública.
  assert.equal(loja.body.alunos_ativos, undefined);
  assert.equal(loja.body.plano, undefined);

  await req("/api/suporte/plano", { method: "POST", body: JSON.stringify({ tenant: "default", plano: "pago" }) }, { "x-facin-suporte": SUPORTE });
  assert.equal((await req("/api/public/loja")).body.marca_facin, false);
  const ag2 = await agendar(req, 2, "10:00");
  assert.equal(ag2.body.marca_facin, false);
  // Personal que não existe: 404, nada de plano. Existindo, segue grátis.
  assert.equal((await req("/api/public/loja?tenant=outro-personal")).res.status, 404);
  sqlite.prepare("INSERT INTO tenants (tenant_id, nome) VALUES ('outro-personal', 'Outro')").run();
  assert.equal((await req("/api/public/loja?tenant=outro-personal")).body.marca_facin, true);
});

test("plano: telas mostram a linha de marca condicionada ao plano", () => {
  const client = join(dirname(fileURLToPath(import.meta.url)), "..", "client");
  for (const rel of ["public/vitrine.tsx", "public/agendar.tsx"]) {
    const src = readFileSync(join(client, rel), "utf8");
    assert.match(src, /MarcaFacin/, rel);
    assert.match(src, /marca_facin/, rel);
  }
  const marca = readFileSync(join(client, "components", "marca-facin.tsx"), "utf8");
  assert.match(marca, /Treino marcado com o facin/);
});

/* ---------- Migração ---------- */

test("plano: migração 004 é versionada, idempotente e bate com o schema", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const mig = readFileSync(join(here, "migrations", "004-plg.sql"), "utf8");
  const schema = readFileSync(join(here, "schema.sql"), "utf8");
  for (const t of ["tenant_plano", "uso_mensal"]) {
    assert.match(mig, new RegExp(`CREATE TABLE IF NOT EXISTS ${t}`));
    assert.match(schema, new RegExp(`CREATE TABLE IF NOT EXISTS ${t}`));
  }
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(mig);
  sqlite.exec(mig);
  sqlite.exec("INSERT INTO uso_mensal (tenant_id, mes, aluno_id) VALUES ('a', '2026-12', 1)");
  assert.throws(() => sqlite.exec("INSERT INTO uso_mensal (tenant_id, mes, aluno_id) VALUES ('a', '2026-12', 1)"));
  assert.throws(() => sqlite.exec("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('a', 'vip')"));
});
