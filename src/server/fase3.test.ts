import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";
import { run } from "./db.ts";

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
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

async function loginAs(req: Awaited<ReturnType<typeof setup>>["req"], email: string, senha: string, nomeEstudio: string) {
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email, senha, nome_estudio: nomeEstudio }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  return { token: cad.body.token as string, tenant: cad.body.tenant as string };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

test("fase3: cadastro cria tenant com seed próprio e slug único; login por e-mail e senha", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@lucaspt.com", "senha123", "Lucas Personal Flor");
  assert.equal(tenant, "lucas-personal-flor");
  const aulas = await req(`/api/public/aulas?tenant=${tenant}`, undefined, auth(token));
  assert.equal(aulas.body.aulas.length, 2);
  const piloto = await req("/api/public/aulas");
  assert.equal(piloto.body.aulas.length, 2);
  const dupe = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "dona@lucaspt.com", senha: "outra123", nome_estudio: "Outro" }),
  });
  assert.equal(dupe.res.status, 409);
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@lucaspt.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200);
  assert.equal(login.body.tenant, "lucas-personal-flor");
  const wrong = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@lucaspt.com", senha: "errada" }),
  });
  assert.equal(wrong.res.status, 401);
});

test("fase3: trocar o slug move o tenant sem perder os dados", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@lucaspt.com", "senha123", "Lucas Personal Flor");
  const aulasTenant = await req(`/api/public/aulas?tenant=${tenant}`);
  const aulaId = (aulasTenant.body.aulas.find((a: any) => a.name === "Treino") as any).id as number;
  const profsTenant = await req(`/api/public/professores?tenant=${tenant}`);
  const professorId = (profsTenant.body.professores.find((p: any) => p.name === "Lucas Mendes") as any).id as number;
  const booked = await req("/api/public/agendamentos?tenant=lucas-personal-flor", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno", telefone: "(81) 99999-1111", aula_id: aulaId, professor_id: professorId,
      data: nextWorkday(), hora: "08:00", termo_aceito: true,
    }),
  }, auth(token));
  assert.equal(booked.res.status, 201);
  const slug = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "lucas-flor" }),
  }, { ...auth(token), "x-facin-tenant": tenant });
  assert.equal(slug.res.status, 200);
  assert.equal(slug.body.tenant, "lucas-flor");
  const meus = await req(`/api/public/meus-agendamentos?telefone=(81) 99999-1111&codigo=${booked.body.identifier}&tenant=lucas-flor`);
  assert.equal(meus.body.agendamentos.length, 1);
  assert.equal(meus.body.agendamentos[0].identifier, booked.body.identifier);
  const stale = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(token), "x-facin-tenant": "lucas-flor" });
  assert.equal(stale.res.status, 401);
  const relogin = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@lucaspt.com", senha: "senha123" }),
  });
  assert.equal(relogin.res.status, 200);
  assert.equal(relogin.body.tenant, "lucas-flor");
  const bad = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(relogin.body.token as string), "x-facin-tenant": "lucas-flor" });
  assert.equal(bad.res.status, 400);
});

