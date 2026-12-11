/** Tela Caixa: receita do dia, formas e comissões. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { formatBRL, hojeISO } from "../lib/format";
import { DateInput, parseDateInput, formatDateInput } from "./date-input";
import { LoadState } from "./load-state";
import { EmptyState, FeedbackErro, ScreenHeader } from "./ui";
import { CaixaPeriodo } from "./caixa-periodo";
import { usePlano } from "./use-plano";

export function CaixaView() {
  const { plano } = usePlano();
  const [data, setData] = useState(hojeISO());
  const [caixa, setCaixa] = useState<null | {
    total: number; por_forma: Record<string, number>;
    comissao_por_professor: Array<{ professor_id: number; professor_name: string; comissao: number; atendimentos: number }>;
    treinos: number; pacotes: number; sinais: number;
  }>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const c = await api<NonNullable<typeof caixa>>("GET", `/api/owner/caixa?data=${d}`);
      setCaixa(c);
    } catch (e) {
      setCaixa(null);
      setErro((e as Error).message || "Não foi possível carregar o caixa.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  return (
    <div>
      <ScreenHeader title="Caixa" subtitle="Receita do dia, formas de pagamento e comissão." />
      <div class="field-block">
        <DateInput
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) setData(iso);
          }}
        />
      </div>
      {(carregando || (erro && !caixa)) && (
        <LoadState carregando={carregando} erro={erro} onRetry={() => carregar(data)} />
      )}
      {erro && caixa && <FeedbackErro>{erro}</FeedbackErro>}
      {caixa && (
        <>
          <div class="card stat-card" style={{ textAlign: "center", marginBottom: 12 }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 32, fontWeight: 700 }}>{formatBRL(caixa.total)}</p>
            <p class="stat-card__label">
              {caixa.treinos} treinos · {caixa.pacotes} pacotes vendidos
            </p>
          </div>

          <h2 class="section-title">Por forma de pagamento</h2>
          {Object.keys(caixa.por_forma).length === 0 ? (
            <EmptyState
              title="Sem entradas neste dia"
              body="Quando você concluir treinos avulsos ou vender pacotes, o valor aparece aqui."
            />
          ) : (
            Object.entries(caixa.por_forma).map(([forma, valor]) => (
              <div key={forma} class="card row-between" style={{ marginBottom: 8 }}>
                <span style={{ textTransform: "capitalize" }}>{forma}</span>
                <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(valor)}</span>
              </div>
            ))
          )}

          {caixa.sinais > 0 && (
            <div class="card row-between" style={{ marginBottom: 8 }}>
              <span>Sinais confirmados</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(caixa.sinais)}</span>
            </div>
          )}

          {caixa.comissao_por_professor.length > 0 && (
            <>
              <h2 class="section-title">Comissão</h2>
              {caixa.comissao_por_professor.map((c) => (
                <div key={c.professor_id} class="card row-between" style={{ marginBottom: 8 }}>
                  <span>{c.professor_name} · {c.atendimentos} {c.atendimentos === 1 ? "treino" : "treinos"}</span>
                  <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(c.comissao)}</span>
                </div>
              ))}
            </>
          )}
        </>
      )}

      <h2 class="section-title">Fechamento por período</h2>
      {plano && <CaixaPeriodo liberado={plano.recursos.caixa_periodo} />}
    </div>
  );
}
