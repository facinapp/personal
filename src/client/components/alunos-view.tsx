/** Tela Alunos: lista, ficha (detalhe), criação e edição. */
import { useEffect, useState } from "preact/hooks";
import { api, type Agendamento, type Aluno, type Avaliacao, type Pacote } from "../api";
import { formatDateInput } from "./date-input";
import { LoadState } from "./load-state";
import { EmptyState, FeedbackErro, FeedbackOk, ScreenHeader, StatusPill } from "./ui";

type Modo = "lista" | "ficha" | "criar" | "editar";

export function AlunosView() {
  const [alunos, setAlunos] = useState<Aluno[]>([]);
  const [modo, setModo] = useState<Modo>("lista");
  const [selecionado, setSelecionado] = useState<Aluno | null>(null);
  const [ficha, setFicha] = useState<null | {
    aluno: Aluno;
    treinos: Agendamento[];
    pacotes: Array<{ pacote_nome: string; creditos_restantes: number; valido_ate: string }>;
    avaliacoes: Avaliacao[];
    frequencia: { realizados: number; faltas: number; faltas_avisadas: number; total: number; mes: string };
  }>(null);
  const [form, setForm] = useState({ name: "", phone: "", email: "", objetivo: "", observacoes: "" });
  const [pacotesDisponiveis, setPacotesDisponiveis] = useState<Pacote[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ alunos: Aluno[] }>("GET", "/api/owner/alunos");
      setAlunos(d.alunos);
      const pc = await api<{ pacotes: Pacote[] }>("GET", "/api/owner/pacotes");
      setPacotesDisponiveis(pc.pacotes.filter((p) => p.ativo));
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar os alunos.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function abrirAluno(a: Aluno) {
    setErro("");
    setSelecionado(a);
    setModo("ficha");
    try {
      const f = await api<NonNullable<typeof ficha>>("GET", `/api/owner/alunos/${a.id}/ficha`);
      setFicha(f);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function salvarNovo() {
    setErro("");
    setOk("");
    try {
      await api("POST", "/api/owner/alunos", form);
      setOk("Aluno cadastrado.");
      setModo("lista");
      setForm({ name: "", phone: "", email: "", objetivo: "", observacoes: "" });
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function salvarEdicao() {
    if (!selecionado) return;
    setErro("");
    setOk("");
    try {
      await api("PUT", `/api/owner/alunos/${selecionado.id}`, form);
      setOk("Aluno atualizado.");
      await carregar();
      const atualizado = { ...selecionado, ...form };
      setSelecionado(atualizado);
      await abrirAluno(atualizado);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function remover() {
    if (!selecionado) return;
    setErro("");
    setOk("");
    try {
      await api("DELETE", `/api/owner/alunos/${selecionado.id}`);
      setOk("Aluno removido.");
      setSelecionado(null);
      setFicha(null);
      setModo("lista");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function venderPacote(pacoteId: number) {
    if (!selecionado) return;
    setErro("");
    setOk("");
    try {
      await api("POST", `/api/owner/alunos/${selecionado.id}/pacote`, {
        pacote_id: pacoteId, forma_pagamento: "pix",
      });
      setOk("Pacote vendido.");
      await abrirAluno(selecionado);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando || (erro && alunos.length === 0 && modo === "lista")) {
    return (
      <div>
        <ScreenHeader title="Alunos" subtitle="Ficha, pacotes e frequência." />
        <LoadState carregando={carregando} erro={erro} onRetry={carregar} />
      </div>
    );
  }

  if (modo === "criar" || modo === "editar") {
    return (
      <div>
        <ScreenHeader
          title={modo === "criar" ? "Novo aluno" : "Editar aluno"}
          subtitle="Nome e telefone são o mínimo para agendar."
        />
        <FeedbackErro>{erro}</FeedbackErro>
        <label class="label">Nome</label>
        <input class="field" value={form.name} onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} />
        <div class="field-block">
          <label class="label">Telefone</label>
          <input class="field" inputMode="tel" value={form.phone} onInput={(e) => setForm({ ...form, phone: (e.target as HTMLInputElement).value })} />
        </div>
        <div class="field-block">
          <label class="label">E-mail</label>
          <input class="field" inputMode="email" value={form.email} onInput={(e) => setForm({ ...form, email: (e.target as HTMLInputElement).value })} />
        </div>
        <div class="field-block">
          <label class="label">Objetivo</label>
          <input class="field" value={form.objetivo} onInput={(e) => setForm({ ...form, objetivo: (e.target as HTMLInputElement).value })} />
        </div>
        <div class="field-block">
          <label class="label">Observações</label>
          <input class="field" value={form.observacoes} onInput={(e) => setForm({ ...form, observacoes: (e.target as HTMLInputElement).value })} />
        </div>
        <button
          type="button"
          class="btn-primary"
          style={{ marginTop: 16 }}
          disabled={!form.name.trim() || !form.phone.trim()}
          onClick={modo === "criar" ? salvarNovo : salvarEdicao}
        >
          {modo === "criar" ? "Cadastrar aluno" : "Salvar alterações"}
        </button>
        <button
          type="button"
          class="link-btn link-btn--block"
          onClick={() => setModo(selecionado ? "ficha" : "lista")}
        >
          Cancelar
        </button>
      </div>
    );
  }

  if (modo === "ficha" && selecionado && ficha) {
    return (
      <div>
        <ScreenHeader title={ficha.aluno.name} subtitle={ficha.aluno.phone} />
        <FeedbackErro>{erro}</FeedbackErro>
        <FeedbackOk>{ok}</FeedbackOk>
        <div class="card stack-card">
          {ficha.aluno.objetivo && <p class="card-meta">Objetivo: {ficha.aluno.objetivo}</p>}
          {ficha.aluno.observacoes && <p class="card-meta">Obs: {ficha.aluno.observacoes}</p>}
          <div class="action-row">
            <button
              type="button"
              class="btn-secondary btn-touch"
              onClick={() => {
                setForm({
                  name: ficha.aluno.name,
                  phone: ficha.aluno.phone,
                  email: ficha.aluno.email || "",
                  objetivo: ficha.aluno.objetivo || "",
                  observacoes: ficha.aluno.observacoes || "",
                });
                setModo("editar");
              }}
            >
              Editar
            </button>
            <button type="button" class="btn-secondary btn-touch" onClick={remover}>
              Remover
            </button>
          </div>
        </div>

        <h2 class="section-title">Frequência do mês</h2>
        <div class="card">
          <p class="card-meta" style={{ margin: 0 }}>
            {ficha.frequencia.realizados} realizados · {ficha.frequencia.faltas} faltas · {ficha.frequencia.faltas_avisadas} faltas avisadas
          </p>
        </div>

        <h2 class="section-title">Pacotes</h2>
        {ficha.pacotes.length === 0 ? (
          <EmptyState title="Sem pacote ativo" body="Venda um pacote para consumir aulas no agendamento." />
        ) : ficha.pacotes.map((p, i) => (
          <div key={i} class="card stack-card">
            <p class="card-title">{p.pacote_nome}</p>
            <p class="card-meta">{p.creditos_restantes} créditos · válido até {formatDateInput(p.valido_ate)}</p>
          </div>
        ))}
        {pacotesDisponiveis.length > 0 && (
          <div class="action-row" style={{ marginBottom: 8 }}>
            {pacotesDisponiveis.map((p) => (
              <button
                key={p.id}
                type="button"
                class="btn-secondary btn-compact"
                onClick={() => venderPacote(p.id)}
              >
                Vender {p.nome}
              </button>
            ))}
          </div>
        )}

        <h2 class="section-title">Avaliações recentes</h2>
        {ficha.avaliacoes.length === 0 ? (
          <EmptyState title="Sem avaliação" body="Registre medidas na tela Avaliações físicas." />
        ) : ficha.avaliacoes.slice(0, 3).map((av) => (
          <div key={av.id} class="card stack-card">
            <p class="card-title">{formatDateInput(av.data)}</p>
            <p class="card-meta">
              Peso {av.peso} kg · Altura {av.altura} cm · Cintura {av.cintura} · Quadril {av.quadril}
            </p>
          </div>
        ))}

        <h2 class="section-title">Últimos treinos</h2>
        {ficha.treinos.length === 0 ? (
          <EmptyState title="Ainda sem treinos" body="Os agendamentos deste aluno aparecem aqui." />
        ) : ficha.treinos.slice(0, 8).map((t) => (
          <p key={t.id} class="card-meta" style={{ margin: "6px 0" }}>
            {formatDateInput(t.scheduled_date)} {t.start_time} · {t.aula_name}{" "}
            <StatusPill status={t.status} />
          </p>
        ))}

        <button
          type="button"
          class="link-btn link-btn--block"
          onClick={() => { setSelecionado(null); setFicha(null); setModo("lista"); }}
        >
          Voltar à lista
        </button>
      </div>
    );
  }

  return (
    <div>
      <ScreenHeader
        title="Alunos"
        subtitle="Aluno voltando é o que mantém a agenda cheia."
        action={
          <button
            type="button"
            class="btn-secondary btn-compact"
            onClick={() => {
              setForm({ name: "", phone: "", email: "", objetivo: "", observacoes: "" });
              setModo("criar");
            }}
          >
            Novo
          </button>
        }
      />
      <FeedbackErro>{erro}</FeedbackErro>
      <FeedbackOk>{ok}</FeedbackOk>
      {alunos.length === 0 ? (
        <EmptyState
          title="Nenhum aluno ainda"
          body="Cadastre quem treina com você. O agendamento público também cria a ficha."
          action={
            <button type="button" class="btn-primary" onClick={() => setModo("criar")}>
              Cadastrar aluno
            </button>
          }
        />
      ) : alunos.map((a) => (
        <button key={a.id} type="button" class="card stack-card card-button" onClick={() => abrirAluno(a)}>
          <p class="card-title">{a.name}</p>
          <p class="card-meta">{a.phone}</p>
          {a.objetivo && <p class="card-meta-soft">{a.objetivo}</p>}
        </button>
      ))}
    </div>
  );
}
