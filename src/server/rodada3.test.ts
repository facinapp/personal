import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import type { Database } from "./db.ts";
import { hashPin } from "./core/cripto.ts";
import { contaDoPersonal } from "./lib/thelinkpays.ts";

// Rodada 3 da revisão independente: Google plantado, PIN novo de 6 dígitos,
// setup do piloto só pelo suporte, limites públicos, código com final
// aleatório, endereço antigo reservado e corridas (pacote, horário,
// cancelamento). Os testes de corrida usam um banco com latência, como o D1:
// sem ela os pedidos em paralelo quase não se intercalam.

const SUPORTE = "segredo-do-suporte-rodada3";

function proximoDiaUtil(dias = 1): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function comLatencia(db: Database, ms = 2): Database {
  const espera = () => new Promise((r) => setTimeout(r, ms));
  return {
    async all(sql, params) { await espera(); return db.all(sql, params); },
    async get(sql, params) { await espera(); return db.get(sql, params); },
    async run(sql, params) { await espera(); return db.run(sql, params); },
    async exec(sql) { await espera(); return db.exec(sql); },
  } as Database;
}

function setup(envExtra: Record<string, unknown> = {}, latencia = false) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: (latencia ? comLatencia(db) : db) as never, FACIN_SUPORTE_TOKEN: SUPORTE, ...envExtra };
  let ip = 0;
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", "cf-connecting-ip": `10.9.${Math.floor(++ip / 250)}.${ip % 250}`, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { req, sqlite };
}

type Req = ReturnType<typeof setup>["req"];

