/**
 * Ponto ÚNICO de configuração do plano do personal.facin.app.
 *
 * Tetos e preços vivem só aqui. Os preços são PROPOSTA interna: nenhuma
 * tela mostra preço como cobrança ativa, e não existe cobrança
 * automática. A ativação do plano pago é manual (suporte do facin).
 */
export const PLANO_CONFIG = {
  metrica: "alunos_ativos",
  metricaNome: "alunos ativos",
  /** Aluno ativo = concluiu ao menos um treino no mês. */
  tetoGratis: 5,
  carenciaHoras: 72,
  fusoHorario: "America/Sao_Paulo",
  profissionaisGratis: 1,
  profissionaisPago: 2,
  nomePago: "Personal Pro",
  /** PROPOSTA. Nunca exibir ao cliente final como cobrança. */
  precosProposta: {
    status: "proposta",
    pagoMensal: 29.9,
    pagoMensalNoAnual: 23.9,
    addons: {
      usuarioExtra: 9.9,
      paginaExtra: 14.9,
    },
  },
  recursosPagos: [
    "relatorios",
    "caixa_periodo",
    "avaliacao_completa",
    "profissional_extra",
    "sem_marca",
  ],
} as const;

export type RecursoPago = (typeof PLANO_CONFIG.recursosPagos)[number];
