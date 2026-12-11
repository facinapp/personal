/** Aviso no lugar de um recurso do Personal Pro, com caminho para o plano. */
import { abrirTela } from "./use-plano";

export function RecursoPro(props: { titulo: string; texto: string }) {
  return (
    <div class="card recurso-pro" role="note">
      <span class="pill recurso-pro__pill">Personal Pro</span>
      <p class="card-title" style={{ marginTop: 8 }}>{props.titulo}</p>
      <p class="card-meta">{props.texto}</p>
      <button type="button" class="link-btn" onClick={() => abrirTela("plano")}>
        Ver meu plano
      </button>
    </div>
  );
}
