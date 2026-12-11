/** Tela Relatórios (Personal Pro): receita e frequência por período. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { formatBRL, hojeISO } from "../lib/format";
import { formatDateInput } from "./date-input";
import { LoadState } from "./load-state";
import { PeriodoInput, fimDoMes, inicioDoMes } from "./periodo-input";
import { RecursoPro } from "./recurso-pro";
import { EmptyState, FeedbackErro, ScreenHeader } from "./ui";
import { usePlano } from "./use-plano";

interface Relatorio {
  inicio: string;
  fim: string;
  receita: { total: number; treinos_avulsos: number; pacotes_vendidos: number; por_forma: Record<string, number> };
  treinos: { realizados: number; faltas: number; cancelados: number };
  frequencia: Array<{ aluno_id: number; aluno_name: string; realizados: number; faltas: number; ultimo_treino: string }>;
}

function diasDesde(iso: string): number {
  if (!iso) return 0;
  return Math.max(0, Math.floor((new Date(`${hojeISO()}T12:00:00`).getTime() - new Date(`${iso}T12:00:00`).getTime()) / 86_400_000));
}

function quando(ultimo: string): string {
  if (!ultimo) return "sem treino";
  const dias = diasDesde(ultimo);
  if (dias === 0) return "hoje";
  return dias === 1 ? "há 1 dia" : `há ${dias} dias`;
}

export function RelatoriosView() {
  const { plano, erro: erroPlano, carregando: carregandoPlano, recarregar } = usePlano();
  const [rel, setRel] = useState<Relatorio | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);

  async function buscar(inicio: string, fim: string) {
    setErro("");
    setCarregando(true);
    try {
      setRel(await api<Relatorio>("GET", `/api/owner/relatorios?inicio=${inicio}&fim=${fim}`));
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar o relatório.");
    } finally {
      setCarregando(false);
    }
  }

  const liberado = Boolean(plano?.recursos.relatorios);
  useEffect(() => { if (liberado) buscar(inicioDoMes(), fimDoMes()); }, [liberado]);

  if (carregandoPlano || !plano) {
    return (
      <div>
        <ScreenHeader title="Relatórios" subtitle="Receita e frequência por período." />
        <LoadState carregando={carregandoPlano} erro={erroPlano} onRetry={recarregar} />
      </div>
    );
  }

  if (!liberado) {
    return (
      <div>
        <ScreenHeader title="Relatórios" subtitle="Receita e frequência por período." />
        <RecursoPro
          titulo="Relatórios por período"
          texto="Veja quanto entrou em cada período e quais alunos estão treinando menos, para chamar de volta antes de perder."
        />
      </div>
    );
  }

  return (
    <div>
      <ScreenHeader title="Relatórios" subtitle="Receita e frequência por período." />
      <PeriodoInput onBuscar={buscar} carregando={carregando} />
      <FeedbackErro>{erro}</FeedbackErro>
      {carregando && !rel && <LoadState carregando />}
      {rel && (
        <>
          <p class="card-meta">{formatDateInput(rel.inicio)} a {formatDateInput(rel.fim)}</p>
          <div class="card stat-card" style={{ marginBottom: 8 }}>
            <p class="font-mono stat-card__num" style={{ fontSize: 28 }}>{formatBRL(rel.receita.total)}</p>
            <p class="stat-card__label">
              {formatBRL(rel.receita.treinos_avulsos)} em avulsos · {formatBRL(rel.receita.pacotes_vendidos)} em pacotes
            </p>
          </div>
          <div class="stat-row">
            <div class="card stat-card">
              <p class="stat-card__num">{rel.treinos.realizados}</p>
              <p class="stat-card__label">realizados</p>
            </div>
            <div class="card stat-card">
              <p class="stat-card__num">{rel.treinos.faltas}</p>
              <p class="stat-card__label">faltas</p>
            </div>
            <div class="card stat-card">
              <p class="stat-card__num">{rel.treinos.cancelados}</p>
              <p class="stat-card__label">cancelados</p>
            </div>
          </div>

          <h2 class="section-title">Frequência dos alunos</h2>
          <p class="card-meta" style={{ marginTop: 0 }}>Quem treinou há mais tempo aparece primeiro.</p>
          {rel.frequencia.length === 0 ? (
            <EmptyState title="Sem treinos no período" body="Escolha outro intervalo ou conclua treinos na agenda." />
          ) : rel.frequencia.map((f) => (
            <div key={f.aluno_id} class="card row-between" style={{ marginBottom: 8 }}>
              <div>
                <p class="card-title" style={{ margin: 0 }}>{f.aluno_name || "Aluno"}</p>
                <p class="card-meta">
                  {f.realizados} {f.realizados === 1 ? "treino" : "treinos"}
                  {f.faltas > 0 && ` · ${f.faltas} ${f.faltas === 1 ? "falta" : "faltas"}`}
                </p>
              </div>
              <p class="card-meta" style={{ textAlign: "right" }}>
                {quando(f.ultimo_treino)}
              </p>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
