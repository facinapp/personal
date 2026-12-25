import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

// Proteções antes da venda no thelinkpays: um estranho que se cadastra nunca
// alcança os dados de outro personal, e as rotas públicas não devolvem dado
// de saúde do aluno (observações, objetivo, avaliação física). Aqui o pedido
// vai SEM o token automático dos outros testes: cada chamada leva só o que o
// teste passa.

function proximoDiaUtil(dias = 1): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { req, sqlite };
}

const SUPORTE = "segredo-do-suporte-123";
const PELO_SUPORTE = { "x-facin-suporte": SUPORTE };

let contas = 0;
async function criarPersonal(req: ReturnType<typeof setup>["req"], nome: string) {
  const n = ++contas;
  const r = await req("POST", "/api/auth/cadastro", {
    email: `dona${n}@personal.com`, senha: "senha123", nome_estudio: nome,
  }, { "cf-connecting-ip": `198.51.100.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email: `dona${n}@personal.com`, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function primeiros(req: ReturnType<typeof setup>["req"], tenant: string) {
  const a = await req("GET", `/api/public/aulas?tenant=${tenant}`);
  const p = await req("GET", `/api/public/professores?tenant=${tenant}`);
  return { aula: a.body.aulas[0].id as number, professor: p.body.professores[0].id as number };
}

function jwtSemAssinatura(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.`;
}

test("google: token forjado com o e-mail da dona não entra; sem GOOGLE_CLIENT_ID, 503", async (t) => {
  const original = globalThis.fetch;
  // O Google recusa o token forjado (tokeninfo responde 400).
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });

  const desligado = setup();
  const semId = await desligado.req("POST", "/api/auth/google", { id_token: jwtSemAssinatura({ sub: "x", email: "a@b.com" }) });
  assert.equal(semId.status, 503);

  const { req } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarPersonal(req, "Personal Vítima");
  const r = await req("POST", "/api/auth/google", {
    id_token: jwtSemAssinatura({ sub: "x", email: vitima.email, email_verified: true }),
  });
  assert.equal(r.status, 401);
  assert.equal(r.body.token, undefined);
});

test("setup: PIN de outro tenant dá 404; personal cadastrado sem token não ganha PIN", async () => {
  const { req, sqlite } = setup();
  const naoExiste = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": "personal-alheio" });
  assert.equal(naoExiste.status, 404);
  const vitima = await criarPersonal(req, "Personal Alvo");
  const ataque = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 404);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN do personal foi gravado sem login");
  const login = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // Com o banco já tendo dono, o `default` também não cria PIN sem token.
  const piloto = await req("POST", "/api/owner/setup", { pin: "1234" });
  assert.equal(piloto.status, 404);
  // Logado na conta, o dono cria o próprio PIN confirmando a senha; trocar
  // depois pede o PIN atual (ou a senha).
  const semSenha = await req("POST", "/api/owner/setup", { pin: "567890" }, vitima.auth);
  assert.equal(semSenha.status, 401);
  const proprio = await req("POST", "/api/owner/setup", { pin: "567890", senha: "senha123" }, vitima.auth);
  assert.equal(proprio.status, 200, JSON.stringify(proprio.body));
  const deNovo = await req("POST", "/api/owner/setup", { pin: "999999" }, { authorization: `Bearer ${proprio.body.token}`, "x-facin-tenant": vitima.tenant });
  assert.equal(deNovo.status, 401);
});

