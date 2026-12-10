/** Estado de carga reutilizável: esqueleto, erro com retry, ou filhos. */
import type { ComponentChildren } from "preact";
import { PageSkeleton } from "./ui/page-skeleton";
import { StateError } from "./ui/state-error";

export function LoadState(props: {
  carregando?: boolean;
  erro?: string;
  onRetry?: () => void;
  children?: ComponentChildren;
  skeletonRows?: number;
}) {
  if (props.erro) {
    return <StateError message={props.erro} onRetry={props.onRetry} />;
  }
  if (props.carregando) {
    return <PageSkeleton rows={props.skeletonRows ?? 3} />;
  }
  return <>{props.children}</>;
}