test("fase3: pacote dá crédito — agendamento com pacote custa R$ 0 e gasta 1 crédito; cancelar devolve", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno Pacote", telefone: "(81) 99999-2222", aula_id: 1, professor_id: 1,
      data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(booked.res.status, 201);
  // A resposta pública não traz dado da ficha; o dono lê o aluno no detalhe.
  const alunoId = (await req(`/api/owner/agendamentos/${booked.body.booking.id}`)).body.aluno_id as number;
  const compra = await req(`/api/owner/alunos/${alunoId}/pacote`, {
    method: "POST",
    body: JSON.stringify({ pacote_id: 2, forma_pagamento: "pix" }),
  });
  assert.equal(compra.res.status, 201);
  const comPacote = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno Pacote", telefone: "(81) 99999-2222", aula_id: 1, professor_id: 1,
      data: date, hora: "09:30", termo_aceito: true,
    }),
  });
  assert.equal(comPacote.res.status, 201);
  // A agenda pública não gasta o pacote sozinha: o personal desconta no painel.
  assert.equal(comPacote.body.credito_origem, "avulso");
  assert.equal((await req(`/api/owner/alunos/${alunoId}/pacotes`)).body.pacotes[0].creditos_restantes, 8);
  const usar = await req(`/api/owner/agendamentos/${comPacote.body.booking.id}/usar-pacote`, { method: "POST", body: "{}" });
  assert.equal(usar.res.status, 200, JSON.stringify(usar.body));
  assert.equal(usar.body.booking.credito_origem, "pacote");
  assert.equal(usar.body.booking.total, 0);
  const deNovo = await req(`/api/owner/agendamentos/${comPacote.body.booking.id}/usar-pacote`, { method: "POST", body: "{}" });
  assert.equal(deNovo.res.status, 400);
  const pacotes = await req(`/api/owner/alunos/${alunoId}/pacotes`);
  assert.equal(pacotes.body.pacotes[0].creditos_restantes, 7);
  const cancel = await req(`/api/owner/agendamentos/${comPacote.body.booking.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "cancelado" }),
  });
  assert.equal(cancel.res.status, 200);
  const depois = await req(`/api/owner/alunos/${alunoId}/pacotes`);
  assert.equal(depois.body.pacotes[0].creditos_restantes, 8);
});

test("fase3: falta sem aviso consome crédito; falta avisada devolve", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno Falta", telefone: "(81) 99999-6666", aula_id: 1, professor_id: 1,
      data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  // A resposta pública não traz dado da ficha; o dono lê o aluno no detalhe.
  const alunoId = (await req(`/api/owner/agendamentos/${booked.body.booking.id}`)).body.aluno_id as number;
  await req(`/api/owner/alunos/${alunoId}/pacote`, {
    method: "POST", body: JSON.stringify({ pacote_id: 2, forma_pagamento: "pix" }),
  });
  const t1 = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno Falta", telefone: "(81) 99999-6666", aula_id: 1, professor_id: 1,
      data: date, hora: "09:30", termo_aceito: true,
    }),
  });
  assert.equal(t1.body.credito_origem, "avulso");
  await req(`/api/owner/agendamentos/${t1.body.booking.id}/usar-pacote`, { method: "POST", body: "{}" });
  await req(`/api/owner/agendamentos/${t1.body.booking.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  await req(`/api/owner/agendamentos/${t1.body.booking.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "falta" }) });
  const afterFalta = await req(`/api/owner/alunos/${alunoId}/pacotes`);
  assert.equal(afterFalta.body.pacotes[0].creditos_restantes, 7);

  const t2 = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno Falta", telefone: "(81) 99999-6666", aula_id: 1, professor_id: 1,
      data: date, hora: "11:00", termo_aceito: true,
    }),
  });
  await req(`/api/owner/agendamentos/${t2.body.booking.id}/usar-pacote`, { method: "POST", body: "{}" });
  await req(`/api/owner/agendamentos/${t2.body.booking.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  await req(`/api/owner/agendamentos/${t2.body.booking.id}/status`, { method: "PATCH", body: JSON.stringify({ status: "falta_avisada" }) });
  const afterAvisada = await req(`/api/owner/alunos/${alunoId}/pacotes`);
  assert.equal(afterAvisada.body.pacotes[0].creditos_restantes, 7);
});

test("fase3: avaliação física com data e histórico; frequência na ficha", async () => {
  const { req } = setup();
  const alunos = await req("/api/owner/alunos");
  // Medidas completas são do Personal Pro (ver plg.test.ts para o grátis).
  await run("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('default', 'pago')");
  const alunoId = alunos.body.alunos[0].id as number;
  const a1 = await req(`/api/owner/alunos/${alunoId}/avaliacoes`, {
    method: "POST",
    body: JSON.stringify({ data: "2027-01-10", peso: 78, altura: 175, cintura: 90, quadril: 98, braco: 32, coxa: 55 }),
  });
  assert.equal(a1.res.status, 201);
  const a2 = await req(`/api/owner/alunos/${alunoId}/avaliacoes`, {
    method: "POST",
    body: JSON.stringify({ data: "2027-02-10", peso: 76, altura: 175, cintura: 88, quadril: 97, braco: 33, coxa: 54 }),
  });
  assert.equal(a2.res.status, 201);
  const lista = await req(`/api/owner/alunos/${alunoId}/avaliacoes`);
  assert.equal(lista.body.avaliacoes.length, 2);
  assert.equal(lista.body.avaliacoes[0].data, "2027-02-10");
  assert.equal(lista.body.avaliacoes[0].peso, 76);
  assert.equal(lista.body.avaliacoes[1].data, "2027-01-10");
  const ficha = await req(`/api/owner/alunos/${alunoId}/ficha`);
  assert.equal(ficha.res.status, 200);
  assert.equal(ficha.body.avaliacoes.length, 2);
  assert.ok(ficha.body.frequencia);
  const bad = await req(`/api/owner/alunos/${alunoId}/avaliacoes`, {
    method: "POST", body: JSON.stringify({ data: "10/01/2027", peso: 70 }),
  });
  assert.equal(bad.res.status, 400);
});

test("fase3: sinal fixo sem Pix configurado fica isento; com sinal, a fila é gerada", async () => {
  const { req } = setup();
  await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ sinal_tipo: "fixo", sinal_valor: 20 }),
  });
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno Sinal", telefone: "(81) 99999-4444", aula_id: 1, professor_id: 1,
      data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(booked.res.status, 201);
  assert.equal(booked.body.sinal_valor, 20);
  assert.equal(booked.body.booking.sinal_status, "isento");
  assert.equal(booked.body.pix_payload, "");
  const fila = await req("/api/lembretes");
  assert.equal(fila.body.fila.length, 3);
  assert.equal(fila.body.fila.filter((f: any) => f.tipo === "confirmacao").length, 1);
  assert.equal(fila.body.fila.filter((f: any) => f.tipo === "lembrete").length, 2);
  assert.ok(fila.body.fila[0].whatsapp_link.startsWith("https://wa.me/55"));
  const gerar = await req("/api/lembretes/gerar", {
    method: "POST",
    body: JSON.stringify({ agendamento_id: booked.body.booking.id }),
  });
  assert.equal(gerar.body.total, 3);
  const fila2 = await req("/api/lembretes");
  assert.equal(fila2.body.fila.length, 3);
  const conf = fila.body.fila.find((f: any) => f.tipo === "confirmacao");
  const enviado = await req(`/api/lembretes/${conf.id}/enviado`, { method: "POST" });
  assert.equal(enviado.res.status, 200);
  const detalhe = await req(`/api/owner/agendamentos/${booked.body.booking.id}`);
  assert.equal(detalhe.body.status, "confirmado");
});

