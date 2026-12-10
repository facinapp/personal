/** Estado de carga reutilizável: spinner, erro com tentar de novo, ou vazio. */
import type { ComponentChildren } from "preact";

export function LoadState(props: {
  carregando?: boolean;
  erro?: string;
  onRetry?: () => void;
  children?: ComponentChildren;
}) {
  if (props.erro) {
    return (
      <div style={{ padding: "12px 0" }}>
        <p style={{
          color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B",
          borderRadius: 12, padding: 12, margin: "0 0 12px",
        }}>
          {props.erro}
        </p>
        {props.onRetry && (
          <button class="btn-secondary" onClick={props.onRetry}>
            Tentar de novo
          </button>
        )}
      </div>
    );
  }
  if (props.carregando) {
    return <p style={{ color: "#57534C", margin: "12px 0" }}>Carregando...</p>;
  }
  return <>{props.children}</>;
}
