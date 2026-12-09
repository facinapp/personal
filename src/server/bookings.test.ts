import test from "node:test";
import assert from "node:assert/strict";
import { bindDatabase } from "./db.ts";
import { makeTestDb } from "./test-db.ts";
import { ensureSeeded } from "./seed.ts";
import {
  canTransition, calcularComissao, caixaDoDia, resumoDoDia, statusLabel, horarioOcupado, frequenciaDoMes,
} from "./lib/bookings.ts";
import { run } from "./db.ts";

async function freshDb() {
  const { db } = makeTestDb();
  bindDatabase(db);
  await ensureSeeded();
  return db;
}

test("bookings: máquina de status — transições permitidas e proibidas", () => {
  assert.equal(canTransition("agendado", "confirmado"), true);
  assert.equal(canTransition("agendado", "cancelado"), true);
  assert.equal(canTransition("agendado", "lista_espera"), false);
  assert.equal(canTransition("agendado", "concluido"), false);
  assert.equal(canTransition("confirmado", "concluido"), true);
  assert.equal(canTransition("confirmado", "falta"), true);
  assert.equal(canTransition("confirmado", "falta_avisada"), true);
  assert.equal(canTransition("confirmado", "agendado"), false);
  assert.equal(canTransition("concluido", "cancelado"), false);
  assert.equal(canTransition("falta", "agendado"), false);
  assert.equal(statusLabel("agendado"), "Agendado");
  assert.equal(statusLabel("falta"), "Falta");
  assert.equal(statusLabel("concluido"), "Realizado");
});

test("bookings: comissão arredonda para centavos", () => {
  assert.equal(calcularComissao(80, 30), 24);
  assert.equal(calcularComissao(100, 10), 10);
  assert.equal(calcularComissao(33.33, 30), 10);
  assert.equal(calcularComissao(0, 30), 0);
});

test("bookings: caixa do dia soma só concluídos e pacotes do dia", async () => {
  await freshDb();
  const date = "2027-01-15";
  await run(
    "INSERT INTO agendamentos (tenant_id, identifier, aluno_id, aula_id, professor_id, scheduled_date, start_time, end_time, status, total, forma_pagamento, comissao_valor) VALUES ('default', 'AGD-1', 1, 1, 1, ?, '08:00', '09:00', 'concluido', 80, 'pix', 0)",
    [date],
  );
  await run(
    "INSERT INTO agendamentos (tenant_id, identifier, aluno_id, aula_id, professor_id, scheduled_date, start_time, end_time, status, total, forma_pagamento, comissao_valor) VALUES ('default', 'AGD-2', 2, 1, 1, ?, '09:00', '10:00', 'concluido', 80, 'dinheiro', 0)",
    [date],
  );
  await run(
    "INSERT INTO agendamentos (tenant_id, identifier, aluno_id, aula_id, professor_id, scheduled_date, start_time, end_time, status, total) VALUES ('default', 'AGD-3', 3, 1, 1, ?, '10:00', '11:00', 'agendado', 80)",
    [date],
  );
  await run(
    "INSERT INTO pacotes_alunos (tenant_id, aluno_id, pacote_id, creditos_restantes, comprado_em, valido_ate, forma_pagamento) VALUES ('default', 1, 2, 8, ?, '2027-02-15', 'pix')",
    [date],
  );
  const caixa = await caixaDoDia("default", date);
  assert.equal(caixa.total, 80 + 80 + 520);
  assert.equal(caixa.por_forma.pix, 80 + 520);
  assert.equal(caixa.por_forma.dinheiro, 80);
  assert.equal(caixa.treinos, 2);
  assert.equal(caixa.pacotes, 1);
  const resumo = await resumoDoDia("default", date);
  assert.equal(resumo.total, 3);
  assert.equal(resumo.por_status.concluido, 2);
  assert.equal(resumo.por_status.agendado, 1);
  assert.equal(resumo.receita, caixa.total);
});

test("bookings: horário ocupado detecta sobreposição um a um", async () => {
  await freshDb();
  const date = "2027-02-10";
  await run(
    "INSERT INTO agendamentos (tenant_id, identifier, aluno_id, aula_id, professor_id, scheduled_date, start_time, end_time, status, total) VALUES ('default', 'AGD-10', 1, 1, 1, ?, '08:00', '09:00', 'agendado', 80)",
    [date],
  );
  assert.equal(await horarioOcupado("default", 1, date, "08:00", "09:00"), "profissional");
  assert.equal(await horarioOcupado("default", 1, date, "08:30", "09:30"), "profissional");
  assert.equal(await horarioOcupado("default", 1, date, "09:00", "10:00"), null);
  assert.equal(await horarioOcupado("default", 1, date, "07:00", "08:00"), null);
  assert.equal(await horarioOcupado("default", 1, date, "09:00", "10:00", { alunoId: 1 }), null);
  assert.equal(await horarioOcupado("default", 1, date, "08:00", "09:00", { alunoId: 1 }), "profissional");
});

test("bookings: frequência do mês conta realizados e faltas", async () => {
  await freshDb();
  await run(
    "INSERT INTO agendamentos (tenant_id, identifier, aluno_id, aula_id, professor_id, scheduled_date, start_time, end_time, status, total) VALUES ('default', 'AGD-F1', 1, 1, 1, '2027-03-01', '08:00', '09:00', 'concluido', 80)",
  );
  await run(
    "INSERT INTO agendamentos (tenant_id, identifier, aluno_id, aula_id, professor_id, scheduled_date, start_time, end_time, status, total) VALUES ('default', 'AGD-F2', 1, 1, 1, '2027-03-05', '08:00', '09:00', 'falta', 0)",
  );
  await run(
    "INSERT INTO agendamentos (tenant_id, identifier, aluno_id, aula_id, professor_id, scheduled_date, start_time, end_time, status, total) VALUES ('default', 'AGD-F3', 1, 1, 1, '2027-03-08', '08:00', '09:00', 'falta_avisada', 0)",
  );
  const freq = await frequenciaDoMes("default", 1, "2027-03");
  assert.equal(freq.realizados, 1);
  assert.equal(freq.faltas, 1);
  assert.equal(freq.faltas_avisadas, 1);
  assert.equal(freq.total, 3);
});
