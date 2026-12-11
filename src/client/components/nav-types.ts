/** Rotas de tela do painel (cada uma com módulo próprio). */
export type Tela =
  | "hoje"
  | "agenda"
  | "alunos"
  | "treinos"
  | "pacotes"
  | "avaliacoes"
  | "caixa"
  | "lembretes"
  | "mensagens"
  | "relatorios"
  | "plano"
  | "ajustes";

export const TELAS_PRINCIPAIS: Tela[] = ["hoje", "agenda", "alunos", "caixa"];

export const TODAS_TELAS: Array<{ id: Tela; nome: string; blurb: string }> = [
  { id: "hoje", nome: "Hoje", blurb: "Treinos do dia, confirmações e retorno" },
  { id: "agenda", nome: "Agenda", blurb: "Lista do dia e novo agendamento" },
  { id: "alunos", nome: "Alunos", blurb: "Ficha, pacotes e frequência" },
  { id: "treinos", nome: "Treinos", blurb: "Tipos de treino e personais" },
  { id: "pacotes", nome: "Pacotes", blurb: "Pacotes de aulas e preços" },
  { id: "avaliacoes", nome: "Avaliações físicas", blurb: "Medidas e evolução" },
  { id: "caixa", nome: "Caixa", blurb: "Receita do dia e comissões" },
  { id: "lembretes", nome: "Lembretes", blurb: "Fila de WhatsApp pendente" },
  { id: "mensagens", nome: "Mensagens", blurb: "Avisos manuais para a base" },
  { id: "relatorios", nome: "Relatórios", blurb: "Receita e frequência por período" },
  { id: "plano", nome: "Meu plano", blurb: "Alunos ativos no mês e limite" },
  { id: "ajustes", nome: "Ajustes", blurb: "Horários, sinal e regras" },
];
