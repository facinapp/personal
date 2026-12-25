/**
 * Agendamentos — máquina de status, caixa do dia e comissões.
 *
 * Status: agendado -> confirmado -> concluido | falta | falta_avisada.
 *          agendado/confirmado -> cancelado.
 * Concluir exige forma de pagamento no avulso e trava a comissão.
 * Cancelar devolve o crédito do pacote. Falta consome ou devolve
 * conforme a regra de falta nas configurações.
 */
import { get, query, run } from "../db.ts";
import { formatBRL } from "../../shared/format.ts";
import { parseLocalISO, janelaVencida } from "./lembretes.ts";

export interface BookingRow {
  id: number;
  identifier: string;
  aluno_id: number;
  aula_id: number;
  professor_id: number;
  scheduled_date: string;
  start_time: string;
  end_time: string;
  status: string;
  origem: string;
  observacoes: string;
  termo_aceito: number;
  total: number;
  forma_pagamento: string;
  comissao_valor: number;
  credito_origem: string;
  pacote_aluno_id: number;
  sinal_valor: number;
  sinal_status: string;
  aluno_name: string;
  aluno_phone: string;
  aula_name: string;
  professor_name: string;
}

export const BOOKING_STATUSES = [
  "agendado", "confirmado", "concluido", "cancelado", "falta", "falta_avisada",
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const STATUS_LABELS: Record<BookingStatus, string> = {
  agendado: "Agendado",
  confirmado: "Confirmado",
  concluido: "Realizado",
  cancelado: "Cancelado",
  falta: "Falta",
  falta_avisada: "Falta avisada",
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status as BookingStatus] ?? status;
}

/** Transições permitidas de status. */
export const ALLOWED_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  agendado: ["confirmado", "cancelado"],
  confirmado: ["concluido", "falta", "falta_avisada", "cancelado"],
  concluido: [],
  cancelado: [],
  falta: [],
  falta_avisada: [],
};

export function canTransition(from: string, to: string): boolean {
  const allowed = ALLOWED_TRANSITIONS[from as BookingStatus];
  return allowed ? (allowed as string[]).includes(to) : false;
}

const BOOKING_SELECT = `
  SELECT b.*, c.name as aluno_name, c.phone as aluno_phone,
         s.name as aula_name, st.name as professor_name
  FROM agendamentos b
  LEFT JOIN alunos c ON c.id = b.aluno_id AND c.tenant_id = b.tenant_id
  LEFT JOIN aulas s ON s.id = b.aula_id AND s.tenant_id = b.tenant_id
  LEFT JOIN professores st ON st.id = b.professor_id AND st.tenant_id = b.tenant_id
`;

export async function getBooking(tenant: string, id: number): Promise<BookingRow | null> {
  const row = await get<BookingRow>(
    `${BOOKING_SELECT} WHERE b.id = ? AND b.tenant_id = ?`,
    [id, tenant],
  );
  return row ?? null;
}

export async function getBookingByIdentifier(tenant: string, identifier: string): Promise<BookingRow | null> {
  const row = await get<BookingRow>(
    `${BOOKING_SELECT} WHERE b.identifier = ? AND b.tenant_id = ?`,
    [identifier, tenant],
  );
  return row ?? null;
}

export async function listBookingsForDate(tenant: string, dateISO: string): Promise<BookingRow[]> {
  return query<BookingRow>(
    `${BOOKING_SELECT} WHERE b.tenant_id = ? AND b.scheduled_date = ? ORDER BY b.start_time, b.id`,
    [tenant, dateISO],
  );
}

export async function listBookingsForAluno(tenant: string, alunoId: number): Promise<BookingRow[]> {
  return query<BookingRow>(
    `${BOOKING_SELECT} WHERE b.tenant_id = ? AND b.aluno_id = ? ORDER BY b.scheduled_date DESC, b.start_time DESC`,
    [tenant, alunoId],
  );
}

export interface CaixaRow {
  date: string;
  total: number;
  por_forma: Record<string, number>;
  comissao_por_professor: Array<{ professor_id: number; professor_name: string; comissao: number; atendimentos: number }>;
  treinos: number;
  pacotes: number;
  sinais: number;
}

