/**
 * Relatórios por período e fechamento de caixa por período (Personal Pro).
 * Só leitura, sempre filtrada por tenant_id.
 */
import { query } from "../db.ts";
import { isValidDateBR } from "../../shared/format.ts";

const MAX_DIAS = 366;

function centavos(v: number): number {
  return Math.round(v * 100) / 100;
}

/** Valida o intervalo AAAA-MM-DD; devolve a mensagem de erro ou "". */
export function validarPeriodo(inicio: string, fim: string): string {
  if (!isValidDateBR(inicio) || !isValidDateBR(fim)) return "Período inválido. Informe início e fim.";
  if (inicio > fim) return "A data inicial precisa ser antes da final.";
  const dias = (new Date(`${fim}T12:00:00Z`).getTime() - new Date(`${inicio}T12:00:00Z`).getTime()) / 86_400_000;
  if (dias > MAX_DIAS) return "Escolha um período de até um ano.";
  return "";
}

export interface FrequenciaAluno {
  aluno_id: number;
  aluno_name: string;
  realizados: number;
  faltas: number;
  ultimo_treino: string;
}

export async function relatorioPeriodo(tenant: string, inicio: string, fim: string): Promise<{
  inicio: string;
  fim: string;
  receita: { total: number; treinos_avulsos: number; pacotes_vendidos: number; por_forma: Record<string, number> };
  treinos: { realizados: number; faltas: number; cancelados: number };
  frequencia: FrequenciaAluno[];
}> {
  const agds = await query<{ aluno_id: number; aluno_name: string; status: string; total: number; forma_pagamento: string; scheduled_date: string }>(
    `SELECT b.aluno_id, COALESCE(al.name, '') as aluno_name, b.status, b.total, b.forma_pagamento, b.scheduled_date
     FROM agendamentos b LEFT JOIN alunos al ON al.id = b.aluno_id AND al.tenant_id = b.tenant_id
     WHERE b.tenant_id = ? AND b.scheduled_date >= ? AND b.scheduled_date <= ?`,
    [tenant, inicio, fim],
  );
  const pacotes = await query<{ preco: number; forma_pagamento: string }>(
    `SELECT p.preco, pa.forma_pagamento FROM pacotes_alunos pa
     JOIN pacotes p ON p.id = pa.pacote_id AND p.tenant_id = pa.tenant_id
     WHERE pa.tenant_id = ? AND pa.comprado_em >= ? AND pa.comprado_em <= ?`,
    [tenant, inicio, fim],
  );
  const porForma: Record<string, number> = {};
  let avulsos = 0;
  let realizados = 0;
  let faltas = 0;
  let cancelados = 0;
  const freq = new Map<number, FrequenciaAluno>();
  for (const a of agds) {
    const f = freq.get(a.aluno_id) ?? { aluno_id: a.aluno_id, aluno_name: a.aluno_name, realizados: 0, faltas: 0, ultimo_treino: "" };
    if (a.status === "concluido") {
      realizados += 1;
      f.realizados += 1;
      if (a.scheduled_date > f.ultimo_treino) f.ultimo_treino = a.scheduled_date;
      if (a.total > 0) {
        avulsos += a.total;
        const forma = a.forma_pagamento || "não informado";
        porForma[forma] = (porForma[forma] ?? 0) + a.total;
      }
    } else if (a.status === "falta" || a.status === "falta_avisada") {
      faltas += 1;
      f.faltas += 1;
    } else if (a.status === "cancelado") {
      cancelados += 1;
    }
    freq.set(a.aluno_id, f);
  }
  let vendidos = 0;
  for (const p of pacotes) {
    vendidos += p.preco;
    const forma = p.forma_pagamento || "não informado";
    porForma[forma] = (porForma[forma] ?? 0) + p.preco;
  }
  const frequencia = [...freq.values()]
    .filter((f) => f.realizados + f.faltas > 0)
    .sort((a, b) => (a.ultimo_treino || "").localeCompare(b.ultimo_treino || "") || b.faltas - a.faltas);
  return {
    inicio,
    fim,
    receita: {
      total: centavos(avulsos + vendidos),
      treinos_avulsos: centavos(avulsos),
      pacotes_vendidos: centavos(vendidos),
      por_forma: Object.fromEntries(Object.entries(porForma).map(([k, v]) => [k, centavos(v)])),
    },
    treinos: { realizados, faltas, cancelados },
    frequencia,
  };
}

