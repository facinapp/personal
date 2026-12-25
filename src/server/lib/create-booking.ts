/**
 * Criação de agendamento — a regra de negócio central do personal.
 *
 * Valida: nome, telefone com DDD, tipo de treino, profissional, data e
 * hora, termo aceito. Resolve o aluno pelo telefone (cria quando não
 * existe). Treino um a um: rejeita horário que invade outro treino do
 * profissional ou do mesmo aluno. Resolve o pagamento: crédito de
 * pacote válido -> avulso (preço do treino). Sinal via Pix conforme as
 * configurações, na chave Pix do próprio personal (sem chave, o
 * agendamento segue com sinal_status=isento). FACIN_PIX_* do Worker só
 * vale para o tenant piloto.
 *
 * Pelo agendamento público (só com o telefone), a ficha de um aluno que já
 * existe não é tocada: nome, objetivo e observações só mudam pelo painel, e
 * o texto do público fica só no agendamento. E o agendamento público nunca
 * gasta crédito de pacote sozinho: quem souber o telefone de alguém não
 * usa o pacote dele. O personal desconta o crédito no painel
 * (`usarCreditoPacote`).
 */
import { get, query, run } from "../db.ts";
import { digitsOnly, isValidDateBR, isValidTimeBR, isValidPhoneBR, minutesToTime } from "../../shared/format.ts";
import { nextBookingIdentifier } from "./identifiers.ts";
import { getSettings, horarioDoDia, isFolga, pixDaLoja, nomeDaLoja, type Settings } from "./settings.ts";
import { horarioOcupado } from "./bookings.ts";
import { calcularSinal } from "./retencao.ts";
import { buildPixPayload } from "../core/pix.ts";
import { podeAgendarAluno, MSG_LIMITE_PAINEL, MSG_LIMITE_PUBLICO } from "./plano.ts";

export interface CreateBookingInput {
  tenant: string;
  nome: string;
  telefone: string;
  email?: string;
  aulaId: number;
  professorId: number;
  data: string;
  hora: string;
  observacoes?: string;
  objetivo?: string;
  termoAceito: boolean;
  origem?: string;
}

export interface CreateBookingResult {
  ok: boolean;
  error?: string;
  /** "limite_mes" quando o plano grátis passou da carência. */
  codigo?: string;
  bookingId?: number;
  identifier?: string;
  alunoId?: number;
  creditoOrigem?: string;
  total?: number;
  sinalValor?: number;
  sinalPix?: string;
  pixPayload?: string;
}

interface AulaRow {
  id: number;
  name: string;
  duration: number;
  price: number;
}

interface ProfessorRow {
  id: number;
  name: string;
  comissao_percent: number;
}

export function isPastDateTime(dateISO: string, timeHHMM: string, now: Date): boolean {
  const [y, m, d] = dateISO.split("-").map(Number);
  const [hh, mm] = timeHHMM.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  return slot.getTime() < now.getTime();
}

/** Pacote válido do aluno com créditos (o mais antigo primeiro). */
async function pacoteComCredito(tenant: string, alunoId: number, hojeISO: string): Promise<{ id: number; creditos_restantes: number } | null> {
  const rows = await query<{ id: number; creditos_restantes: number }>(
    `SELECT id, creditos_restantes FROM pacotes_alunos
     WHERE tenant_id = ? AND aluno_id = ? AND creditos_restantes > 0 AND valido_ate >= ?
     ORDER BY comprado_em ASC, id ASC LIMIT 1`,
    [tenant, alunoId, hojeISO],
  );
  return rows[0] ?? null;
}

export async function devolverCreditoPacote(
  tenant: string, alunoId: number, pacoteAlunoId: number,
): Promise<void> {
  if (pacoteAlunoId > 0) {
    await run(
      "UPDATE pacotes_alunos SET creditos_restantes = creditos_restantes + 1 WHERE id = ? AND tenant_id = ?",
      [pacoteAlunoId, tenant],
    );
    return;
  }
  const pacote = await get<{ id: number }>(
    `SELECT id FROM pacotes_alunos WHERE tenant_id = ? AND aluno_id = ?
     ORDER BY comprado_em DESC, id DESC LIMIT 1`,
    [tenant, alunoId],
  );
  if (pacote) {
    await run(
      "UPDATE pacotes_alunos SET creditos_restantes = creditos_restantes + 1 WHERE id = ? AND tenant_id = ?",
      [pacote.id, tenant],
    );
  }
}

