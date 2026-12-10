/** Estado vazio com orientação e ação opcional. */
import type { ComponentChildren } from "preact";

export function EmptyState(props: {
  title: string;
  body: string;
  action?: ComponentChildren;
}) {
  return (
    <div class="empty-state" role="status">
      <p class="empty-state__title">{props.title}</p>
      <p class="empty-state__body">{props.body}</p>
      {props.action && <div class="empty-state__action">{props.action}</div>}
    </div>
  );
}
