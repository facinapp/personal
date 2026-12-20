/** Tela Meu plano: uso do mês, teto, estado e o que o Personal Pro libera. */
import { LoadState } from "./load-state";
import { PlanoAviso } from "./plano-aviso";
import { ScreenHeader } from "./ui";
import { nomeDoMes, usePlano, type RecursoPago } from "./use-plano";
import { AssinarThelinkpays, useThelinkpays } from "./assinar-thelinkpays";

const RECURSOS: Array<{ id: RecursoPago; nome: string; texto: string }> = [
  { id: "relatorios", nome: "Relatórios", texto: "Receita e frequência por período, para ver quem está sumindo." },
  { id: "caixa_periodo", nome: "Fechamento por período", texto: "Pacotes vendidos, aulas avulsas e renovações em um intervalo." },
  { id: "avaliacao_completa", nome: "Avaliação física completa", texto: "Cintura, quadril, braço, coxa e a evolução entre avaliações." },
  { id: "profissional_extra", nome: "Segundo personal", texto: "Um parceiro com agenda própria no mesmo painel." },
  { id: "sem_marca", nome: "Sem a marca do facin", texto: "Sua página e a confirmação do treino sem a linha do facin." },
];

const ESTADO: Record<string, string> = {
  ilimitado: "Sem limite",
  livre: "Dentro do limite",
  carencia: "No limite, tudo liberado por 72h",
  bloqueado: "Limite atingido",
};

function formatarData(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

export function PlanoView() {
  const tlp = useThelinkpays();
  const { plano, erro, carregando, recarregar } = usePlano();

  if (carregando || !plano) {
    return (
      <div>
        <ScreenHeader title="Meu plano" subtitle="Uso do mês e o que está liberado." />
        <LoadState carregando={carregando} erro={erro} onRetry={recarregar} />
      </div>
    );
  }

  const pago = plano.plano === "pago";
  const teto = plano.teto ?? 0;
  const pct = pago || teto === 0 ? 100 : Math.min(100, Math.round((plano.alunos_ativos / teto) * 100));
  const wa = plano.suporte_whatsapp
    ? `https://wa.me/${plano.suporte_whatsapp.replace(/\D/g, "")}?text=${encodeURIComponent("Oi! Quero ativar o Personal Pro no meu personal.facin.app.")}`
    : "";

  return (
    <div>
      <ScreenHeader title="Meu plano" subtitle={`Uso de ${nomeDoMes(plano.mes)}, contado no horário de Brasília.`} />
      <PlanoAviso plano={plano} />

      <div class="card plano-card">
        <div class="row-between">
          <p class="card-title" style={{ margin: 0 }}>{plano.nome_plano}</p>
          <span class={`pill ${pago ? "plano-pill--pro" : "plano-pill--gratis"}`}>{ESTADO[plano.estado]}</span>
        </div>
        <p class="plano-uso font-mono">
          {plano.alunos_ativos}
          {!pago && <span class="plano-uso__teto"> de {teto}</span>}
        </p>
        <p class="card-meta" style={{ marginTop: 0 }}>alunos ativos em {nomeDoMes(plano.mes)}</p>
        <div class="plano-barra" role="progressbar" aria-valuemin={0} aria-valuemax={teto || plano.alunos_ativos} aria-valuenow={plano.alunos_ativos}>
          <div class={`plano-barra__fill${plano.estado === "carencia" || plano.estado === "bloqueado" ? " is-cheio" : ""}`} style={{ width: `${pct}%` }} />
        </div>
        <p class="card-meta-soft">
          Aluno ativo é quem concluiu pelo menos um treino no mês. Treinos são ilimitados.
          {!pago && " A contagem volta a zero todo dia 1º."}
        </p>
        {pago && plano.ativado_em && <p class="card-meta-soft">Ativo desde {formatarData(plano.ativado_em)}.</p>}
      </div>

      <AssinarThelinkpays estado={tlp} />
      {!tlp?.ligado && (<>
      {!pago && (
        <div class="card stack-card">
          <p class="card-title">Como funciona o limite</p>
          <p class="card-meta">
            No plano grátis você atende até {teto} alunos ativos por mês. Ao chegar no limite, tudo continua
            funcionando por 72h. Depois, só o agendamento de alunos novos fica parado até o mês virar.
          </p>
          <p class="card-meta">
            Caixa, agenda já marcada, treinos em andamento e suas fichas nunca são travados.
          </p>
        </div>
      )}

      <h2 class="section-title">Personal Pro</h2>
      <p class="card-meta" style={{ marginTop: 0 }}>Alunos e treinos sem limite, mais estes recursos:</p>
      <ul class="plano-recursos">
        {RECURSOS.map((r) => (
          <li key={r.id} class="card plano-recurso">
            <div>
              <p class="card-title" style={{ margin: 0 }}>{r.nome}</p>
              <p class="card-meta">{r.texto}</p>
            </div>
            <span class={`pill ${plano.recursos[r.id] ? "plano-pill--pro" : "plano-pill--gratis"}`}>
              {plano.recursos[r.id] ? "Liberado" : "No Pro"}
            </span>
          </li>
        ))}
      </ul>

      {!pago && (
        <div class="card stack-card">
          <p class="card-title">Ativar o Personal Pro</p>
          <p class="card-meta">
            A ativação é feita pelo suporte do facin. Nada é cobrado automaticamente.
          </p>
          {wa ? (
            <a class="btn-primary" style={{ textDecoration: "none", marginTop: 12 }} href={wa} target="_blank" rel="noopener">
              Falar com o suporte no WhatsApp
            </a>
          ) : (
            <p class="card-meta">Peça a ativação ao suporte do facin pelo canal que você já usa.</p>
          )}
        </div>
      )}
      </>)}
    </div>
  );
}
