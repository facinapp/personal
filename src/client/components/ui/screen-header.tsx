/** Cabeçalho de tela: título + apoio curto. Uma voz por módulo. */
import type { ComponentChildren } from "preact";

export function ScreenHeader(props: {
  title: string;
  subtitle?: string;
  action?: ComponentChildren;
}) {
  return (
    <header class="screen-header">
      <div class="screen-header__text">
        <h1 class="screen-header__title">{props.title}</h1>
        {props.subtitle && <p class="screen-header__sub">{props.subtitle}</p>}
      </div>
      {props.action && <div class="screen-header__action">{props.action}</div>}
    </header>
  );
}