export async function createBooking(
  input: CreateBookingInput,
  env: Record<string, unknown>,
  now: Date = new Date(),
): Promise<CreateBookingResult> {
  const tenant = input.tenant;
  const nome = (input.nome ?? "").trim();
  const telefone = digitsOnly(input.telefone ?? "");
  if (nome.length < 2) return { ok: false, error: "Informe o nome completo." };
  if (!isValidPhoneBR(telefone)) return { ok: false, error: "Informe o telefone com DDD." };
  if (!input.termoAceito) return { ok: false, error: "É preciso aceitar o termo de responsabilidade." };
  if (!Number.isInteger(input.aulaId) || input.aulaId <= 0) return { ok: false, error: "Escolha o treino." };
  if (!Number.isInteger(input.professorId) || input.professorId <= 0) return { ok: false, error: "Escolha o personal." };
  if (!isValidDateBR(input.data)) return { ok: false, error: "Data inválida." };
  if (!isValidTimeBR(input.hora)) return { ok: false, error: "Hora inválida." };

  const aula = await get<AulaRow>(
    "SELECT id, name, duration, price FROM aulas WHERE id = ? AND tenant_id = ?",
    [input.aulaId, tenant],
  );
  if (!aula) return { ok: false, error: "Treino não encontrado." };
  const professor = await get<ProfessorRow>(
    "SELECT id, name, comissao_percent FROM professores WHERE id = ? AND tenant_id = ?",
    [input.professorId, tenant],
  );
  if (!professor) return { ok: false, error: "Personal não encontrado." };

  const settings: Settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, input.data);
  if (!dia) return { ok: false, error: "O personal não atende neste dia." };
  if (input.hora < dia.inicio || input.hora >= dia.fim) {
    return { ok: false, error: `Horário fora do funcionamento (${dia.inicio} às ${dia.fim}).` };
  }
  const fimHora = minutesToTime(
    Number(input.hora.slice(0, 2)) * 60 + Number(input.hora.slice(3, 5)) + aula.duration,
  );
  if (fimHora > dia.fim) return { ok: false, error: "O treino termina depois do fechamento." };
  if (await isFolga(tenant, professor.id, input.data)) {
    return { ok: false, error: "O personal não atende neste dia." };
  }
  if (isPastDateTime(input.data, input.hora, now)) {
    return { ok: false, error: "Escolha um horário no futuro." };
  }
  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const [y, m, d] = input.data.split("-").map(Number);
  const [hh, mm] = input.hora.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  if (slot.getTime() - now.getTime() < antecedenciaMs) {
    return { ok: false, error: `Agende com pelo menos ${settings.antecedencia_minima_min} min de antecedência.` };
  }

  let aluno = await get<{ id: number; name: string }>(
    "SELECT id, name FROM alunos WHERE tenant_id = ? AND phone = ?",
    [tenant, telefone],
  );
  if (!(await podeAgendarAluno(tenant, aluno?.id ?? null, now))) {
    return {
      ok: false,
      codigo: "limite_mes",
      error: input.origem === "painel" ? MSG_LIMITE_PAINEL : MSG_LIMITE_PUBLICO,
    };
  }
  if (!aluno) {
    const res = await run(
      "INSERT INTO alunos (tenant_id, name, email, phone, objetivo, observacoes) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, nome, (input.email ?? "").trim(), telefone, (input.objetivo ?? "").trim(), (input.observacoes ?? "").trim()],
    );
    aluno = { id: Number(res.lastInsertRowid), name: nome };
  } else if (input.origem === "painel") {
    if (aluno.name !== nome) {
      await run("UPDATE alunos SET name = ? WHERE id = ? AND tenant_id = ?", [nome, aluno.id, tenant]);
    }
    if (input.objetivo) {
      await run("UPDATE alunos SET objetivo = ? WHERE id = ? AND tenant_id = ?", [(input.objetivo ?? "").trim(), aluno.id, tenant]);
    }
    if (input.observacoes) {
      await run("UPDATE alunos SET observacoes = ? WHERE id = ? AND tenant_id = ?", [(input.observacoes ?? "").trim(), aluno.id, tenant]);
    }
  }
  // Público com aluno que já existe: a ficha não muda (nem campo vazio).

  const conflito = await horarioOcupado(tenant, professor.id, input.data, input.hora, fimHora, { alunoId: aluno.id });
  if (conflito === "profissional") {
    return { ok: false, error: "Este horário já está ocupado." };
  }
  if (conflito === "aluno") {
    // Pelo público, a mesma frase do horário ocupado: "você já tem treino"
    // confirmaria a um estranho que aquele telefone treina naquela hora.
    return { ok: false, error: input.origem === "painel" ? "Este aluno já tem treino neste horário." : "Este horário já está ocupado." };
  }

  const hojeISO = now.toISOString().slice(0, 10);
  let creditoOrigem = "avulso";
  let total = aula.price;
  let pacoteUsado: { id: number; creditos_restantes: number } | null = null;
  // Só o painel gasta crédito na criação; o público, nunca (ver o topo).
  if (input.origem === "painel") pacoteUsado = await pacoteComCredito(tenant, aluno.id, hojeISO);
  if (pacoteUsado) {
    creditoOrigem = "pacote";
    total = 0;
  }

  const sinalValor = total > 0 ? calcularSinal(settings.sinal_tipo, settings.sinal_valor, total) : 0;
  const pix = sinalValor > 0 ? pixDaLoja(settings, tenant, env, nomeDaLoja(tenant, settings, env)) : null;
  let sinalPix = "";
  let pixPayload = "";
  if (pix) {
    pixPayload = buildPixPayload({ chave: pix.chave, nome: pix.nome, cidade: pix.cidade, valor: sinalValor });
    sinalPix = pixPayload;
  }
  const sinalStatus = sinalValor <= 0 ? "isento" : pixPayload ? "pendente" : "isento";

  const identifier = await nextBookingIdentifier();
  // Grava só se o horário continua livre, na MESMA instrução que confere
  // (INSERT ... SELECT ... WHERE NOT EXISTS): dois pedidos ao mesmo tempo
  // para o mesmo horário passavam os dois pela conferência acima.
  const res = await run(
    `INSERT INTO agendamentos (tenant_id, identifier, aluno_id, aula_id, professor_id, scheduled_date, start_time, end_time, status, origem, observacoes, termo_aceito, total, credito_origem, pacote_aluno_id, sinal_valor, sinal_status, sinal_pix)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'agendado', ?, ?, 1, ?, ?, ?, ?, ?, ?
     WHERE NOT EXISTS (
       SELECT 1 FROM agendamentos
       WHERE tenant_id = ? AND scheduled_date = ? AND (professor_id = ? OR aluno_id = ?)
         AND status IN ('agendado', 'confirmado', 'concluido')
         AND start_time < ? AND end_time > ?
     )`,
    [tenant, identifier, aluno.id, aula.id, professor.id, input.data, input.hora, fimHora,
     input.origem ?? "agendamento_publico", (input.observacoes ?? "").trim(), total, creditoOrigem,
     pacoteUsado?.id ?? 0, sinalValor, sinalStatus, sinalPix,
     tenant, input.data, professor.id, aluno.id, fimHora, input.hora],
  );
  if (!res.changes) return { ok: false, error: "Este horário já está ocupado." };
  const bookingId = Number(res.lastInsertRowid);
  if (pacoteUsado) {
    const gasto = await run(
      "UPDATE pacotes_alunos SET creditos_restantes = creditos_restantes - 1 WHERE id = ? AND tenant_id = ? AND creditos_restantes > 0",
      [pacoteUsado.id, tenant],
    );
    if (!gasto.changes) {
      // O crédito acabou entre a leitura e agora (outro agendamento levou):
      // o treino fica avulso, sem sinal, e o personal resolve no painel.
      await run(
        "UPDATE agendamentos SET credito_origem = 'avulso', pacote_aluno_id = 0, total = ? WHERE id = ? AND tenant_id = ?",
        [aula.price, bookingId, tenant],
      );
      creditoOrigem = "avulso";
      total = aula.price;
    }
  }
  return {
    ok: true,
    bookingId,
    identifier,
    alunoId: aluno.id,
    creditoOrigem,
    total,
    sinalValor,
    sinalPix,
    pixPayload,
  };
}

