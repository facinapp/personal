/** Faixas de feedback inline (erro / ok). */
export function FeedbackErro(props: { children: string }) {
  if (!props.children) return null;
  return <p class="feedback feedback--erro" role="alert">{props.children}</p>;
}

export function FeedbackOk(props: { children: string }) {
  if (!props.children) return null;
  return <p class="feedback feedback--ok" role="status">{props.children}</p>;
}
