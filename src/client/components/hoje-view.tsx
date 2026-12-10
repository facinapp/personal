/** Tela Hoje: resumo do dia, próximos treinos, confirmações e retorno. */
import { useEffect, useState } from "preact/hooks";
import { api, type Agendamento, type FilaItem } from "../api";
import { formatBRL, hojeISO } from "../lib/format";
import { DateInput, parseDateInput, formatDateInput } from "./date-input";
import { LoadState } from "./load-state";
import { EmptyState, FeedbackErro, ScreenHeader, StatusPill } from "./ui";

export function HojeView() {
  const [data, setData] = useState(hojeISO());
  const [resumo, setResumo] = useState<null | {
    total: number; por_status: Record<string, number>; receita: number; proximos: Agendamento[];
  }>(null);
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [retorno, setRetorno] = useState<Array<{
    aluno_id: number; aluno_name: string; aluno_phone: string;
    ultima_visita: string; dias_sem_visita: number; mensagem: string; whatsapp_link: string;
  }>>([]);
  const [pacotesAcabando, setPacotesAcabando] = useState<Array<{
    aluno_id: number; aluno_name: string; pacote_nome: string; creditos_restantes: number;
  }>>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [forma, setForma] = useState<Record<number, string>>({});

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const r = await api<{ total: number; por_status: Record<string, number>; receita: number; proximos: Agendamento[] }>(
        "GET", `/api/owner/resumo?data=${d}`,
      );
      setResumo(r);
      const f = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
      setFila(f.fila);
      const ret = await api<{ lista: typeof retorno; pacotes_acabando?: typeof pacotesAcabando }>("GET", "/api/retencao/retorno");
      setRetorno(ret.lista);
      setPacotesAcabando(ret.pacotes_acabando ?? []);
    } catch (e) {
      setResumo(null);
      setErro((e as Error).message || "Não foi possível carregar o dia.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  async function mudarStatus(id: number, status: string) {
    try {
      const body: Record<string, unknown> = { status };
      if (status === "concluido") {
        const f = forma[id];
        if (!f) { setErro("Escolha a forma de pagamento para concluir."); return; }
        body.forma_pagamento = f;
      }
      await api("PATCH", `/api/owner/agendamentos/${id}/status`, body);
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function marcarEnviado(id: number) {
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  const confirmacoes = fila.filter((f) => f.tipo === "confirmacao" && f.status === "pendente");
  const lembretes = fila.filter((f) => f.tipo === "lembrete" && f.status === "pendente");

  return (
    <div>
      <ScreenHeader
        title="Hoje"
        subtitle="Treinos do dia, confirmações e quem precisa voltar."
      />
      <div class="field-block">
        <DateInput
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) setData(iso);
          }}
        />
      </div>

      {(carregando || (erro && !resumo)) && (
        <LoadState carregando={carregando} erro={erro} onRetry={() => carregar(data)} />
      )}
      {erro && resumo && <FeedbackErro>{erro}</FeedbackErro>}

      {resumo && (
        <>
          <div class="stat-row">
            <div class="card stat-card">
              <p class="font-mono stat-card__num">{resumo.total}</p>
              <p class="stat-card__label">treinos no dia</p>
            </div>
            <div class="card stat-card">
              <p class="font-mono stat-card__num">{formatBRL(resumo.receita)}</p>
              <p class="stat-card__label">no bolso</p>
            </div>
          </div>

          <h2 class="section-title">Próximos treinos</h2>
          {resumo.proximos.length === 0 && (
            <EmptyState
              title="Nada neste dia"
              body="Quando alguém agendar, o treino aparece aqui para confirmar e concluir."
            />
          )}
          {resumo.proximos.map((b) => (
            <div key={b.id} class="card stack-card">
              <div class="row-between">
                <p class="card-title">{b.aluno_name}</p>
                <StatusPill status={b.status} />
              </div>
              <p class="card-meta">{b.aula_name} com {b.professor_name}</p>
              <p class="font-mono card-meta">
                {b.start_time} às {b.end_time} · {formatBRL(b.total)}
                {b.credito_origem !== "avulso" ? ` · ${b.credito_origem}` : ""}
              </p>
              <p class="card-meta-soft">Código {b.identifier}</p>
              {b.sinal_status === "pendente" && (
                <div class="warn-banner">
                  Sinal de {formatBRL(b.sinal_valor)} aguardando confirmação.
                  <button
                    type="button"
                    class="link-btn"
                    onClick={async () => {
                      await api("POST", `/api/owner/agendamentos/${b.id}/sinal-confirmado`);
                      await carregar(data);
                    }}
                  >
                    Confirmar recebimento
                  </button>
                </div>
              )}
              <div class="action-row">
                {b.status === "agendado" && (
                  <button type="button" class="btn-secondary btn-touch" onClick={() => mudarStatus(b.id, "confirmado")}>
                    Confirmar
                  </button>
                )}
                {b.status === "confirmado" && (
                  <>
                    <select
                      class="field btn-touch"
                      value={forma[b.id] ?? ""}
                      onChange={(e) => setForma({ ...forma, [b.id]: (e.target as HTMLSelectElement).value })}
                    >
                      <option value="">Pagamento...</option>
                      <option value="pix">Pix</option>
                      <option value="dinheiro">Dinheiro</option>
                      <option value="cartao">Cartão</option>
                    </select>
                    <button type="button" class="btn-primary btn-touch" onClick={() => mudarStatus(b.id, "concluido")}>
                      Realizado
                    </button>
                    <button type="button" class="btn-secondary btn-touch" onClick={() => mudarStatus(b.id, "falta")}>
                      Falta
                    </button>
                    <button type="button" class="btn-secondary btn-touch" onClick={() => mudarStatus(b.id, "falta_avisada")}>
                      Falta avisada
                    </button>
                  </>
                )}
                {(b.status === "agendado" || b.status === "confirmado") && (
                  <button type="button" class="btn-secondary btn-touch" onClick={() => mudarStatus(b.id, "cancelado")}>
                    Cancelar
                  </button>
                )}
              </div>
            </div>
          ))}

          <h2 class="section-title">Confirmar hoje</h2>
          {confirmacoes.length === 0 ? (
            <EmptyState title="Nada para confirmar" body="Quando houver treinos pedindo confirmação, a fila aparece aqui." />
          ) : confirmacoes.map((f) => (
            <FilaCard key={f.id} item={f} onEnviado={() => marcarEnviado(f.id)} />
          ))}

          <h2 class="section-title">Lembretes para enviar</h2>
          {lembretes.length === 0 ? (
            <EmptyState title="Fila limpa" body="Os lembretes pendentes do WhatsApp ficam nesta lista." />
          ) : lembretes.map((f) => (
            <FilaCard key={f.id} item={f} onEnviado={() => marcarEnviado(f.id)} />
          ))}

          <h2 class="section-title">Hora de voltar</h2>
          {retorno.length === 0 ? (
            <EmptyState title="Ninguém sumido" body="Alunos sem treino há alguns dias entram aqui para você chamar." />
          ) : retorno.map((r) => (
            <div key={r.aluno_id} class="card stack-card">
              <p class="card-title">{r.aluno_name}</p>
              <p class="card-meta">
                Último treino {formatDateInput(r.ultima_visita)} · {r.dias_sem_visita} dias sem treinar
              </p>
              <p class="card-meta">{r.mensagem}</p>
              <a href={r.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none" }}>
                Chamar no WhatsApp
              </a>
            </div>
          ))}

          {pacotesAcabando.length > 0 && (
            <>
              <h2 class="section-title">Pacote acabando</h2>
              {pacotesAcabando.map((p) => (
                <div key={`${p.aluno_id}-${p.pacote_nome}`} class="card stack-card">
                  <p class="card-title">{p.aluno_name}</p>
                  <p class="card-meta">
                    {p.pacote_nome} · {p.creditos_restantes}{" "}
                    {p.creditos_restantes === 1 ? "aula restante" : "aulas restantes"}
                  </p>
                </div>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}

function FilaCard(props: { item: FilaItem; onEnviado: () => void }) {
  const f = props.item;
  return (
    <div class="card stack-card">
      <p class="card-title">{f.aluno_name} · {f.identifier}</p>
      <p class="card-meta">{f.mensagem}</p>
      <div class="action-row">
        <a href={f.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary btn-touch" style={{ textDecoration: "none" }}>
          Enviar no WhatsApp
        </a>
        <button type="button" class="btn-secondary btn-touch" onClick={props.onEnviado}>
          Marcar enviado
        </button>
      </div>
    </div>
  );
}