/**
 * O personal desconta um crédito de pacote num agendamento avulso (feito
 * pela agenda pública). Só em agendamento ainda aberto, e só com crédito
 * válido. O total vai a zero e o sinal pendente deixa de ser cobrado.
 */
export async function usarCreditoPacote(
  tenant: string, bookingId: number, now: Date = new Date(),
): Promise<{ ok: boolean; error?: string }> {
  const booking = await get<{ id: number; status: string; credito_origem: string; aluno_id: number }>(
    "SELECT id, status, credito_origem, aluno_id FROM agendamentos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking) return { ok: false, error: "Agendamento não encontrado." };
  if (booking.status !== "agendado" && booking.status !== "confirmado") {
    return { ok: false, error: "Só dá para usar o pacote em treino ainda não realizado." };
  }
  if (booking.credito_origem === "pacote") return { ok: false, error: "Este treino já usa o pacote." };
  const pacote = await pacoteComCredito(tenant, booking.aluno_id, now.toISOString().slice(0, 10));
  if (!pacote) return { ok: false, error: "O aluno não tem crédito de pacote válido." };
  // Marca o treino PRIMEIRO, numa instrução que só passa uma vez: com um
  // toque duplo (ou pedidos em paralelo) só o primeiro desconta o crédito.
  // Antes descontava e depois marcava, e 4 pedidos gastavam 4 créditos.
  const marcado = await run(
    `UPDATE agendamentos SET credito_origem = 'pacote', pacote_aluno_id = ?, total = 0,
       sinal_valor = CASE WHEN sinal_status = 'confirmado' THEN sinal_valor ELSE 0 END,
       sinal_status = CASE WHEN sinal_status = 'confirmado' THEN sinal_status ELSE 'isento' END,
       sinal_pix = CASE WHEN sinal_status = 'confirmado' THEN sinal_pix ELSE '' END,
       updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ? AND credito_origem <> 'pacote' AND status IN ('agendado', 'confirmado')`,
    [pacote.id, bookingId, tenant],
  );
  if (!marcado.changes) return { ok: false, error: "Este treino já usa o pacote." };
  const gasto = await run(
    "UPDATE pacotes_alunos SET creditos_restantes = creditos_restantes - 1 WHERE id = ? AND tenant_id = ? AND creditos_restantes > 0",
    [pacote.id, tenant],
  );
  if (!gasto.changes) {
    // O crédito acabou no meio do caminho: desfaz a marcação.
    await run(
      `UPDATE agendamentos SET credito_origem = ?, pacote_aluno_id = 0, total = (SELECT price FROM aulas WHERE aulas.id = agendamentos.aula_id AND aulas.tenant_id = agendamentos.tenant_id), updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`,
      [booking.credito_origem || "avulso", bookingId, tenant],
    );
    return { ok: false, error: "O aluno não tem crédito de pacote válido." };
  }
  return { ok: true };
}

/** Cancela um agendamento e devolve o crédito do pacote. */
export async function cancelBooking(tenant: string, bookingId: number): Promise<boolean> {
  const booking = await get<{ id: number; status: string; credito_origem: string; aluno_id: number; pacote_aluno_id: number }>(
    "SELECT id, status, credito_origem, aluno_id, pacote_aluno_id FROM agendamentos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking || booking.status === "concluido" || booking.status === "cancelado" || booking.status === "falta" || booking.status === "falta_avisada") {
    return false;
  }
  // Só cancela o que ainda está aberto, numa instrução que só passa uma vez:
  // dois cancelamentos ao mesmo tempo não devolvem o crédito duas vezes.
  const cancelado = await run(
    `UPDATE agendamentos SET status = 'cancelado', updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ? AND status IN ('agendado', 'confirmado')`,
    [bookingId, tenant],
  );
  if (!cancelado.changes) return false;
  if (booking.credito_origem === "pacote") {
    await devolverCreditoPacote(tenant, booking.aluno_id, booking.pacote_aluno_id ?? 0);
  }
  return true;
}
