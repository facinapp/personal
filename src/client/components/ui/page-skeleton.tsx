/** Esqueleto de carregamento: ritmo visual sem spinner genérico. */
export function PageSkeleton(props: { rows?: number; cards?: number }) {
  const rows = props.rows ?? 3;
  const cards = props.cards ?? 2;
  return (
    <div class="page-skeleton" aria-busy="true" aria-label="Carregando">
      <div class="page-skeleton__hero shimmer" />
      <div class="page-skeleton__stats">
        {Array.from({ length: cards }).map((_, i) => (
          <div key={i} class="page-skeleton__card shimmer" />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} class="page-skeleton__row shimmer" />
      ))}
    </div>
  );
}
