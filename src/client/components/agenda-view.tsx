/** Tela Agenda: lista do dia, detalhe/status e criação de agendamento. */
import { useEffect, useState } from "preact/hooks";
import { api, type Agendamento, type Aula, type Professor } from "../api";
import { formatBRL, hojeISO } from "../lib/format";
import { DateInput, parseDateInput, formatDateInput } from "./date-input";
import { LoadState } from "./load-state";
import { EmptyState, FeedbackErro, FeedbackOk, ScreenHeader, StatusPill } from "./ui";

export function AgendaView() {
  const [data, setData] = useState(hojeISO());
  const [lista, setLista] = useState<Agendamento[]>([]);
  const [aulas, setAulas] = useState<Aula[]>([]);
  const [professores, setProfessores] = useState<Professor[]>([]);
  const [detalhe, setDetalhe] = useState<Agendamento | null>(null);
  const [criando, setCriando] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [forma, setForma] = useState("");
  const [novo, setNovo] = useState({
    nome: "", telefone: "", email: "", aula_id: 0, professor_id: 0, hora: "08:00", observacoes: "",
  });

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const a = await api<{ agendamentos: Agendamento[] }>("GET", `/api/owner/agendamentos?data=${d}`);
      setLista(a.agendamentos);
      const aulasRes = await api<{ aulas: Aula[] }>("GET", "/api/owner/aulas");
      setAulas(aulasRes.aulas);
      const profRes = await api<{ professores: Professor[] }>("GET", "/api/owner/professores");
      setProfessores(profRes.professores);
      setNovo((n) => ({
        ...n,
        aula_id: n.aula_id || aulasRes.aulas[0]?.id || 0,
        professor_id: n.professor_id || profRes.professores[0]?.id || 0,
      }));
    } catch (e) {
      setLista([]);
      setErro((e as Error).message || "Não foi possível carregar a agenda.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  async function mudarStatus(id: number, status: string) {
    setErro("");
    setOk("");
    try {
      const body: Record<string, unknown> = { status };
      if (status === "concluido") {
        if (!forma) { setErro("Escolha a forma de pagamento para concluir."); return; }
        body.forma_pagamento = forma;
      }
      await api("PATCH", `/api/owner/agendamentos/${id}/status`, body);
      setOk("Status atualizado.");
      setDetalhe(null);
      setForma("");
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function usarPacote(id: number) {
    setErro("");
    setOk("");
    try {
      await api("POST", `/api/owner/agendamentos/${id}/usar-pacote`, {});
      setOk("Crédito do pacote descontado.");
      setDetalhe(null);
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function criar() {
    setErro("");
    setOk("");
    try {
      await api("POST", "/api/owner/agendamentos", {
        nome: novo.nome,
        telefone: novo.telefone,
        email: novo.email,
        aula_id: novo.aula_id,
        professor_id: novo.professor_id,
        data,
        hora: novo.hora,
        observacoes: novo.observacoes,
      });
      setOk("Treino agendado.");
      setCriando(false);
      setNovo({
        nome: "", telefone: "", email: "",
        aula_id: aulas[0]?.id || 0,
        professor_id: professores[0]?.id || 0,
        hora: "08:00", observacoes: "",
      });
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando || (erro && lista.length === 0 && !criando)) {
    return (
      <div>
        <ScreenHeader title="Agenda" subtitle="Treinos do dia e novos agendamentos." />
        <LoadState carregando={carregando} erro={erro} onRetry={() => carregar(data)} />
      </div>
    );
  }

  if (detalhe) {
    return (
      <div>
        <ScreenHeader title="Detalhe do treino" subtitle={`Código ${detalhe.identifier}`} />
        <FeedbackErro>{erro}</FeedbackErro>
        <FeedbackOk>{ok}</FeedbackOk>
        <div class="card stack-card">
          <div class="row-between">
            <p class="card-title">{detalhe.aluno_name}</p>
            <StatusPill status={detalhe.status} />
          </div>
          <p class="card-meta">{detalhe.aula_name} com {detalhe.professor_name}</p>
          <p class="font-mono card-meta">
            {formatDateInput(detalhe.scheduled_date)} · {detalhe.start_time} às {detalhe.end_time}
          </p>
          <p class="card-meta">{formatBRL(detalhe.total)} · {detalhe.aluno_phone}</p>
          {detalhe.observacoes && <p class="card-meta">Obs: {detalhe.observacoes}</p>}
          {detalhe.status === "confirmado" && (
            <div class="field-block">
              <label class="label">Forma de pagamento</label>
              <select class="field" value={forma} onChange={(e) => setForma((e.target as HTMLSelectElement).value)}>
                <option value="">Escolha...</option>
                <option value="pix">Pix</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="cartao">Cartão</option>
              </select>
            </div>
          )}
          <div class="action-row" style={{ marginTop: 12 }}>
            {detalhe.status === "agendado" && (
              <button type="button" class="btn-secondary btn-touch" onClick={() => mudarStatus(detalhe.id, "confirmado")}>
                Confirmar
              </button>
            )}
            {detalhe.status === "confirmado" && (
              <>
                <button type="button" class="btn-primary btn-touch" onClick={() => mudarStatus(detalhe.id, "concluido")}>
                  Realizado
                </button>
                <button type="button" class="btn-secondary btn-touch" onClick={() => mudarStatus(detalhe.id, "falta")}>
                  Falta
                </button>
              </>
            )}
            {(detalhe.status === "agendado" || detalhe.status === "confirmado") && detalhe.credito_origem !== "pacote" && (
              <button type="button" class="btn-secondary btn-touch" onClick={() => usarPacote(detalhe.id)}>
                Usar crédito do pacote
              </button>
            )}
            {(detalhe.status === "agendado" || detalhe.status === "confirmado") && (
              <button type="button" class="btn-secondary btn-touch" onClick={() => mudarStatus(detalhe.id, "cancelado")}>
                Cancelar treino
              </button>
            )}
          </div>
        </div>
        <button type="button" class="link-btn link-btn--block" onClick={() => setDetalhe(null)}>
          Voltar à lista
        </button>
      </div>
    );
  }

  if (criando) {
    return (
      <div>
        <ScreenHeader title="Novo agendamento" subtitle={`Para ${formatDateInput(data)}`} />
        <FeedbackErro>{erro}</FeedbackErro>
        <label class="label">Nome do aluno</label>
        <input class="field" value={novo.nome} onInput={(e) => setNovo({ ...novo, nome: (e.target as HTMLInputElement).value })} />
        <div class="field-block">
          <label class="label">Telefone</label>
          <input class="field" inputMode="tel" value={novo.telefone} onInput={(e) => setNovo({ ...novo, telefone: (e.target as HTMLInputElement).value })} />
        </div>
        <div class="field-block">
          <label class="label">E-mail (opcional)</label>
          <input class="field" inputMode="email" value={novo.email} onInput={(e) => setNovo({ ...novo, email: (e.target as HTMLInputElement).value })} />
        </div>
        <div class="field-block">
          <label class="label">Treino</label>
          <select class="field" value={novo.aula_id} onChange={(e) => setNovo({ ...novo, aula_id: Number((e.target as HTMLSelectElement).value) })}>
            {aulas.map((a) => <option key={a.id} value={a.id}>{a.name} · {formatBRL(a.price)}</option>)}
          </select>
        </div>
        <div class="field-block">
          <label class="label">Personal</label>
          <select class="field" value={novo.professor_id} onChange={(e) => setNovo({ ...novo, professor_id: Number((e.target as HTMLSelectElement).value) })}>
            {professores.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div class="field-block">
          <label class="label">Horário</label>
          <input class="field" value={novo.hora} onInput={(e) => setNovo({ ...novo, hora: (e.target as HTMLInputElement).value })} placeholder="08:00" />
        </div>
        <div class="field-block">
          <label class="label">Observações</label>
          <input class="field" value={novo.observacoes} onInput={(e) => setNovo({ ...novo, observacoes: (e.target as HTMLInputElement).value })} />
        </div>
        <button
          type="button"
          class="btn-primary"
          style={{ marginTop: 16 }}
          disabled={!novo.nome.trim() || !novo.telefone.trim() || !novo.aula_id || !novo.professor_id}
          onClick={criar}
        >
          Agendar treino
        </button>
        <button type="button" class="link-btn link-btn--block" onClick={() => setCriando(false)}>
          Cancelar
        </button>
      </div>
    );
  }

  return (
    <div>
      <ScreenHeader
        title="Agenda"
        subtitle="Treinos do dia e novos agendamentos."
        action={
          <button type="button" class="btn-secondary btn-compact" onClick={() => setCriando(true)}>
            Novo
          </button>
        }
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
      <FeedbackErro>{erro}</FeedbackErro>
      <FeedbackOk>{ok}</FeedbackOk>

      {lista.length === 0 ? (
        <EmptyState
          title="Dia livre"
          body="Nenhum treino nesta data. Agende pelo painel ou pelo link público."
          action={
            <button type="button" class="btn-primary" onClick={() => setCriando(true)}>
              Agendar treino
            </button>
          }
        />
      ) : (
        lista.map((b) => (
          <button
            key={b.id}
            type="button"
            class="card stack-card card-button"
            onClick={() => setDetalhe(b)}
          >
            <div class="row-between">
              <p class="card-title">{b.aluno_name}</p>
              <StatusPill status={b.status} />
            </div>
            <p class="card-meta">{b.aula_name} · {b.start_time} às {b.end_time}</p>
            <p class="font-mono card-meta-soft">{formatBRL(b.total)} · {b.identifier}</p>
          </button>
        ))
      )}
    </div>
  );
}
