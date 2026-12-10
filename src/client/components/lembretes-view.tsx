/** Tela Lembretes: fila completa, detalhe e marcar enviado. */
import { useEffect, useState } from "preact/hooks";
import { api, type FilaItem } from "../api";
import { formatDateInput } from "./date-input";
import { LoadState } from "./load-state";
import { EmptyState, FeedbackErro, FeedbackOk, ScreenHeader } from "./ui";

export function LembretesView() {
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [detalhe, setDetalhe] = useState<FilaItem | null>(null);
  const [filtro, setFiltro] = useState<"pendente" | "todos">("pendente");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const f = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
      setFila(f.fila);
    } catch (e) {
      setFila([]);
      setErro((e as Error).message || "Não foi possível carregar os lembretes.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function marcarEnviado(id: number) {
    setErro(""); setOk("");
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      setOk("Marcado como enviado.");
      setDetalhe(null);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  const visiveis = filtro === "pendente"
    ? fila.filter((f) => f.status === "pendente")
    : fila;

  if (carregando || (erro && fila.length === 0)) {
    return (
      <div>
        <ScreenHeader title="Lembretes" subtitle="Fila de WhatsApp para confirmação e lembrete." />
        <LoadState carregando={carregando} erro={erro} onRetry={carregar} />
      </div>
    );
  }

  if (detalhe) {
    return (
      <div>
        <ScreenHeader title="Detalhe do lembrete" subtitle={detalhe.identifier} />
        <FeedbackErro>{erro}</FeedbackErro>
        <FeedbackOk>{ok}</FeedbackOk>
        <div class="card stack-card">
          <p class="card-title">{detalhe.aluno_name}</p>
          <p class="card-meta">
            {detalhe.tipo === "confirmacao" ? "Confirmação" : "Lembrete"}
            {detalhe.janela_min != null ? ` · ${detalhe.janela_min} min antes` : ""}
          </p>
          <p class="card-meta">
            Treino {formatDateInput(detalhe.scheduled_date)} às {detalhe.start_time}
          </p>
          <p class="card-meta" style={{ whiteSpace: "pre-wrap" }}>{detalhe.mensagem}</p>
          <p class="card-meta-soft">Status: {detalhe.status}</p>
          <div class="action-row">
            <a href={detalhe.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary btn-touch" style={{ textDecoration: "none" }}>
              Abrir WhatsApp
            </a>
            {detalhe.status === "pendente" && (
              <button type="button" class="btn-secondary btn-touch" onClick={() => marcarEnviado(detalhe.id)}>
                Marcar enviado
              </button>
            )}
          </div>
        </div>
        <button type="button" class="link-btn link-btn--block" onClick={() => setDetalhe(null)}>
          Voltar à fila
        </button>
      </div>
    );
  }

  return (
    <div>
      <ScreenHeader title="Lembretes" subtitle="Fila de WhatsApp para confirmação e lembrete." />
      <div class="segment" role="tablist">
        <button
          type="button"
          class={`segment__btn${filtro === "pendente" ? " is-active" : ""}`}
          onClick={() => setFiltro("pendente")}
        >
          Pendentes
        </button>
        <button
          type="button"
          class={`segment__btn${filtro === "todos" ? " is-active" : ""}`}
          onClick={() => setFiltro("todos")}
        >
          Todos
        </button>
      </div>
      <FeedbackErro>{erro}</FeedbackErro>
      <FeedbackOk>{ok}</FeedbackOk>

      {visiveis.length === 0 ? (
        <EmptyState
          title={filtro === "pendente" ? "Nada pendente" : "Fila vazia"}
          body="Quando houver treinos com confirmação ou lembrete, eles entram nesta lista."
        />
      ) : visiveis.map((f) => (
        <button key={f.id} type="button" class="card stack-card card-button" onClick={() => setDetalhe(f)}>
          <div class="row-between">
            <p class="card-title">{f.aluno_name}</p>
            <span class="pill" style={{
              background: f.status === "pendente" ? "#FBF0D9" : "#E3F1EA",
              color: f.status === "pendente" ? "#78440A" : "#0D4F2F",
            }}>
              {f.status === "pendente" ? "Pendente" : "Enviado"}
            </span>
          </div>
          <p class="card-meta">
            {f.tipo === "confirmacao" ? "Confirmação" : "Lembrete"} · {formatDateInput(f.scheduled_date)} {f.start_time}
          </p>
        </button>
      ))}
    </div>
  );
}