test("fase3: opt-out de WhatsApp não gera fila; retorno lista quem sumiu", async () => {
  const { req } = setup();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Aluno Sumido", telefone: "(81) 99999-5555", aula_id: 1, professor_id: 1,
      data: nextWorkday(), hora: "08:00", termo_aceito: true,
    }),
  });
  // A resposta pública não traz dado da ficha; o dono lê o aluno no detalhe.
  const alunoId = (await req(`/api/owner/agendamentos/${booked.body.booking.id}`)).body.aluno_id as number;
  const bookingId = booked.body.booking.id as number;
  await req(`/api/owner/alunos/${alunoId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: true }),
  });
  const gerar = await req("/api/lembretes/gerar", {
    method: "POST", body: JSON.stringify({ agendamento_id: bookingId }),
  });
  assert.equal(gerar.body.total, 0);
  await req(`/api/owner/agendamentos/${bookingId}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  await req(`/api/owner/agendamentos/${bookingId}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  const retorno = await req("/api/retencao/retorno");
  assert.equal(retorno.body.lista.length, 0);
  await req(`/api/owner/alunos/${alunoId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: false }),
  });
  const retorno2 = await req("/api/retencao/retorno");
  assert.equal(retorno2.body.lista.length, 0);
});

test("fase3: vitrine /p/<slug> é pública e isolada por tenant", async () => {
  const { req } = setup();
  const { tenant } = await loginAs(req, "dona@lucaspt.com", "senha123", "Lucas Personal Flor");
  const loja = await req(`/api/public/loja?tenant=${tenant}`);
  assert.equal(loja.res.status, 200);
  assert.equal(loja.body.tenant, tenant);
  const aulas = await req(`/api/public/aulas?tenant=${tenant}`);
  assert.equal(aulas.body.aulas.length, 2);
  // Sem GOOGLE_CLIENT_ID no Worker, o login com Google não aparece.
  const authCfg = await req("/api/public/auth-config");
  assert.equal(authCfg.body.google, false);
  assert.equal(authCfg.body.pin, true);
});
