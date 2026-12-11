/**
 * Plano do tenant, contador mensal de alunos ativos e aviso de limite.
 *
 * Regras (tetos em plano-config.ts):
 *   - Aluno ativo = concluiu ao menos um treino no mês (America/Sao_Paulo).
 *     O contador só anda na conclusão do treino e conta cada aluno uma vez
 *     por mês (chave primária de uso_mensal).
 *   - Grátis: ao atingir o teto, abre carência de 72h. Tudo segue
 *     funcionando. Depois da carência, só é bloqueado agendar aluno NOVO
 *     no mês. Caixa, agenda já marcada, treinos em andamento e leitura
 *     nunca travam.
 *   - Pago: sem teto. Ativação manual pelo suporte, registrada no D1.
 */
import { get, run } from "../db.ts";
import { PLANO_CONFIG, type RecursoPago } from "./plano-config.ts";

export type Plano = "gratis" | "pago";
export type EstadoUso = "ilimitado" | "livre" | "carencia" | "bloqueado";

export interface PlanoRow {
  tenant_id: string;
  plano: Plano;
  ativado_em: string;
  origem: string;
  usuarios_extra: number;
  carencia_mes: string;
  carencia_inicio: string;
  observacao: string;
}

export interface EstadoPlano {
  plano: Plano;
  nome_plano: string;
  ativado_em: string;
  origem: string;
  mes: string;
  metrica: string;
  alunos_ativos: number;
  teto: number | null;
  estado: EstadoUso;
  carencia_inicio: string;
  carencia_fim: string;
  horas_restantes: number;
  limite_profissionais: number;
  recursos: Record<RecursoPago, boolean>;
  marca_facin: boolean;
}

const HORA_MS = 60 * 60 * 1000;

/** Mês AAAA-MM do instante no fuso de São Paulo. */
export function mesSaoPaulo(now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: PLANO_CONFIG.fusoHorario,
      year: "numeric",
      month: "2-digit",
    }).formatToParts(now);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    if (y && m) return `${y}-${m}`;
  } catch { /* sem base de fusos: São Paulo é UTC-3 fixo desde 2019 */ }
  return new Date(now.getTime() - 3 * HORA_MS).toISOString().slice(0, 7);
}

export async function getPlano(tenant: string): Promise<PlanoRow> {
  const row = await get<PlanoRow>("SELECT * FROM tenant_plano WHERE tenant_id = ?", [tenant]);
  return row ?? {
    tenant_id: tenant,
    plano: "gratis",
    ativado_em: "",
    origem: "manual",
    usuarios_extra: 0,
    carencia_mes: "",
    carencia_inicio: "",
    observacao: "",
  };
}

export async function contarAlunosAtivos(tenant: string, mes: string): Promise<number> {
  const row = await get<{ n: number }>(
    "SELECT COUNT(*) as n FROM uso_mensal WHERE tenant_id = ? AND mes = ?",
    [tenant, mes],
  );
  return Number(row?.n ?? 0);
}

async function alunoAtivoNoMes(tenant: string, mes: string, alunoId: number): Promise<boolean> {
  const row = await get<{ aluno_id: number }>(
    "SELECT aluno_id FROM uso_mensal WHERE tenant_id = ? AND mes = ? AND aluno_id = ?",
    [tenant, mes, alunoId],
  );
  return Boolean(row);
}

/** Abre a carência do mês uma única vez, quando o grátis atinge o teto. */
async function abrirCarenciaSePreciso(tenant: string, plano: PlanoRow, mes: string, ativos: number, now: Date): Promise<PlanoRow> {
  if (plano.plano === "pago" || ativos < PLANO_CONFIG.tetoGratis || plano.carencia_mes === mes) return plano;
  const inicio = now.toISOString();
  await run(
    `INSERT INTO tenant_plano (tenant_id, carencia_mes, carencia_inicio) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET carencia_mes = excluded.carencia_mes,
       carencia_inicio = excluded.carencia_inicio, updated_at = datetime('now')`,
    [tenant, mes, inicio],
  );
  return { ...plano, carencia_mes: mes, carencia_inicio: inicio };
}

/**
 * Evento que completa a métrica: treino concluído. Conta o aluno uma vez
 * no mês; repetir a conclusão (ou outro treino do mesmo aluno) não soma.
 */
export async function registrarTreinoConcluido(
  tenant: string, alunoId: number, agendamentoId: number, now: Date = new Date(),
): Promise<{ contou: boolean; alunos_ativos: number }> {
  if (!Number.isInteger(alunoId) || alunoId <= 0) {
    return { contou: false, alunos_ativos: await contarAlunosAtivos(tenant, mesSaoPaulo(now)) };
  }
  const mes = mesSaoPaulo(now);
  const res = await run(
    "INSERT OR IGNORE INTO uso_mensal (tenant_id, mes, aluno_id, agendamento_id) VALUES (?, ?, ?, ?)",
    [tenant, mes, alunoId, agendamentoId],
  );
  const ativos = await contarAlunosAtivos(tenant, mes);
  await abrirCarenciaSePreciso(tenant, await getPlano(tenant), mes, ativos, now);
  return { contou: Number(res.changes ?? 0) > 0, alunos_ativos: ativos };
}

