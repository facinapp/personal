/** Linha de marca das páginas públicas. Só aparece no plano grátis. */
export const TEXTO_MARCA = "Treino marcado com o facin";

export function MarcaFacin(props: { visivel: boolean }) {
  if (!props.visivel) return null;
  return (
    <p class="marca-facin">
      <a href="https://personal.facin.app" target="_blank" rel="noopener">{TEXTO_MARCA}</a>
    </p>
  );
}