export async function caixaPeriodo(tenant: string, inicio: string, fim: string): Promise<{
  inicio: string;
  fim: string;
  total: number;
  avulsos: { quantidade: number; valor: number };
  pacotes: { quantidade: number; valor: number };
  renovacoes: { quantidade: number; valor: number };
  sinais: number;
  comissao_por_professor: Array<{ professor_id: number; professor_name: string; comissao: number; atendimentos: number }>;
}> {
  const concluidos = await query<{ total: number; professor_id: number; professor_name: string; comissao_valor: number }>(
    `SELECT b.total, b.professor_id, COALESCE(st.name, '') as professor_name, b.comissao_valor
     FROM agendamentos b LEFT JOIN professores st ON st.id = b.professor_id AND st.tenant_id = b.tenant_id
     WHERE b.tenant_id = ? AND b.status = 'concluido' AND b.scheduled_date >= ? AND b.scheduled_date <= ?`,
    [tenant, inicio, fim],
  );
  const vendas = await query<{ id: number; aluno_id: number; preco: number; anteriores: number }>(
    `SELECT pa.id, pa.aluno_id, p.preco,
       (SELECT COUNT(*) FROM pacotes_alunos ant
         WHERE ant.tenant_id = pa.tenant_id AND ant.aluno_id = pa.aluno_id
           AND (ant.comprado_em < pa.comprado_em OR (ant.comprado_em = pa.comprado_em AND ant.id < pa.id))) as anteriores
     FROM pacotes_alunos pa JOIN pacotes p ON p.id = pa.pacote_id AND p.tenant_id = pa.tenant_id
     WHERE pa.tenant_id = ? AND pa.comprado_em >= ? AND pa.comprado_em <= ?`,
    [tenant, inicio, fim],
  );
  const sinais = await query<{ v: number }>(
    `SELECT COALESCE(SUM(sinal_valor), 0) as v FROM agendamentos
     WHERE tenant_id = ? AND sinal_status = 'confirmado' AND scheduled_date >= ? AND scheduled_date <= ?`,
    [tenant, inicio, fim],
  );
  let avulsosQtd = 0;
  let avulsosValor = 0;
  const comissao = new Map<number, { professor_name: string; comissao: number; atendimentos: number }>();
  for (const c of concluidos) {
    if (c.total > 0) { avulsosQtd += 1; avulsosValor += c.total; }
    const e = comissao.get(c.professor_id) ?? { professor_name: c.professor_name, comissao: 0, atendimentos: 0 };
    e.comissao += c.comissao_valor;
    e.atendimentos += 1;
    comissao.set(c.professor_id, e);
  }
  let pacQtd = 0;
  let pacValor = 0;
  let renQtd = 0;
  let renValor = 0;
  for (const v of vendas) {
    pacQtd += 1;
    pacValor += v.preco;
    if (Number(v.anteriores) > 0) { renQtd += 1; renValor += v.preco; }
  }
  return {
    inicio,
    fim,
    total: centavos(avulsosValor + pacValor),
    avulsos: { quantidade: avulsosQtd, valor: centavos(avulsosValor) },
    pacotes: { quantidade: pacQtd, valor: centavos(pacValor) },
    renovacoes: { quantidade: renQtd, valor: centavos(renValor) },
    sinais: centavos(Number(sinais[0]?.v ?? 0)),
    comissao_por_professor: [...comissao.entries()].map(([id, v]) => ({
      professor_id: id,
      professor_name: v.professor_name,
      comissao: centavos(v.comissao),
      atendimentos: v.atendimentos,
    })),
  };
}
