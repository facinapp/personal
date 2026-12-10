/** Erro de tela com botão de tentar de novo. */
export function StateError(props: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div class="state-error" role="alert">
      <p class="state-error__msg">{props.message}</p>
      {props.onRetry && (
        <button type="button" class="btn-secondary" onClick={props.onRetry}>
          Tentar de novo
        </button>
      )}
    </div>
  );
}