/** Caixa do dia: treinos concluídos + pacotes vendidos no dia. */
export async function caixaDoDia(tenant: string, dateISO: string): Promise<CaixaRow> {
  const concluidos = await query<{ total: number; forma_pagamento: string; professor_id: number; professor_name: string; comissao_valor: number }>(
    `SELECT b.total, b.forma_pagamento, b.professor_id, COALESCE(st.name, '') as professor_name, b.comissao_valor
     FROM agendamentos b LEFT JOIN professores st ON st.id = b.professor_id AND st.tenant_id = b.tenant_id
     WHERE b.tenant_id = ? AND b.scheduled_date = ? AND b.status = 'concluido'`,
    [tenant, dateISO],
  );
  const pacotesVendidos = await query<{ total: number; forma_pagamento: string }>(
    `SELECT p.preco as total, pa.forma_pagamento
     FROM pacotes_alunos pa
     JOIN pacotes p ON p.id = pa.pacote_id AND p.tenant_id = pa.tenant_id
     WHERE pa.tenant_id = ? AND pa.comprado_em = ?`,
    [tenant, dateISO],
  );
  const sinais = await query<{ valor: number }>(
    `SELECT sinal_valor as valor FROM agendamentos
     WHERE tenant_id = ? AND scheduled_date = ? AND sinal_status = 'confirmado'`,
    [tenant, dateISO],
  );
  const porForma: Record<string, number> = {};
  const comissaoMap = new Map<number, { professor_name: string; comissao: number; atendimentos: number }>();
  let total = 0;
  let treinos = 0;
  for (const row of concluidos) {
    const forma = row.forma_pagamento || "não informado";
    porForma[forma] = (porForma[forma] ?? 0) + row.total;
    total += row.total;
    treinos += 1;
    const entry = comissaoMap.get(row.professor_id) ?? { professor_name: row.professor_name, comissao: 0, atendimentos: 0 };
    entry.comissao += row.comissao_valor;
    entry.atendimentos += 1;
    comissaoMap.set(row.professor_id, entry);
  }
  let pacotesTotal = 0;
  for (const row of pacotesVendidos) {
    const forma = row.forma_pagamento || "não informado";
    porForma[forma] = (porForma[forma] ?? 0) + row.total;
    total += row.total;
    pacotesTotal += 1;
  }
  let sinaisTotal = 0;
  for (const row of sinais) sinaisTotal += row.valor;
  return {
    date: dateISO,
    total: Math.round(total * 100) / 100,
    por_forma: Object.fromEntries(
      Object.entries(porForma).map(([k, v]) => [k, Math.round(v * 100) / 100]),
    ),
    comissao_por_professor: [...comissaoMap.entries()].map(([id, v]) => ({
      professor_id: id,
      professor_name: v.professor_name,
      comissao: Math.round(v.comissao * 100) / 100,
      atendimentos: v.atendimentos,
    })),
    treinos,
    pacotes: pacotesTotal,
    sinais: Math.round(sinaisTotal * 100) / 100,
  };
}

/** Comissão do profissional sobre o valor do treino, travada na conclusão. */
export function calcularComissao(total: number, comissaoPercent: number): number {
  return Math.round(total * (comissaoPercent / 100) * 100) / 100;
}

/** Resumo do dia para o painel: contagem por status + receita do dia. */
export async function resumoDoDia(tenant: string, dateISO: string): Promise<{
  date: string;
  total: number;
  por_status: Record<string, number>;
  receita: number;
  proximos: BookingRow[];
}> {
  const rows = await listBookingsForDate(tenant, dateISO);
  const porStatus: Record<string, number> = {};
  for (const row of rows) {
    porStatus[row.status] = (porStatus[row.status] ?? 0) + 1;
  }
  const caixa = await caixaDoDia(tenant, dateISO);
  return {
    date: dateISO,
    total: rows.length,
    por_status: porStatus,
    receita: Math.round(caixa.total * 100) / 100,
    proximos: rows.filter((r) => r.status === "agendado" || r.status === "confirmado"),
  };
}

/**
 * Há conflito de horário um a um? Qualquer treino ativo do profissional
 * (ou do mesmo aluno) que invada o intervalo [start, end) bloqueia.
 */
export async function horarioOcupado(
  tenant: string,
  professorId: number,
  dateISO: string,
  startTime: string,
  endTime: string,
  opts: { alunoId?: number; ignoreBookingId?: number } = {},
): Promise<"profissional" | "aluno" | null> {
  const ignore = opts.ignoreBookingId ?? 0;
  const prof = await get<{ count: number }>(
    `SELECT COUNT(*) as count FROM agendamentos
     WHERE tenant_id = ? AND professor_id = ? AND scheduled_date = ?
       AND status IN ('agendado', 'confirmado', 'concluido')
       AND start_time < ? AND end_time > ?
       AND id != ?`,
    [tenant, professorId, dateISO, endTime, startTime, ignore],
  );
  if ((prof?.count ?? 0) > 0) return "profissional";
  if (opts.alunoId && opts.alunoId > 0) {
    const aluno = await get<{ count: number }>(
      `SELECT COUNT(*) as count FROM agendamentos
       WHERE tenant_id = ? AND aluno_id = ? AND scheduled_date = ?
         AND status IN ('agendado', 'confirmado', 'concluido')
         AND start_time < ? AND end_time > ?
         AND id != ?`,
      [tenant, opts.alunoId, dateISO, endTime, startTime, ignore],
    );
    if ((aluno?.count ?? 0) > 0) return "aluno";
  }
  return null;
}

/** Frequência do mês na ficha do aluno. */
export async function frequenciaDoMes(tenant: string, alunoId: number, mes: string): Promise<{
  realizados: number;
  faltas: number;
  faltas_avisadas: number;
  cancelados: number;
  total: number;
}> {
  const rows = await query<{ status: string; count: number }>(
    `SELECT status, COUNT(*) as count FROM agendamentos
     WHERE tenant_id = ? AND aluno_id = ? AND substr(scheduled_date, 1, 7) = ?
       AND status IN ('concluido', 'falta', 'falta_avisada', 'cancelado')
     GROUP BY status`,
    [tenant, alunoId, mes],
  );
  const map: Record<string, number> = {};
  for (const r of rows) map[r.status] = r.count;
  const realizados = map.concluido ?? 0;
  const faltas = map.falta ?? 0;
  const faltas_avisadas = map.falta_avisada ?? 0;
  const cancelados = map.cancelado ?? 0;
  return {
    realizados,
    faltas,
    faltas_avisadas,
    cancelados,
    total: realizados + faltas + faltas_avisadas,
  };
}

/** Formata o caixa do dia em texto (para o painel). */
export function caixaResumoTexto(caixa: CaixaRow): string {
  const formas = Object.entries(caixa.por_forma)
    .map(([forma, valor]) => `${forma}: ${formatBRL(valor)}`)
    .join(", ");
  return `Caixa de ${caixa.date}: ${formatBRL(caixa.total)} (${caixa.treinos} treinos, ${caixa.pacotes} pacotes). ${formas}`;
}

export { parseLocalISO, janelaVencida };