export async function estadoPlano(tenant: string, now: Date = new Date()): Promise<EstadoPlano> {
  const mes = mesSaoPaulo(now);
  const ativos = await contarAlunosAtivos(tenant, mes);
  const plano = await abrirCarenciaSePreciso(tenant, await getPlano(tenant), mes, ativos, now);
  const pago = plano.plano === "pago";
  let estado: EstadoUso = pago ? "ilimitado" : "livre";
  let carenciaInicio = "";
  let carenciaFim = "";
  let horasRestantes = 0;
  if (!pago && ativos >= PLANO_CONFIG.tetoGratis && plano.carencia_mes === mes) {
    carenciaInicio = plano.carencia_inicio;
    const fim = new Date(new Date(carenciaInicio).getTime() + PLANO_CONFIG.carenciaHoras * HORA_MS);
    carenciaFim = fim.toISOString();
    const restante = fim.getTime() - now.getTime();
    estado = restante > 0 ? "carencia" : "bloqueado";
    horasRestantes = restante > 0 ? Math.ceil(restante / HORA_MS) : 0;
  }
  const recursos = Object.fromEntries(
    PLANO_CONFIG.recursosPagos.map((r) => [r, pago]),
  ) as Record<RecursoPago, boolean>;
  return {
    plano: plano.plano,
    nome_plano: pago ? PLANO_CONFIG.nomePago : "Grátis",
    ativado_em: plano.ativado_em,
    origem: plano.origem,
    mes,
    metrica: PLANO_CONFIG.metricaNome,
    alunos_ativos: ativos,
    teto: pago ? null : PLANO_CONFIG.tetoGratis,
    estado,
    carencia_inicio: carenciaInicio,
    carencia_fim: carenciaFim,
    horas_restantes: horasRestantes,
    limite_profissionais: pago
      ? PLANO_CONFIG.profissionaisPago + Math.max(0, Number(plano.usuarios_extra) || 0)
      : PLANO_CONFIG.profissionaisGratis,
    recursos,
    marca_facin: !pago,
  };
}

export const MSG_LIMITE_PAINEL =
  `Você chegou ao limite de ${PLANO_CONFIG.tetoGratis} alunos ativos do plano grátis neste mês. ` +
  "Quem já treina com você segue normal. Para agendar alunos novos, peça a ativação do Personal Pro ao suporte do facin.";

export const MSG_LIMITE_PUBLICO =
  "A agenda deste personal está fechada para alunos novos neste mês. Fale com ele pelo WhatsApp.";

export const MSG_RECURSO_PAGO =
  "Este recurso faz parte do Personal Pro. Peça a ativação ao suporte do facin.";

/**
 * Pode criar um agendamento para este aluno? Só nega depois da carência,
 * e só para aluno novo no mês: quem já está ativo, tem treino marcado ou
 * pacote com crédito segue sem bloqueio.
 */
export async function podeAgendarAluno(
  tenant: string, alunoId: number | null, now: Date = new Date(),
): Promise<boolean> {
  const estado = await estadoPlano(tenant, now);
  if (estado.estado !== "bloqueado") return true;
  if (!alunoId) return false;
  if (await alunoAtivoNoMes(tenant, estado.mes, alunoId)) return true;
  const hoje = now.toISOString().slice(0, 10);
  const marcado = await get<{ id: number }>(
    `SELECT id FROM agendamentos WHERE tenant_id = ? AND aluno_id = ?
       AND status IN ('agendado', 'confirmado') AND scheduled_date >= ? LIMIT 1`,
    [tenant, alunoId, hoje],
  );
  if (marcado) return true;
  const pacote = await get<{ id: number }>(
    `SELECT id FROM pacotes_alunos WHERE tenant_id = ? AND aluno_id = ?
       AND creditos_restantes > 0 AND valido_ate >= ? LIMIT 1`,
    [tenant, alunoId, hoje],
  );
  return Boolean(pacote);
}

/** Hoje todo recurso pago abre junto com o plano pago. */
export async function recursoLiberado(tenant: string, _recurso: RecursoPago): Promise<boolean> {
  const plano = await getPlano(tenant);
  return plano.plano === "pago";
}

/** Ativação manual (suporte do facin). Grava data e origem no D1. */
export async function definirPlano(
  tenant: string,
  dados: { plano: Plano; usuarios_extra?: number; observacao?: string },
  now: Date = new Date(),
): Promise<PlanoRow> {
  const atual = await getPlano(tenant);
  const mudou = atual.plano !== dados.plano;
  const ativadoEm = mudou || !atual.ativado_em ? now.toISOString() : atual.ativado_em;
  const extras = Math.max(0, Math.floor(Number(dados.usuarios_extra ?? atual.usuarios_extra) || 0));
  await run(
    `INSERT INTO tenant_plano (tenant_id, plano, ativado_em, origem, usuarios_extra, observacao)
     VALUES (?, ?, ?, 'manual', ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET plano = excluded.plano, ativado_em = excluded.ativado_em,
       origem = 'manual', usuarios_extra = excluded.usuarios_extra, observacao = excluded.observacao,
       updated_at = datetime('now')`,
    [tenant, dados.plano, ativadoEm, extras, (dados.observacao ?? atual.observacao ?? "").slice(0, 280)],
  );
  return getPlano(tenant);
}