test("guarda: sem token é 401 mesmo sem PIN; token de outro personal também; Access não abre nada", async () => {
  const { req } = setup({
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "PREENCHER_APOS_ACCESS",
    FACIN_OWNER_PIN: "1234",
    FACIN_JWT_SECRET: "segredo-global-de-teste-123456",
  });
  assert.equal((await req("GET", "/api/owner/resumo")).status, 401);
  assert.equal((await req("GET", "/api/owner/alunos")).status, 401);
  // O PIN global do Worker não vale mais.
  assert.equal((await req("POST", "/api/owner/login", { pin: "1234" })).status, 401);
  const a = await criarPersonal(req, "Personal A");
  const b = await criarPersonal(req, "Personal B");
  assert.equal((await req("GET", "/api/owner/alunos", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  assert.equal((await req("GET", "/api/settings", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  const cruzado = await req("GET", "/api/owner/alunos", undefined, { authorization: b.auth.authorization, "x-facin-tenant": a.tenant });
  assert.equal(cruzado.status, 401);
  assert.equal((await req("GET", "/api/owner/alunos", undefined, a.auth)).status, 200);
});

test("limite: 5 PINs errados bloqueiam o 6º, até o certo; senha e cadastro também", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246802" }, PELO_SUPORTE)).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "246802" }, { "cf-connecting-ip": "203.0.113.10" });
  assert.equal(bloqueado.status, 429);
  assert.match(String(bloqueado.body.error), /tentativas|minuto/i);

  const conta = await criarPersonal(req, "Personal Senha");
  for (let i = 0; i < 5; i++) {
    assert.equal((await req("POST", "/api/auth/login", { email: conta.email, senha: "errada99" })).status, 401);
  }
  assert.equal((await req("POST", "/api/auth/login", { email: conta.email, senha: "senha123" })).status, 429);

  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/auth/cadastro", { email: `spam${i}@x.com`, senha: "senha123", nome_estudio: `Spam ${i}` }, { "cf-connecting-ip": "203.0.113.50" });
    assert.equal(r.status, 201);
  }
  const sexto = await req("POST", "/api/auth/cadastro", { email: "spam9@x.com", senha: "senha123", nome_estudio: "Spam 9" }, { "cf-connecting-ip": "203.0.113.50" });
  assert.equal(sexto.status, 429);
});

test("limite: PIN em hash antigo (SHA-256) entra e é refeito em PBKDF2", async () => {
  const { req, sqlite } = setup();
  const sal = "00112233445566778899aabbccddeeff";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${sal}:1357`));
  const antigo = `${sal}$${Buffer.from(digest).toString("hex")}`;
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES ('default', ?, 'segredo-antigo')").run(antigo);
  const login = await req("POST", "/api/owner/login", { pin: "1357" });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = 'default'").get() as { pin_hash: string };
  assert.ok(row.pin_hash.startsWith("pbkdf2$"));
});

test("isolamento: remarcar com personal de outro tenant é recusado e nomes alheios não vazam", async () => {
  const { req, sqlite } = setup();
  const a = await criarPersonal(req, "Personal Isola A");
  const b = await criarPersonal(req, "Personal Isola B");
  const doA = await primeiros(req, a.tenant);
  const doB = await primeiros(req, b.tenant);
  sqlite.prepare("UPDATE professores SET name = 'Professora Secreta' WHERE id = ?").run(doB.professor);
  const data = proximoDiaUtil();
  const marcado = await req("POST", `/api/public/agendamentos?tenant=${a.tenant}`, {
    nome: "Aluno A", telefone: "(81) 99999-1000", aula_id: doA.aula, professor_id: doA.professor,
    data, hora: "08:00", termo_aceito: true,
  });
  assert.equal(marcado.status, 201, JSON.stringify(marcado.body));
  const remarcar = await req("POST", `/api/public/agendamentos/${marcado.body.identifier}/remarcar?tenant=${a.tenant}`, {
    telefone: "(81) 99999-1000", data, hora: "10:00", professor_id: doB.professor,
  });
  assert.equal(remarcar.status, 400);
  const salvo = sqlite.prepare("SELECT professor_id FROM agendamentos WHERE identifier = ? AND tenant_id = ?").get(marcado.body.identifier, a.tenant) as { professor_id: number };
  assert.equal(salvo.professor_id, doA.professor);

  // Uma linha antiga que aponte para o personal de B não mostra o nome dele no painel de A.
  sqlite.prepare("UPDATE agendamentos SET professor_id = ? WHERE identifier = ? AND tenant_id = ?").run(doB.professor, marcado.body.identifier, a.tenant);
  const lista = await req("GET", "/api/owner/agendamentos", undefined, a.auth);
  assert.equal(lista.status, 200);
  assert.ok(!JSON.stringify(lista.body).includes("Professora Secreta"), "nome do personal de outro tenant vazou");
});

test("público: pelo telefone não sai dado de saúde, valor nem dado do aluno; a ficha não é reescrita", async () => {
  const { req, sqlite } = setup();
  const conta = await criarPersonal(req, "Personal Privado");
  const { aula, professor } = await primeiros(req, conta.tenant);
  const r = await req("POST", `/api/public/agendamentos?tenant=${conta.tenant}`, {
    nome: "Maria Sigilo", telefone: "(81) 98888-7777", aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(), hora: "09:00", termo_aceito: true,
    observacoes: "lesão no joelho", objetivo: "emagrecer 10 kg",
  });
  assert.equal(r.status, 201);
  const aluno = sqlite.prepare("SELECT id FROM alunos WHERE tenant_id = ? AND phone = '81988887777'").get(conta.tenant) as { id: number };
  const avaliacao = await req("POST", `/api/owner/alunos/${aluno.id}/avaliacoes`, { data: proximoDiaUtil(), peso: 97.5, altura: 1.62 }, conta.auth);
  assert.ok(avaliacao.status === 201 || avaliacao.status === 200, JSON.stringify(avaliacao.body));
  const criada = JSON.stringify(r.body.booking);
  for (const proibido of ["lesão", "emagrecer", "Maria Sigilo", "81988887777", "observacoes", "aluno_id"]) {
    assert.ok(!criada.includes(proibido), `a criação devolveu ${proibido}`);
  }

  // Só com o telefone não sai nada: nem a lista, nem os códigos.
  const soTelefone = await req("GET", `/api/public/meus-agendamentos?telefone=81988887777&tenant=${conta.tenant}`);
  assert.equal(soTelefone.status, 400);
  assert.ok(!JSON.stringify(soTelefone.body).includes(r.body.identifier), "o código saiu só com o telefone");
  // Código de outra pessoa com este telefone: nada.
  const outro = await req("POST", `/api/public/agendamentos?tenant=${conta.tenant}`, {
    nome: "Joana Outra", telefone: "(81) 98888-1111", aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(), hora: "14:00", termo_aceito: true,
  });
  assert.equal(outro.status, 201);
  const cruzado = await req("GET", `/api/public/meus-agendamentos?telefone=81988887777&codigo=${outro.body.identifier}&tenant=${conta.tenant}`);
  assert.deepEqual(cruzado.body.agendamentos, []);
  const cancelaAlheio = await req("POST", `/api/public/agendamentos/${outro.body.identifier}/cancelar?tenant=${conta.tenant}`, { telefone: "(81) 98888-7777" });
  assert.equal(cancelaAlheio.status, 404);

  const meus = await req("GET", `/api/public/meus-agendamentos?telefone=81988887777&codigo=${r.body.identifier}&tenant=${conta.tenant}`);
  assert.equal(meus.status, 200);
  assert.equal(meus.body.agendamentos.length, 1);
  const texto = JSON.stringify(meus.body);
  for (const proibido of ["lesão", "emagrecer", "97.5", "Maria Sigilo", "81988887777", "observacoes", "sinal_pix", "total"]) {
    assert.ok(!texto.includes(proibido), `vazou ${proibido}`);
  }
  assert.equal(meus.body.agendamentos[0].identifier, r.body.identifier);

  const remarcado = await req("POST", `/api/public/agendamentos/${r.body.identifier}/remarcar?tenant=${conta.tenant}`, {
    telefone: "(81) 98888-7777", data: proximoDiaUtil(), hora: "11:00",
  });
  assert.equal(remarcado.status, 200, JSON.stringify(remarcado.body));
  assert.ok(!JSON.stringify(remarcado.body).includes("lesão"));
  // Remarcar para o passado não vale.
  const passado = await req("POST", `/api/public/agendamentos/${r.body.identifier}/remarcar?tenant=${conta.tenant}`, {
    telefone: "(81) 98888-7777", data: "2024-01-08", hora: "11:00",
  });
  assert.equal(passado.status, 400);

  // Um estranho com o telefone da Maria não reescreve a ficha dela, nem
  // preenche campo vazio, nem gasta o pacote dela.
  sqlite.prepare("UPDATE alunos SET observacoes = '' WHERE id = ?").run(aluno.id);
  const venda = await req("POST", `/api/owner/alunos/${aluno.id}/pacote`, { pacote_id: (sqlite.prepare("SELECT id FROM pacotes WHERE tenant_id = ? LIMIT 1").get(conta.tenant) as { id: number }).id, forma_pagamento: "pix" }, conta.auth);
  assert.equal(venda.status, 201, JSON.stringify(venda.body));
  const creditos = () => (sqlite.prepare("SELECT creditos_restantes AS n FROM pacotes_alunos WHERE aluno_id = ?").get(aluno.id) as { n: number }).n;
  const antes = creditos();
  const estranho = await req("POST", `/api/public/agendamentos?tenant=${conta.tenant}`, {
    nome: "Outro Nome", telefone: "(81) 98888-7777", aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(2), hora: "15:00", termo_aceito: true, observacoes: "texto do estranho",
  });
  assert.equal(estranho.status, 201, JSON.stringify(estranho.body));
  assert.equal(estranho.body.credito_origem, "avulso");
  assert.equal(creditos(), antes, "o agendamento público gastou o pacote do aluno");
  const ficha = sqlite.prepare("SELECT name, observacoes, objetivo FROM alunos WHERE id = ?").get(aluno.id) as Record<string, string>;
  assert.equal(ficha.name, "Maria Sigilo");
  assert.equal(ficha.observacoes, "");
  assert.equal(ficha.objetivo, "emagrecer 10 kg");

  // Excluir o aluno leva as observações de saúde dos agendamentos junto.
  assert.equal((await req("DELETE", `/api/owner/alunos/${aluno.id}`, undefined, conta.auth)).status, 200);
  const restos = sqlite.prepare("SELECT COUNT(*) AS n FROM agendamentos WHERE aluno_id = ? AND observacoes <> ''").get(aluno.id) as { n: number };
  assert.equal(restos.n, 0);
});

test("pix: personal cadastrado nunca usa o Pix do Worker; usa o dele", async () => {
  const { req } = setup({ FACIN_PIX_CHAVE: "123e4567-e89b-12d3-a456-426614174000", FACIN_PIX_NOME: "FACIN", FACIN_PIX_CIDADE: "RECIFE" });
  const conta = await criarPersonal(req, "Personal Pix");
  assert.equal((await req("PUT", "/api/settings", { sinal_tipo: "fixo", sinal_valor: 10 }, conta.auth)).status, 200);
  const { aula, professor } = await primeiros(req, conta.tenant);
  const agendar = (hora: string, telefone: string) => req("POST", `/api/public/agendamentos?tenant=${conta.tenant}`, {
    nome: "Aluno Pix", telefone, aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(), hora, termo_aceito: true,
  });
  const semPix = await agendar("08:00", "(81) 97777-0001");
  assert.equal(semPix.status, 201, JSON.stringify(semPix.body));
  assert.equal(semPix.body.pix_payload, "", "não pode cair no Pix do Worker");
  const vitrine = await req("GET", `/api/public/loja?tenant=${conta.tenant}`);
  assert.equal(vitrine.body.pix.configurado, false);

  assert.equal((await req("PUT", "/api/settings", { pix_chave: "chave errada" }, conta.auth)).status, 400);
  const salvo = await req("PUT", "/api/settings", { pix_chave: "dona@personalpix.com", pix_nome: "Personal Pix", pix_cidade: "RECIFE" }, conta.auth);
  assert.equal(salvo.status, 200, JSON.stringify(salvo.body));
  const comPix = await agendar("10:00", "(81) 97777-0002");
  assert.equal(comPix.status, 201);
  assert.ok(String(comPix.body.pix_payload).includes("dona@personalpix.com"));
  assert.ok(!String(comPix.body.pix_payload).includes("123e4567"));
  assert.equal((await req("GET", `/api/public/loja?tenant=${conta.tenant}`)).body.pix.configurado, true);

  // O nome do Worker (FACIN_SHOP_NAME) não aparece no lugar do nome do personal.
  const { req: req2 } = setup({ FACIN_SHOP_NAME: "Personal Piloto do Worker" });
  const outro = await criarPersonal(req2, "Personal Com Nome");
  const loja = await req2("GET", `/api/public/loja?tenant=${outro.tenant}`);
  assert.equal(loja.body.nome, "Personal Com Nome");
});

test("identificador: agendamentos ao mesmo tempo, num personal e em dois, não repetem o AGD-N", async () => {
  const { req } = setup();
  const a = await criarPersonal(req, "Personal Um");
  const b = await criarPersonal(req, "Personal Dois");
  const doA = await primeiros(req, a.tenant);
  const doB = await primeiros(req, b.tenant);
  const data = proximoDiaUtil();
  // Corrida dentro do mesmo tenant: o contador antigo (SELECT e depois
  // gravação) dava o mesmo número a dois pedidos e um deles caía com 500.
  const pedidos = [a, a, a, a, b, b].map((conta, i) => {
    const ids = conta === a ? doA : doB;
    return req("POST", `/api/public/agendamentos?tenant=${conta.tenant}`, {
      nome: `Aluno ${i}`, telefone: `(81) 96666-000${i}`, aula_id: ids.aula, professor_id: ids.professor,
      data, hora: `${String(8 + i * 2).padStart(2, "0")}:00`, termo_aceito: true,
    });
  });
  const respostas = await Promise.all(pedidos);
  for (const r of respostas) assert.equal(r.status, 201, JSON.stringify(r.body));
  const ids = respostas.map((r) => r.body.identifier as string);
  assert.equal(new Set(ids).size, ids.length, `identificadores repetidos: ${ids.join(", ")}`);
});

test("plano: o dono não marca o pago; só o suporte com o segredo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte-123" });
  const conta = await criarPersonal(req, "Personal Plano");
  const dono = await req("POST", "/api/owner/plano", { plano: "pago" }, conta.auth);
  assert.equal(dono.status, 403);
  assert.equal((await req("GET", "/api/owner/plano", undefined, conta.auth)).body.plano, "gratis");
  const semSegredo = await req("POST", "/api/suporte/plano", { tenant: conta.tenant, plano: "pago" }, { "x-facin-suporte": "chute" });
  assert.equal(semSegredo.status, 401);
  const suporte = await req("POST", "/api/suporte/plano", { tenant: conta.tenant, plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte-123" });
  assert.equal(suporte.status, 200, JSON.stringify(suporte.body));
  assert.equal((await req("GET", "/api/owner/plano", undefined, conta.auth)).body.plano, "pago");
});

test("endereço: troca uma vez só, leva tudo junto, e não troca no plano pago", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte-123" });
  const conta = await criarPersonal(req, "Personal Endereço");
  const { aula, professor } = await primeiros(req, conta.tenant);
  const r = await req("POST", `/api/public/agendamentos?tenant=${conta.tenant}`, {
    nome: "Aluno", telefone: "(81) 95555-0000", aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(), hora: "08:00", termo_aceito: true, observacoes: "asma",
  });
  assert.equal(r.status, 201);
  const id = r.body.booking.id as number;
  await req("PATCH", `/api/owner/agendamentos/${id}/status`, { status: "confirmado" }, conta.auth);
  const feito = await req("PATCH", `/api/owner/agendamentos/${id}/status`, { status: "concluido", forma_pagamento: "pix" }, conta.auth);
  assert.equal(feito.status, 200, JSON.stringify(feito.body));
  const alunoId = (sqlite.prepare("SELECT aluno_id FROM agendamentos WHERE id = ?").get(id) as { aluno_id: number }).aluno_id;
  await req("POST", `/api/owner/alunos/${alunoId}/avaliacoes`, { data: proximoDiaUtil(), peso: 80, altura: 1.8 }, conta.auth);
  await req("PUT", "/api/settings", { pix_chave: "dona@endereco.com" }, conta.auth);
  // Endereço com qualquer linha (mesmo só um plano solto) está em uso: 409,
  // e nada do destino é apagado.
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id) VALUES ('endereco-novo')").run();
  const ocupado = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, conta.auth);
  assert.equal(ocupado.status, 409);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM tenant_plano WHERE tenant_id = 'endereco-novo'").get() as { n: number }).n, 1);
  sqlite.prepare("DELETE FROM tenant_plano WHERE tenant_id = 'endereco-novo'").run();
  const contaId = (sqlite.prepare("SELECT conta_id FROM tenants WHERE tenant_id = ?").get(conta.tenant) as { conta_id: string }).conta_id;
  assert.match(contaId, /^[0-9a-f-]{36}$/, "conta no thelinkpays tem de ser aleatória");
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, conta.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  // A conta no thelinkpays vai junto: quem pegar o slug antigo não herda o plano.
  assert.equal((sqlite.prepare("SELECT conta_id FROM tenants WHERE tenant_id = 'endereco-novo'").get() as { conta_id: string }).conta_id, contaId);
  for (const tabela of ["tenant_contas", "owner_auth", "configuracoes", "alunos", "avaliacoes_fisicas", "agendamentos", "uso_mensal", "aulas", "professores"]) {
    const velho = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(conta.tenant) as { n: number };
    assert.equal(velho.n, 0, `${tabela} ficou no endereço antigo`);
    const novo = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = 'endereco-novo'`).get() as { n: number };
    assert.ok(novo.n > 0, `${tabela} não foi para o endereço novo`);
  }
  const novoAuth = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "endereco-novo" };
  assert.equal((await req("GET", "/api/settings", undefined, novoAuth)).body.pix_chave, "dona@endereco.com");
  const segunda = await req("POST", "/api/auth/slug", { slug: "outro-endereco" }, novoAuth);
  assert.equal(segunda.status, 403);

  const paga = await criarPersonal(req, "Personal Pago");
  await req("POST", "/api/suporte/plano", { tenant: paga.tenant, plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte-123" });
  const noPago = await req("POST", "/api/auth/slug", { slug: "pago-novo" }, paga.auth);
  assert.equal(noPago.status, 403);
});

/** Personal antigo: owner_auth e dados, sem linha em `tenants` (setup de PIN antigo / modo piloto). */
function plantarOrfao(sqlite: ReturnType<typeof setup>["sqlite"], tenant: string) {
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', 'segredo-do-orfao')").run(tenant);
  sqlite.prepare("INSERT INTO alunos (tenant_id, name, phone, observacoes) VALUES (?, 'Aluna Antiga', '81911112222', 'hérnia de disco')").run(tenant);
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano, origem) VALUES (?, 'pago', 'manual')").run(tenant);
}

function contarOrfao(sqlite: ReturnType<typeof setup>["sqlite"], tenant: string) {
  const n = (t: string) => (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE tenant_id = ?`).get(tenant) as { n: number }).n;
  const auth = sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?").get(tenant) as { jwt_secret: string } | undefined;
  return { alunos: n("alunos"), plano: n("tenant_plano"), segredo: auth?.jwt_secret ?? "" };
}

test("órfão: troca de endereço para o slug de um personal antigo é 409 e não apaga nada", async () => {
  const { req, sqlite } = setup();
  plantarOrfao(sqlite, "studio-antigo");
  const atacante = await criarPersonal(req, "Personal Atacante");
  const r = await req("POST", "/api/auth/slug", { slug: "studio-antigo" }, atacante.auth);
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.token, undefined);
  assert.deepEqual(contarOrfao(sqlite, "studio-antigo"), { alunos: 1, plano: 1, segredo: "segredo-do-orfao" });
  // O atacante continua no endereço dele, sem os alunos do outro.
  const lista = await req("GET", "/api/owner/alunos", undefined, atacante.auth);
  assert.ok(!JSON.stringify(lista.body).includes("Aluna Antiga"));
});

test("órfão: cadastro com o nome de um personal antigo não recebe o endereço nem o segredo dele", async () => {
  const { req, sqlite } = setup();
  plantarOrfao(sqlite, "studio-antigo");
  const r = await req("POST", "/api/auth/cadastro", { email: "novo@x.com", senha: "senha123", nome_estudio: "Studio Antigo" }, { "cf-connecting-ip": "198.51.100.200" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.notEqual(r.body.tenant, "studio-antigo");
  assert.deepEqual(contarOrfao(sqlite, "studio-antigo"), { alunos: 1, plano: 1, segredo: "segredo-do-orfao" });
  const auth = { authorization: `Bearer ${r.body.token}` };
  const dele = await req("GET", "/api/owner/alunos", undefined, { ...auth, "x-facin-tenant": "studio-antigo" });
  assert.equal(dele.status, 401);
  const proprio = await req("GET", "/api/owner/alunos", undefined, { ...auth, "x-facin-tenant": r.body.tenant });
  assert.ok(!JSON.stringify(proprio.body).includes("hérnia"));
  assert.notEqual((await req("GET", "/api/owner/plano", undefined, { ...auth, "x-facin-tenant": r.body.tenant })).body.plano, "pago");
});

test("limite: 30 PINs errados em paralelo passam no máximo 5", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246802" }, PELO_SUPORTE)).status, 200);
  const respostas = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/owner/login", { pin: String(1000 + i) }, { "cf-connecting-ip": `203.0.113.${100 + i}` })));
  const passaram = respostas.filter((r) => r.status !== 429).length;
  assert.ok(passaram <= 5, `${passaram} tentativas passaram do limite`);
});

test("público: agendar tem limite por IP; consultar também; personal que não existe é 404", async () => {
  const { req, sqlite } = setup();
  const conta = await criarPersonal(req, "Personal Limite");
  const { aula, professor } = await primeiros(req, conta.tenant);
  const ip = { "cf-connecting-ip": "192.0.2.77" };
  const status: number[] = [];
  // LIMITE_PUBLICO: 30 por hora por IP e personal (em dias diferentes, para
  // caberem na agenda).
  for (let i = 0; i < 31; i++) {
    const r = await req("POST", `/api/public/agendamentos?tenant=${conta.tenant}`, {
      nome: `Aluno ${i}`, telefone: `(81) 93333-${String(1000 + i)}`, aula_id: aula, professor_id: professor,
      data: proximoDiaUtil(1 + Math.floor(i / 10) * 3), hora: `${String(7 + (i % 10)).padStart(2, "0")}:00`, termo_aceito: true,
    }, ip);
    status.push(r.status);
  }
  assert.deepEqual(status.slice(0, 30).filter((s) => s !== 201), [], `os 30 primeiros: ${status.join(",")}`);
  assert.equal(status[30], 429);
  // Outro IP segue agendando: não existe trava do personal inteiro.
  const outroIp = await req("POST", `/api/public/agendamentos?tenant=${conta.tenant}`, {
    nome: "Aluno Outro IP", telefone: "(81) 93333-9999", aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(), hora: "19:00", termo_aceito: true,
  }, { "cf-connecting-ip": "192.0.2.78" });
  assert.equal(outroIp.status, 201);
  // Texto gigante é recusado.
  const gigante = await req("POST", `/api/public/agendamentos?tenant=${conta.tenant}`, {
    nome: "Aluno Grande", telefone: "(81) 93333-8888", aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(2), hora: "10:00", termo_aceito: true, observacoes: "x".repeat(5000),
  }, { "cf-connecting-ip": "192.0.2.79" });
  assert.equal(gigante.status, 400);

  const consultas: number[] = [];
  // LIMITE_CONSULTA: 20 em 15 min por IP e personal.
  for (let i = 0; i < 21; i++) {
    consultas.push((await req("GET", `/api/public/meus-agendamentos?telefone=81933331000&codigo=AGD-${i}-ABCDEF&tenant=${conta.tenant}`, undefined, { "cf-connecting-ip": "192.0.2.90" })).status);
  }
  assert.equal(consultas[20], 429, consultas.join(","));
  const cancelar = await req("POST", `/api/public/agendamentos/AGD-1/cancelar?tenant=${conta.tenant}`, { telefone: "81933331000" }, { "cf-connecting-ip": "192.0.2.90" });
  assert.equal(cancelar.status, 429);

  const antes = (sqlite.prepare("SELECT COUNT(*) AS n FROM alunos").get() as { n: number }).n;
  const fantasma = await req("POST", "/api/public/agendamentos?tenant=nao-existe", {
    nome: "Aluno", telefone: "(81) 93333-7777", aula_id: aula, professor_id: professor,
    data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
  });
  assert.equal(fantasma.status, 404);
  assert.equal((await req("GET", "/api/public/loja?tenant=nao-existe")).status, 404);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM alunos").get() as { n: number }).n, antes);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM tentativas_login WHERE chave LIKE 'pub:nao-existe:%'").get() as { n: number }).n, 0);
});

test("google: e-mail que já tem conta com senha não é ligado nem aberto pelo Google", async (t) => {
  const original = globalThis.fetch;
  const tokeninfo = (email: string, sub: string) => ({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email, sub, name: "Vítima",
  });
  let atual = tokeninfo("vitima@gmail.com", "google-sub-vitima");
  globalThis.fetch = (async () => new Response(JSON.stringify(atual), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  // O atacante cadastrou o e-mail da vítima com uma senha dele.
  const pre = await req("POST", "/api/auth/cadastro", { email: "vitima@gmail.com", senha: "senha-do-atacante", nome_estudio: "Studio Plantado" }, { "cf-connecting-ip": "198.51.100.250" });
  assert.equal(pre.status, 201);
  const google = await req("POST", "/api/auth/google", { id_token: "token-da-vitima" });
  assert.equal(google.status, 409, JSON.stringify(google.body));
  assert.equal(google.body.token, undefined);
  const row = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = 'vitima@gmail.com'").get() as { google_sub: string };
  assert.equal(row.google_sub, "", "o Google foi ligado à conta plantada");
  // Google novo cria a conta e entra de novo pelo sub.
  atual = tokeninfo("dona@gmail.com", "google-sub-dona");
  const novo = await req("POST", "/api/auth/google", { id_token: "token-da-dona", nome_estudio: "Studio Google" });
  assert.equal(novo.status, 201, JSON.stringify(novo.body));
  const volta = await req("POST", "/api/auth/google", { id_token: "token-da-dona" });
  assert.equal(volta.status, 200);
  assert.equal(volta.body.tenant, novo.body.tenant);
});

test("configurações: sem a migração (coluna pix_* faltando) o erro aparece, não os padrões calados", async () => {
  const { req, sqlite } = setup();
  const conta = await criarPersonal(req, "Personal Sem Migração");
  sqlite.exec("ALTER TABLE configuracoes DROP COLUMN pix_cidade");
  const r = await req("GET", "/api/settings", undefined, conta.auth);
  assert.equal(r.status, 500);
});
