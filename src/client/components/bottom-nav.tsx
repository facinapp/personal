import type { Tela } from "./nav-types";
import { TELAS_PRINCIPAIS } from "./nav-types";

const LABELS: Record<string, string> = {
  hoje: "Hoje",
  agenda: "Agenda",
  alunos: "Alunos",
  caixa: "Caixa",
};

export function BottomNav(props: {
  tela: Tela;
  maisAberto: boolean;
  onSelect: (t: Tela) => void;
  onMais: () => void;
}) {
  const principalAtiva = TELAS_PRINCIPAIS.includes(props.tela) && !props.maisAberto;

  return (
    <nav class="bottom-nav" aria-label="Navegação principal">
      {TELAS_PRINCIPAIS.map((t) => (
        <button
          key={t}
          type="button"
          class={`bottom-nav__item${principalAtiva && props.tela === t ? " is-active" : ""}`}
          onClick={() => props.onSelect(t)}
        >
          {LABELS[t]}
        </button>
      ))}
      <button
        type="button"
        class={`bottom-nav__item${props.maisAberto || !TELAS_PRINCIPAIS.includes(props.tela) ? " is-active" : ""}`}
        onClick={props.onMais}
        aria-expanded={props.maisAberto}
      >
        Mais
      </button>
    </nav>
  );
}
