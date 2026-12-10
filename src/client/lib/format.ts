/** Formatação compartilhada do painel (moeda, data, status). */

export function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function hojeISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function statusPill(status: string): { bg: string; color: string; label: string } {
  switch (status) {
    case "agendado": return { bg: "#FBF0D9", color: "#78440A", label: "Agendado" };
    case "confirmado": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Confirmado" };
    case "concluido": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Realizado" };
    case "cancelado": return { bg: "#FBE6E4", color: "#8B1D1D", label: "Cancelado" };
    case "falta": return { bg: "#FBE6E4", color: "#8B1D1D", label: "Falta" };
    case "falta_avisada": return { bg: "#FBF0D9", color: "#78440A", label: "Falta avisada" };
    default: return { bg: "#E7E2D7", color: "#4A4640", label: status };
  }
}

const DIAS_CURTO = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const DIAS_LONGO = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export function diaNome(i: number, curto = false): string {
  return (curto ? DIAS_CURTO : DIAS_LONGO)[i] ?? "";
}

export function resumoHorarios(horarios: Record<string, { aberto: boolean; inicio: string; fim: string }>): string[] {
  const linhas: string[] = [];
  for (let i = 0; i < 7; i++) {
    const h = horarios[String(i)];
    if (!h?.aberto) continue;
    linhas.push(`${diaNome(i, true)} ${h.inicio}–${h.fim}`);
  }
  return linhas;
}
