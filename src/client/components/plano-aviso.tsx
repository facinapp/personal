/** Aviso do limite do plano grátis, no topo do painel. */
import type { EstadoPlano } from "./use-plano";
import { abrirTela } from "./use-plano";

export function textoAviso(p: EstadoPlano): { tom: "info" | "alerta"; texto: string } | null {
  if (p.plano === "pago" || p.teto === null) return null;
  if (p.estado === "carencia") {
    return {
      tom: "alerta",
      texto: `Você chegou a ${p.alunos_ativos} alunos ativos neste mês, o limite do plano grátis. ` +
        `Tudo segue funcionando por mais ${p.horas_restantes}h. Depois disso, só alunos novos ficam sem agendar até o mês virar.`,
    };
  }
  if (p.estado === "bloqueado") {
    return {
      tom: "alerta",
      texto: "Limite do plano grátis atingido neste mês. Quem já treina com você segue normal; " +
        "alunos novos voltam a agendar no dia 1º ou com o Personal Pro.",
    };
  }
  if (p.alunos_ativos === p.teto - 1) {
    return { tom: "info", texto: `Falta 1 aluno ativo para o limite de ${p.teto} do plano grátis neste mês.` };
  }
  return null;
}

export function PlanoAviso(props: { plano: EstadoPlano | null }) {
  if (!props.plano) return null;
  const aviso = textoAviso(props.plano);
  if (!aviso) return null;
  return (
    <button
      type="button"
      class={`plano-aviso plano-aviso--${aviso.tom}`}
      onClick={() => abrirTela("plano")}
    >
      <span>{aviso.texto}</span>
      <span class="plano-aviso__link">Ver plano</span>
    </button>
  );
}
