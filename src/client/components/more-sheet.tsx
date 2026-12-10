import { TODAS_TELAS, type Tela } from "./nav-types";

export function MoreSheet(props: {
  open: boolean;
  atual: Tela;
  onSelect: (t: Tela) => void;
  onClose: () => void;
  onSair: () => void;
}) {
  if (!props.open) return null;

  return (
    <div class="more-sheet" role="dialog" aria-label="Mais módulos">
      <button type="button" class="more-sheet__backdrop" aria-label="Fechar" onClick={props.onClose} />
      <div class="more-sheet__panel">
        <div class="more-sheet__handle" />
        <p class="more-sheet__title">Todos os módulos</p>
        <ul class="more-sheet__list">
          {TODAS_TELAS.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                class={`more-sheet__item${props.atual === item.id ? " is-active" : ""}`}
                onClick={() => props.onSelect(item.id)}
              >
                <span class="more-sheet__nome">{item.nome}</span>
                <span class="more-sheet__blurb">{item.blurb}</span>
              </button>
            </li>
          ))}
        </ul>
        <button type="button" class="btn-secondary more-sheet__sair" onClick={props.onSair}>
          Sair do painel
        </button>
      </div>
    </div>
  );
}