let contas = 0;
async function criarPersonal(req: Req, nome: string) {
  const n = ++contas;
  const email = `r3dona${n}@personal.com`;
  const r = await req("POST", "/api/auth/cadastro", { email, senha: "senha123", nome_estudio: nome }, { "cf-connecting-ip": `198.18.0.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function primeiros(req: Req, tenant: string) {
  const a = await req("GET", `/api/public/aulas?tenant=${tenant}`);
  const p = await req("GET", `/api/public/professores?tenant=${tenant}`);
  return { aula: a.body.aulas[0].id as number, professor: p.body.professores[0].id as number };
}

async function agendar(req: Req, tenant: string, ids: { aula: number; professor: number }, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return req("POST", `/api/public/agendamentos?tenant=${tenant}`, {
    nome: "Aluno Teste", telefone: "(81) 97777-0000", aula_id: ids.aula, professor_id: ids.professor,
    data: proximoDiaUtil(), hora: "08:00", termo_aceito: true, ...extra,
  }, headers);
}

function googleFalso(t: { after: (fn: () => void) => void }) {
  const original = globalThis.fetch;
  const estado = { email: "", sub: "" };
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: estado.email, sub: estado.sub, name: "Alguém",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  return estado;
}

/* ---------- 1. Google plantado ---------- */

test("google: id do Google plantado na conta de outra pessoa não entra (e-mail diferente → 409)", async (t) => {
  const google = googleFalso(t);
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarPersonal(req, "Personal Plantada");
  // O código antigo gravava o sub de um token sem assinatura: o invasor
  // plantou o id do Google DELE na conta da vítima.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-do-invasor' WHERE email = ?").run(vitima.email);
  google.email = "invasor@gmail.com";
  google.sub = "sub-do-invasor";
  const r = await req("POST", "/api/auth/google", { id_token: "token-real-do-invasor" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.token, undefined);
  // A dona de verdade, com o Google do próprio e-mail, entra.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-da-dona' WHERE email = ?").run(vitima.email);
  google.email = vitima.email.toUpperCase();
  google.sub = "sub-da-dona";
  const dona = await req("POST", "/api/auth/google", { id_token: "token-da-dona" });
  assert.equal(dona.status, 200, JSON.stringify(dona.body));
  assert.equal(dona.body.tenant, vitima.tenant);
});

/* ---------- 2 e 3. PIN novo, troca de PIN e setup do piloto ---------- */

test("setup do piloto: sem o segredo do suporte é 404, mesmo num banco sem nenhum dono", async () => {
  const { req, sqlite } = setup();
  const anonimo = await req("POST", "/api/owner/setup", { pin: "123456" });
  assert.equal(anonimo.status, 404);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM owner_auth").get() as { n: number }).n, 0);
  const chute = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": "chute-qualquer-chute" });
  assert.equal(chute.status, 404);
  const curto = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-suporte": SUPORTE });
  assert.equal(curto.status, 400);
  const ok = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": SUPORTE });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await req("POST", "/api/owner/login", { pin: "123456" })).status, 200);
  // Sem FACIN_SUPORTE_TOKEN no Worker, nem o suporte cria.
  const desligado = setup({ FACIN_SUPORTE_TOKEN: "" });
  assert.equal((await desligado.req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": "" })).status, 404);
});

test("PIN: novo só com 6 a 8 dígitos; o antigo de 4 ainda entra; trocar pede o atual e derruba o token velho", async () => {
  const { req, sqlite } = setup();
  const conta = await criarPersonal(req, "Personal Pin");
  // Criar o primeiro PIN pede a senha da conta (um token roubado não basta).
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "123456" }, conta.auth)).status, 401);
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "1234", senha: "senha123" }, conta.auth)).status, 400);
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "123456", senha: "errada99" }, conta.auth)).status, 401);
  const criado = await req("POST", "/api/owner/pin", { pin_novo: "123456", senha: "senha123" }, conta.auth);
  assert.equal(criado.status, 200, JSON.stringify(criado.body));
  // O token de antes caiu (segredo girou); o novo vale.
  assert.equal((await req("GET", "/api/owner/alunos", undefined, conta.auth)).status, 401);
  const novoAuth = { authorization: `Bearer ${criado.body.token}`, "x-facin-tenant": conta.tenant };
  assert.equal((await req("GET", "/api/owner/alunos", undefined, novoAuth)).status, 200);
  // Trocar: sem o PIN atual nem a senha, 401; com o atual, 200.
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "654321" }, novoAuth)).status, 401);
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "654321", pin_atual: "000000" }, novoAuth)).status, 401);
  const trocado = await req("POST", "/api/owner/pin", { pin_novo: "654321", pin_atual: "123456" }, novoAuth);
  assert.equal(trocado.status, 200, JSON.stringify(trocado.body));
  assert.equal((await req("POST", "/api/owner/login", { pin: "123456" }, { "x-facin-tenant": conta.tenant })).status, 401);
  assert.equal((await req("POST", "/api/owner/login", { pin: "654321" }, { "x-facin-tenant": conta.tenant })).status, 200);
  // PIN antigo de 4 dígitos (de antes do deploy) continua entrando.
  sqlite.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?").run(await hashPin("4321"), conta.tenant);
  assert.equal((await req("POST", "/api/owner/login", { pin: "4321" }, { "x-facin-tenant": conta.tenant })).status, 200);
});

/* ---------- 4. Limites públicos ---------- */

test("limite público: erro de formulário não conta; consulta é por personal (outro personal segue)", async () => {
  const { req } = setup();
  const conta = await criarPersonal(req, "Personal Limite Tres");
  const outra = await criarPersonal(req, "Personal Limite Quatro");
  const ids = await primeiros(req, conta.tenant);
  const ip = { "cf-connecting-ip": "192.0.2.150" };
  for (let i = 0; i < 35; i++) {
    const r = await agendar(req, conta.tenant, ids, { telefone: "123" }, ip);
    assert.equal(r.status, 400);
  }
  const valido = await agendar(req, conta.tenant, ids, {}, ip);
  assert.equal(valido.status, 201, JSON.stringify(valido.body));

  const consulta = { "cf-connecting-ip": "192.0.2.151" };
  for (let i = 0; i < 20; i++) {
    await req("GET", `/api/public/meus-agendamentos?telefone=81977770000&codigo=AGD-${i}-ABCDEF&tenant=${conta.tenant}`, undefined, consulta);
  }
  assert.equal((await req("GET", `/api/public/meus-agendamentos?telefone=81977770000&codigo=AGD-1-ABCDEF&tenant=${conta.tenant}`, undefined, consulta)).status, 429);
  // A mesma rede consultando OUTRO personal não está bloqueada.
  const outro = await req("GET", `/api/public/meus-agendamentos?telefone=81977770000&codigo=AGD-1-ABCDEF&tenant=${outra.tenant}`, undefined, consulta);
  assert.equal(outro.status, 200, JSON.stringify(outro.body));
});

/* ---------- 5. Código com final aleatório ---------- */

test("código: sabendo o telefone e o próprio código, o vizinho não sai; código antigo é recusado na agenda pública", async () => {
  const { req, sqlite } = setup();
  const conta = await criarPersonal(req, "Personal Codigo");
  const ids = await primeiros(req, conta.tenant);
  const vitima = await agendar(req, conta.tenant, ids, { nome: "Vítima", telefone: "(81) 97777-1111", hora: "08:00" });
  assert.equal(vitima.status, 201);
  const meu = await agendar(req, conta.tenant, ids, { nome: "Atacante", telefone: "(81) 97777-2222", hora: "10:00" });
  assert.equal(meu.status, 201);
  const codigo = meu.body.identifier as string;
  assert.match(codigo, /^AGD-\d+-[A-HJ-NP-Z2-9]{6}$/);
  const [prefixo, numero, final] = codigo.split("-");
  const n = Number(numero);
  // O atacante testa os números vizinhos com o próprio final e sem final.
  const palpites = [n - 1, n - 2, n + 1].flatMap((k) => [`${prefixo}-${k}-${final}`, `${prefixo}-${k}`]);
  for (const palpite of palpites) {
    const r = await req("POST", `/api/public/agendamentos/${palpite}/cancelar?tenant=${conta.tenant}`, { telefone: "(81) 97777-1111" });
    assert.notEqual(r.status, 200, `cancelou com ${palpite}`);
  }
  const status = sqlite.prepare("SELECT status FROM agendamentos WHERE identifier = ?").get(vitima.body.identifier) as { status: string };
  assert.equal(status.status, "agendado");
  // A própria vítima, com o código dela, consulta.
  const dela = await req("GET", `/api/public/meus-agendamentos?telefone=81977771111&codigo=${vitima.body.identifier}&tenant=${conta.tenant}`);
  assert.equal(dela.body.agendamentos.length, 1);

  // Código antigo (AGD-N, de antes do deploy): a agenda pública manda falar com o personal.
  sqlite.prepare("UPDATE agendamentos SET identifier = 'AGD-7' WHERE identifier = ?").run(vitima.body.identifier);
  const antigo = await req("GET", `/api/public/meus-agendamentos?telefone=81977771111&codigo=AGD-7&tenant=${conta.tenant}`);
  assert.equal(antigo.status, 400);
  assert.match(String(antigo.body.error), /fale com o personal/);
  const cancelarAntigo = await req("POST", `/api/public/agendamentos/AGD-7/cancelar?tenant=${conta.tenant}`, { telefone: "(81) 97777-1111" });
  assert.equal(cancelarAntigo.status, 400);
  const remarcarAntigo = await req("POST", `/api/public/agendamentos/AGD-7/remarcar?tenant=${conta.tenant}`, { telefone: "(81) 97777-1111", data: proximoDiaUtil(3), hora: "09:00" });
  assert.equal(remarcarAntigo.status, 400);
  assert.equal((sqlite.prepare("SELECT status FROM agendamentos WHERE identifier = 'AGD-7'").get() as { status: string }).status, "agendado");
});

/* ---------- 6. Endereço antigo reservado ---------- */

test("endereço: depois da troca, o antigo fica reservado; cadastro e outra troca não pegam; agenda nele é 404 sem criar nada", async () => {
  const { req, sqlite } = setup();
  const conta = await criarPersonal(req, "Studio Alfa");
  assert.equal(conta.tenant, "studio-alfa");
  const troca = await req("POST", "/api/auth/slug", { slug: "alfa-novo" }, conta.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  // Cadastro novo com o mesmo nome não recebe o endereço antigo.
  const outro = await criarPersonal(req, "Studio Alfa");
  assert.notEqual(outro.tenant, "studio-alfa");
  // Nem trocando o endereço para ele.
  const roubo = await req("POST", "/api/auth/slug", { slug: "studio-alfa" }, outro.auth);
  assert.equal(roubo.status, 409);
  // A agenda no endereço antigo não cria aluno nem agendamento.
  const ids = await primeiros(req, "alfa-novo");
  const antes = (sqlite.prepare("SELECT COUNT(*) AS n FROM agendamentos").get() as { n: number }).n;
  const r = await agendar(req, "studio-alfa", ids);
  assert.equal(r.status, 404);
  assert.equal(r.body.endereco_novo, "alfa-novo");
  assert.equal((await req("GET", "/api/public/loja?tenant=studio-alfa")).status, 404);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM agendamentos").get() as { n: number }).n, antes);
  // Endereço com `_` (quase igual ao de outro) é recusado.
  assert.equal((await req("POST", "/api/auth/slug", { slug: "alfa_novo" }, outro.auth)).status, 400);
});

/* ---------- 7. Corridas ---------- */

test("corrida: usar-pacote 4 vezes em paralelo gasta um crédito só", async () => {
  const { req, sqlite } = setup({}, true);
  const conta = await criarPersonal(req, "Personal Pacote");
  const ids = await primeiros(req, conta.tenant);
  const b = await agendar(req, conta.tenant, ids, { telefone: "(81) 97777-3333" });
  assert.equal(b.status, 201);
  const aluno = sqlite.prepare("SELECT id FROM alunos WHERE tenant_id = ? AND phone = '81977773333'").get(conta.tenant) as { id: number };
  const pacote = sqlite.prepare("SELECT id FROM pacotes WHERE tenant_id = ? LIMIT 1").get(conta.tenant) as { id: number };
  assert.equal((await req("POST", `/api/owner/alunos/${aluno.id}/pacote`, { pacote_id: pacote.id, forma_pagamento: "pix" }, conta.auth)).status, 201);
  const antes = (sqlite.prepare("SELECT creditos_restantes AS n FROM pacotes_alunos WHERE aluno_id = ?").get(aluno.id) as { n: number }).n;
  const respostas = await Promise.all(Array.from({ length: 4 }, () =>
    req("POST", `/api/owner/agendamentos/${b.body.booking.id}/usar-pacote`, {}, conta.auth)));
  assert.equal(respostas.filter((r) => r.status === 200).length, 1, respostas.map((r) => r.status).join(","));
  const depois = (sqlite.prepare("SELECT creditos_restantes AS n FROM pacotes_alunos WHERE aluno_id = ?").get(aluno.id) as { n: number }).n;
  assert.equal(depois, antes - 1);

  // Cancelar 4 vezes em paralelo devolve o crédito uma vez só.
  const cancelar = await Promise.all(Array.from({ length: 4 }, () =>
    req("PATCH", `/api/owner/agendamentos/${b.body.booking.id}/status`, { status: "cancelado" }, conta.auth)));
  assert.equal(cancelar.filter((r) => r.status === 200).length, 1, cancelar.map((r) => r.status).join(","));
  const devolvido = (sqlite.prepare("SELECT creditos_restantes AS n FROM pacotes_alunos WHERE aluno_id = ?").get(aluno.id) as { n: number }).n;
  assert.equal(devolvido, antes);
});

test("corrida: três agendamentos no mesmo horário em paralelo, só um entra; duas remarcações para o mesmo horário, só uma", async () => {
  const { req, sqlite } = setup({}, true);
  const conta = await criarPersonal(req, "Personal Horario");
  const ids = await primeiros(req, conta.tenant);
  const data = proximoDiaUtil(2);
  const respostas = await Promise.all([1, 2, 3].map((i) =>
    agendar(req, conta.tenant, ids, { nome: `Aluno ${i}`, telefone: `(81) 97777-400${i}`, data, hora: "09:00" })));
  assert.equal(respostas.filter((r) => r.status === 201).length, 1, respostas.map((r) => r.status).join(","));
  const n = (sqlite.prepare("SELECT COUNT(*) AS n FROM agendamentos WHERE tenant_id = ? AND scheduled_date = ? AND start_time = '09:00' AND status = 'agendado'").get(conta.tenant, data) as { n: number }).n;
  assert.equal(n, 1);
  for (const r of respostas.filter((x) => x.status !== 201)) assert.ok(!JSON.stringify(r.body).includes("Aluno"), "o erro revelou outro aluno");

  const a = await agendar(req, conta.tenant, ids, { nome: "Aluno A", telefone: "(81) 97777-5001", data, hora: "13:00" });
  const b = await agendar(req, conta.tenant, ids, { nome: "Aluno B", telefone: "(81) 97777-5002", data, hora: "15:00" });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  const remarcar = await Promise.all([
    req("POST", `/api/public/agendamentos/${a.body.identifier}/remarcar?tenant=${conta.tenant}`, { telefone: "(81) 97777-5001", data, hora: "17:00" }),
    req("POST", `/api/public/agendamentos/${b.body.identifier}/remarcar?tenant=${conta.tenant}`, { telefone: "(81) 97777-5002", data, hora: "17:00" }),
  ]);
  assert.equal(remarcar.filter((r) => r.status === 200).length, 1, remarcar.map((r) => `${r.status} ${JSON.stringify(r.body)}`).join(" | "));
});

test("corrida: dois cadastros ao mesmo tempo com o mesmo nome não dão 500", async () => {
  const { req } = setup({}, true);
  const respostas = await Promise.all([1, 2, 3, 4].map((i) =>
    req("POST", "/api/auth/cadastro", { email: `mesmo${i}@personal.com`, senha: "senha123", nome_estudio: "Studio Igual" }, { "cf-connecting-ip": `198.18.9.${i}` })));
  assert.deepEqual(respostas.map((r) => r.status), [201, 201, 201, 201], respostas.map((r) => JSON.stringify(r.body)).join(" | "));
  assert.equal(new Set(respostas.map((r) => r.body.tenant)).size, 4);
});

/* ---------- 8. Outros itens da rodada 2 ---------- */

test("excluir aluno: cancela os treinos abertos dele e apaga a fila de lembretes (que leva o nome)", async () => {
  const { req, sqlite } = setup();
  const conta = await criarPersonal(req, "Personal Exclui");
  const ids = await primeiros(req, conta.tenant);
  const b = await agendar(req, conta.tenant, ids, { nome: "Carla Souza", telefone: "(81) 97777-6666", data: proximoDiaUtil(5) });
  assert.equal(b.status, 201);
  const aluno = sqlite.prepare("SELECT id FROM alunos WHERE tenant_id = ? AND phone = '81977776666'").get(conta.tenant) as { id: number };
  assert.equal((await req("DELETE", `/api/owner/alunos/${aluno.id}`, undefined, conta.auth)).status, 200);
  const fila = sqlite.prepare("SELECT COUNT(*) AS n FROM lembretes_fila WHERE mensagem LIKE '%Carla%'").get() as { n: number };
  assert.equal(fila.n, 0);
  const st = sqlite.prepare("SELECT status FROM agendamentos WHERE id = ?").get(b.body.booking.id) as { status: string };
  assert.equal(st.status, "cancelado");
});

test("público: 'já tem treino neste horário' não confirma a um estranho que o telefone treina naquela hora", async () => {
  const { req } = setup();
  const conta = await criarPersonal(req, "Personal Telefone");
  const ids = await primeiros(req, conta.tenant);
  // Segundo personal da equipe, para o horário dele estar livre.
  const novo = await req("POST", "/api/suporte/plano", { tenant: conta.tenant, plano: "pago" }, { "x-facin-suporte": SUPORTE });
  assert.equal(novo.status, 200);
  const prof2 = await req("POST", "/api/owner/professores", { name: "Segundo Personal" }, conta.auth);
  assert.equal(prof2.status, 201, JSON.stringify(prof2.body));
  const data = proximoDiaUtil(4);
  assert.equal((await agendar(req, conta.tenant, ids, { telefone: "(81) 97777-8888", data, hora: "08:00" })).status, 201);
  const estranho = await agendar(req, conta.tenant, { aula: ids.aula, professor: prof2.body.id }, { nome: "Estranho", telefone: "(81) 97777-8888", data, hora: "08:00" });
  assert.equal(estranho.status, 400);
  assert.doesNotMatch(String(estranho.body.error), /você já tem/i);
});

test("thelinkpays: personal com conta vazia (criado na janela) não herda a conta de quem tinha aquele slug", async () => {
  const { req, sqlite } = setup();
  const antigo = await criarPersonal(req, "Studio Antes");
  // O antigo usava o slug como conta e trocou de endereço levando a conta.
  sqlite.prepare("UPDATE tenants SET conta_id = 'studio-antes' WHERE tenant_id = ?").run(antigo.tenant);
  assert.equal((await req("POST", "/api/auth/slug", { slug: "antes-novo" }, antigo.auth)).status, 200);
  // Um personal criado pelo código antigo na janela ficou com conta_id vazio
  // e com o slug que era do outro.
  sqlite.prepare("INSERT INTO tenants (tenant_id, nome, whatsapp, conta_id) VALUES ('studio-antes', '', '', '')").run();
  const conta = await contaDoPersonal("studio-antes");
  assert.notEqual(conta, "studio-antes");
  assert.ok(conta.length >= 16);
  // E um personal com conta vazia cujo slug ninguém usa fica com o próprio slug.
  sqlite.prepare("INSERT INTO tenants (tenant_id, nome, whatsapp, conta_id) VALUES ('studio-livre', '', '', '')").run();
  assert.equal(await contaDoPersonal("studio-livre"), "studio-livre");
});
