/** Aviso do plano na casca do painel; recarrega a cada troca de tela. */
import { PlanoAviso } from "./plano-aviso";
import { usePlano } from "./use-plano";

export function PlanoAvisoTopo() {
  const { plano } = usePlano();
  return <PlanoAviso plano={plano} />;
}
