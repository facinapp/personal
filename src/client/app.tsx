/** Painel do dono: hoje, agenda, alunos e caixa (navegação inferior, 4 abas). */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken, type Agendamento, type Aula, type Professor, type Aluno, type Pacote, type Avaliacao, type FilaItem } from "./api";
import { LoginView } from "./components/login-view";
import { SettingsView } from "./components/settings-view";
import { MessagesView } from "./components/messages-view";
import { LoadState } from "./components/load-state";
import { DateInput, parseDateInput, formatDateInput } from "./components/date-input";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function hojeISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function statusPill(status: string): { bg: string; color: string; label: string } {
  switch (status) {
    case "agendado": return { bg: "#FBF0D9", color: "#78440A", label: "Agendado" };
    case "confirmado": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Confirmado" };
    case "concluido": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Realizado" };
    case "cancelado": return { bg: "#FBE6E4", color: "#8B1D1D", label: "Cancelado" };
    case "falta": return { bg: "#FBE6E4", color: "#8B1D1D", label: "Falta" };
    case "falta_avisada": return { bg: "#FBF0D9", color: "#78440A", label: "Falta avisada" };
    default: return { bg: "#E7E2D7", color: "#4A4640", label: status };
  }
}

type Aba = "hoje" | "agenda" | "alunos" | "caixa" | "mensagens" | "config";

export function App() {
  const [logado, setLogado] = useState(false);
  const [checando, setChecando] = useState(true);
  const [erroSessao, setErroSessao] = useState("");
  const [aba, setAba] = useState<Aba>("hoje");

  async function checarSessao() {
    setErroSessao("");
    setChecando(true);
    const token = getToken();
    if (token) {
      setLogado(true);
      setChecando(false);
      return;
    }
    try {
      const s = await api<{ hasPin: boolean; accessConfigured?: boolean }>("GET", "/api/owner/status");
      if (!s.hasPin && !s.accessConfigured) setLogado(true);
    } catch (e) {
      setErroSessao((e as Error).message || "Não foi possível verificar a sessão.");
    } finally {
      setChecando(false);
    }
  }

  useEffect(() => { checarSessao(); }, []);

  if (checando || erroSessao) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: 20 }}>
        <LoadState carregando={checando} erro={erroSessao} onRetry={checarSessao} />
      </div>
    );
  }
  if (!logado) return <LoginView onLogin={() => setLogado(true)} />;

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px 20px 96px" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 0" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 24, color: "#12663D" }}>facin</p>
        <div style={{ display: "flex", gap: 8 }}>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("mensagens")}>
            Mensagens
          </button>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("config")}>
            Ajustes
          </button>
          <button
            class="btn-secondary"
            style={{ width: "auto", height: 40, padding: "0 12px" }}
            onClick={() => { setToken(null); setLogado(false); }}
          >
            Sair
          </button>
        </div>
      </header>

      {aba === "hoje" && <Hoje />}
      {aba === "agenda" && <AgendaTab />}
      {aba === "alunos" && <AlunosTab />}
      {aba === "caixa" && <CaixaTab />}
      {aba === "mensagens" && <MessagesView />}
      {aba === "config" && <SettingsView />}

      <nav
        style={{
          position: "fixed", left: 0, right: 0, bottom: 0, background: "#FAF8F4",
          borderTop: "1px solid #D4CEC2", display: "flex", zIndex: 10,
        }}
      >
        {(["hoje", "agenda", "alunos", "caixa"] as Aba[]).map((t) => (
          <button
            key={t}
            style={{
              flex: 1, height: 64, border: "none", cursor: "pointer",
              background: "none", color: aba === t ? "#12663D" : "#57534C",
              fontWeight: aba === t ? 700 : 500, fontSize: 14,
            }}
            onClick={() => setAba(t)}
          >
            {t === "hoje" && "Hoje"}
            {t === "agenda" && "Agenda"}
            {t === "alunos" && "Alunos"}
            {t === "caixa" && "Caixa"}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Hoje() {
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

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Dia organizado</h1>
      <div style={{ marginBottom: 16 }}>
        <DateInput
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) { setData(iso); }
          }}
        />
      </div>
      {(carregando || (erro && !resumo)) && (
        <LoadState carregando={carregando} erro={erro} onRetry={() => carregar(data)} />
      )}
      {erro && resumo && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
      {resumo && (
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{resumo.total}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>treinos no dia</p>
          </div>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{formatBRL(resumo.receita)}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>no bolso</p>
          </div>
        </div>
      )}

      <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>Próximos treinos</h2>
      {resumo?.proximos.length === 0 && <p style={{ color: "#57534C" }}>Nada agendado neste dia.</p>}
      {resumo?.proximos.map((b) => {
        const pill = statusPill(b.status);
        return (
          <div key={b.id} class="card" style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{b.aluno_name}</p>
              <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
            </div>
            <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
              {b.aula_name} com {b.professor_name}
            </p>
            <p class="font-mono" style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {b.start_time} às {b.end_time} · {formatBRL(b.total)}
              {b.credito_origem !== "avulso" ? ` · ${b.credito_origem}` : ""}
            </p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>Código {b.identifier}</p>
            {b.sinal_status === "pendente" && (
              <p style={{ margin: "8px 0 0", color: "#78440A", background: "#FBF0D9", borderRadius: 8, padding: "8px 10px", fontSize: 14 }}>
                Sinal de {formatBRL(b.sinal_valor)} aguardando confirmação.
                <button
                  style={{ background: "none", border: "none", color: "#78440A", fontWeight: 700, marginLeft: 8, cursor: "pointer" }}
                  onClick={async () => {
                    await api("POST", `/api/owner/agendamentos/${b.id}/sinal-confirmado`);
                    await carregar(data);
                  }}
                >
                  Confirmar recebimento
                </button>
              </p>
            )}
            <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
              {b.status === "agendado" && (
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "confirmado")}>
                  Confirmar
                </button>
              )}
              {b.status === "confirmado" && (
                <>
                  <select
                    class="field"
                    style={{ height: 44, flex: 1 }}
                    value={forma[b.id] ?? ""}
                    onChange={(e) => setForma({ ...forma, [b.id]: (e.target as HTMLSelectElement).value })}
                  >
                    <option value="">Pagamento...</option>
                    <option value="pix">Pix</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="cartao">Cartão</option>
                  </select>
                  <button class="btn-primary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "concluido")}>
                    Realizado
                  </button>
                  <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "falta")}>
                    Falta
                  </button>
                  <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "falta_avisada")}>
                    Falta avisada
                  </button>
                </>
              )}
              {(b.status === "agendado" || b.status === "confirmado") && (
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "cancelado")}>
                  Cancelar
                </button>
              )}
            </div>
          </div>
        );
      })}

      <h2 style={{ fontSize: 19, margin: "24px 0 12px" }}>Confirmar hoje</h2>
      {fila.filter((f) => f.tipo === "confirmacao" && f.status === "pendente").length === 0 && (
        <p style={{ color: "#57534C" }}>Nada para confirmar agora.</p>
      )}
      {fila.filter((f) => f.tipo === "confirmacao" && f.status === "pendente").map((f) => (
        <div key={f.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{f.aluno_name} · {f.identifier}</p>
          <p style={{ margin: "6px 0", color: "#4A4640", fontSize: 14 }}>{f.mensagem}</p>
          <div style={{ display: "flex", gap: 8 }}>
            <a href={f.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44, flex: 1 }}>
              Enviar no WhatsApp
            </a>
            <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => marcarEnviado(f.id)}>
              Marcar enviado
            </button>
          </div>
        </div>
      ))}

      <h2 style={{ fontSize: 19, margin: "24px 0 12px" }}>Lembretes para enviar</h2>
      {fila.filter((f) => f.tipo === "lembrete" && f.status === "pendente").length === 0 && (
        <p style={{ color: "#57534C" }}>Nenhum lembrete pendente.</p>
      )}
      {fila.filter((f) => f.tipo === "lembrete" && f.status === "pendente").map((f) => (
        <div key={f.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{f.aluno_name} · {f.identifier}</p>
          <p style={{ margin: "6px 0", color: "#4A4640", fontSize: 14 }}>{f.mensagem}</p>
          <div style={{ display: "flex", gap: 8 }}>
            <a href={f.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44, flex: 1 }}>
              Enviar no WhatsApp
            </a>
            <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => marcarEnviado(f.id)}>
              Marcar enviado
            </button>
          </div>
        </div>
      ))}

      <h2 style={{ fontSize: 19, margin: "24px 0 12px" }}>Hora de voltar</h2>
      {retorno.length === 0 && <p style={{ color: "#57534C" }}>Ninguém sumido por aqui.</p>}
      {retorno.map((r) => (
        <div key={r.aluno_id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{r.aluno_name}</p>
          <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
            Último treino {formatDateInput(r.ultima_visita)} · {r.dias_sem_visita} dias sem treinar
          </p>
          <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>{r.mensagem}</p>
          <a href={r.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44 }}>
            Chamar no WhatsApp
          </a>
        </div>
      ))}

      {pacotesAcabando.length > 0 && (
        <>
          <h2 style={{ fontSize: 19, margin: "24px 0 12px" }}>Pacote acabando</h2>
          {pacotesAcabando.map((p) => (
            <div key={`${p.aluno_id}-${p.pacote_nome}`} class="card" style={{ marginBottom: 12 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{p.aluno_name}</p>
              <p style={{ margin: "4px 0 0", color: "#4A4640", fontSize: 14 }}>
                {p.pacote_nome} · {p.creditos_restantes} {p.creditos_restantes === 1 ? "aula restante" : "aulas restantes"}
              </p>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function AgendaTab() {
  const [aulas, setAulas] = useState<Aula[]>([]);
  const [professores, setProfessores] = useState<Professor[]>([]);
  const [pacotes, setPacotes] = useState<Pacote[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [editAula, setEditAula] = useState<Aula | null>(null);
  const [editPacote, setEditPacote] = useState<Pacote | null>(null);
  const [novaAula, setNovaAula] = useState({ name: "", description: "", duration: 60, price: 80 });
  const [novoPacote, setNovoPacote] = useState({ nome: "", aulas_inclusas: 8, preco: 520, validade_dias: 30 });
  const [novoProf, setNovoProf] = useState({ name: "", title: "Personal trainer", comissao_percent: 0 });

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const a = await api<{ aulas: Aula[] }>("GET", "/api/owner/aulas");
      setAulas(a.aulas);
      const p = await api<{ professores: Professor[] }>("GET", "/api/owner/professores");
      setProfessores(p.professores);
      const pc = await api<{ pacotes: Pacote[] }>("GET", "/api/owner/pacotes");
      setPacotes(pc.pacotes);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar a agenda.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function criarAula() {
    setErro("");
    setOk("");
    try {
      await api("POST", "/api/owner/aulas", { ...novaAula, color: "#12663D", category: "treino" });
      setNovaAula({ name: "", description: "", duration: 60, price: 80 });
      setOk("Treino criado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function salvarAula() {
    if (!editAula) return;
    setErro("");
    setOk("");
    try {
      await api("PUT", `/api/owner/aulas/${editAula.id}`, editAula);
      setEditAula(null);
      setOk("Treino atualizado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function removerAula(id: number) {
    setErro("");
    setOk("");
    try {
      await api("DELETE", `/api/owner/aulas/${id}`);
      setOk("Treino removido.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function criarPacote() {
    setErro("");
    setOk("");
    try {
      await api("POST", "/api/owner/pacotes", { ...novoPacote, ativo: 1 });
      setNovoPacote({ nome: "", aulas_inclusas: 8, preco: 520, validade_dias: 30 });
      setOk("Pacote criado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function salvarPacote() {
    if (!editPacote) return;
    setErro("");
    setOk("");
    try {
      await api("PUT", `/api/owner/pacotes/${editPacote.id}`, editPacote);
      setEditPacote(null);
      setOk("Pacote atualizado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function alternarPacote(p: Pacote) {
    setErro("");
    setOk("");
    try {
      await api("PUT", `/api/owner/pacotes/${p.id}`, { ...p, ativo: p.ativo ? 0 : 1 });
      setOk(p.ativo ? "Pacote desativado." : "Pacote reativado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function criarProf() {
    setErro("");
    setOk("");
    try {
      await api("POST", "/api/owner/professores", { ...novoProf, email: "", color: "#12663D" });
      setNovoProf({ name: "", title: "Personal trainer", comissao_percent: 0 });
      setOk("Personal cadastrado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function removerProf(id: number) {
    setErro("");
    setOk("");
    try {
      await api("DELETE", `/api/owner/professores/${id}`);
      setOk("Personal removido.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando || (erro && aulas.length === 0 && professores.length === 0)) {
    return (
      <div>
        <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Agenda e pacotes</h1>
        <LoadState carregando={carregando} erro={erro} onRetry={carregar} />
      </div>
    );
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Agenda e pacotes</h1>
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
      {ok && <p style={{ color: "#0D4F2F", background: "#E3F1EA", borderRadius: 12, padding: 12 }}>{ok}</p>}

      <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>Tipos de treino</h2>
      {aulas.length === 0 && <p style={{ color: "#57534C" }}>Nenhum treino cadastrado.</p>}
      {aulas.map((a) => (
        <div key={a.id} class="card" style={{ marginBottom: 12 }}>
          {editAula?.id === a.id ? (
            <div>
              <label class="label">Nome</label>
              <input class="field" value={editAula.name} onInput={(e) => setEditAula({ ...editAula, name: (e.target as HTMLInputElement).value })} />
              <div style={{ marginTop: 8 }}>
                <label class="label">Descrição</label>
                <input class="field" value={editAula.description} onInput={(e) => setEditAula({ ...editAula, description: (e.target as HTMLInputElement).value })} />
              </div>
              <div style={{ display: "flex", gap: 12, marginTop: 8 }}>
                <div style={{ flex: 1 }}>
                  <label class="label">Duração (min)</label>
                  <input class="field" type="number" value={editAula.duration} onInput={(e) => setEditAula({ ...editAula, duration: Number((e.target as HTMLInputElement).value) })} />
                </div>
                <div style={{ flex: 1 }}>
                  <label class="label">Preço (R$)</label>
                  <input class="field" type="number" value={editAula.price} onInput={(e) => setEditAula({ ...editAula, price: Number((e.target as HTMLInputElement).value) })} />
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-primary" style={{ height: 44, flex: 1 }} onClick={salvarAula}>Salvar</button>
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => setEditAula(null)}>Cancelar</button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <p style={{ margin: 0, fontWeight: 600 }}>{a.name}</p>
                <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(a.price)}</p>
              </div>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
                {a.duration} min · individual
              </p>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-secondary" style={{ height: 40, flex: 1 }} onClick={() => setEditAula(a)}>Editar</button>
                <button class="btn-secondary" style={{ height: 40, flex: 1 }} onClick={() => removerAula(a.id)}>Remover</button>
              </div>
            </>
          )}
        </div>
      ))}
      <div class="card" style={{ marginTop: 8 }}>
        <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Novo tipo de treino</p>
        <label class="label">Nome</label>
        <input class="field" placeholder="Ex.: Treino funcional" value={novaAula.name} onInput={(e) => setNovaAula({ ...novaAula, name: (e.target as HTMLInputElement).value })} />
        <div style={{ marginTop: 12 }}>
          <label class="label">Descrição</label>
          <input class="field" placeholder="Breve descrição do treino" value={novaAula.description} onInput={(e) => setNovaAula({ ...novaAula, description: (e.target as HTMLInputElement).value })} />
        </div>
        <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
          <div style={{ flex: 1 }}>
            <label class="label">Duração (min)</label>
            <input class="field" type="number" value={novaAula.duration} onInput={(e) => setNovaAula({ ...novaAula, duration: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label">Preço (R$)</label>
            <input class="field" type="number" value={novaAula.price} onInput={(e) => setNovaAula({ ...novaAula, price: Number((e.target as HTMLInputElement).value) })} />
          </div>
        </div>
        <button class="btn-primary" style={{ marginTop: 16 }} disabled={!novaAula.name.trim()} onClick={criarAula}>
          Criar treino
        </button>
      </div>

      <h2 style={{ fontSize: 19, margin: "24px 0 12px" }}>Personal</h2>
      {professores.length === 0 && <p style={{ color: "#57534C" }}>Nenhum personal cadastrado.</p>}
      {professores.map((p) => (
        <div key={p.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
            {p.title}{p.comissao_percent ? ` · comissão ${p.comissao_percent}%` : ""}
          </p>
          <button class="btn-secondary" style={{ height: 40, marginTop: 12 }} onClick={() => removerProf(p.id)}>Remover</button>
        </div>
      ))}
      <div class="card" style={{ marginTop: 8 }}>
        <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Novo personal</p>
        <label class="label">Nome</label>
        <input class="field" placeholder="Nome do personal" value={novoProf.name} onInput={(e) => setNovoProf({ ...novoProf, name: (e.target as HTMLInputElement).value })} />
        <div style={{ marginTop: 12 }}>
          <label class="label">Título</label>
          <input class="field" value={novoProf.title} onInput={(e) => setNovoProf({ ...novoProf, title: (e.target as HTMLInputElement).value })} />
        </div>
        <button class="btn-primary" style={{ marginTop: 16 }} disabled={!novoProf.name.trim()} onClick={criarProf}>
          Cadastrar personal
        </button>
      </div>

      <h2 style={{ fontSize: 19, margin: "24px 0 12px" }}>Pacotes de aulas</h2>
      {pacotes.length === 0 && <p style={{ color: "#57534C" }}>Nenhum pacote cadastrado.</p>}
      {pacotes.map((p) => (
        <div key={p.id} class="card" style={{ marginBottom: 12, opacity: p.ativo ? 1 : 0.55 }}>
          {editPacote?.id === p.id ? (
            <div>
              <label class="label">Nome</label>
              <input class="field" value={editPacote.nome} onInput={(e) => setEditPacote({ ...editPacote, nome: (e.target as HTMLInputElement).value })} />
              <div style={{ display: "flex", gap: 12, marginTop: 8 }}>
                <div style={{ flex: 1 }}>
                  <label class="label">Aulas</label>
                  <input class="field" type="number" value={editPacote.aulas_inclusas} onInput={(e) => setEditPacote({ ...editPacote, aulas_inclusas: Number((e.target as HTMLInputElement).value) })} />
                </div>
                <div style={{ flex: 1 }}>
                  <label class="label">Preço (R$)</label>
                  <input class="field" type="number" value={editPacote.preco} onInput={(e) => setEditPacote({ ...editPacote, preco: Number((e.target as HTMLInputElement).value) })} />
                </div>
                <div style={{ flex: 1 }}>
                  <label class="label">Validade (dias)</label>
                  <input class="field" type="number" value={editPacote.validade_dias} onInput={(e) => setEditPacote({ ...editPacote, validade_dias: Number((e.target as HTMLInputElement).value) })} />
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-primary" style={{ height: 44, flex: 1 }} onClick={salvarPacote}>Salvar</button>
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => setEditPacote(null)}>Cancelar</button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <p style={{ margin: 0, fontWeight: 600 }}>{p.nome}{!p.ativo ? " (inativo)" : ""}</p>
                <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(p.preco)}</p>
              </div>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
                {p.aulas_inclusas} {p.aulas_inclusas === 1 ? "aula" : "aulas"} · válido por {p.validade_dias} dias
              </p>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-secondary" style={{ height: 40, flex: 1 }} onClick={() => setEditPacote(p)}>Editar</button>
                <button class="btn-secondary" style={{ height: 40, flex: 1 }} onClick={() => alternarPacote(p)}>
                  {p.ativo ? "Desativar" : "Reativar"}
                </button>
              </div>
            </>
          )}
        </div>
      ))}
      <div class="card" style={{ marginTop: 8 }}>
        <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Novo pacote</p>
        <label class="label">Nome</label>
        <input class="field" placeholder="Ex.: Mensal 8 aulas" value={novoPacote.nome} onInput={(e) => setNovoPacote({ ...novoPacote, nome: (e.target as HTMLInputElement).value })} />
        <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
          <div style={{ flex: 1 }}>
            <label class="label">Aulas</label>
            <input class="field" type="number" value={novoPacote.aulas_inclusas} onInput={(e) => setNovoPacote({ ...novoPacote, aulas_inclusas: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label">Preço (R$)</label>
            <input class="field" type="number" value={novoPacote.preco} onInput={(e) => setNovoPacote({ ...novoPacote, preco: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label">Validade (dias)</label>
            <input class="field" type="number" value={novoPacote.validade_dias} onInput={(e) => setNovoPacote({ ...novoPacote, validade_dias: Number((e.target as HTMLInputElement).value) })} />
          </div>
        </div>
        <button class="btn-primary" style={{ marginTop: 16 }} disabled={!novoPacote.nome.trim()} onClick={criarPacote}>
          Criar pacote
        </button>
      </div>
    </div>
  );
}

function AlunosTab() {
  const [alunos, setAlunos] = useState<Aluno[]>([]);
  const [selecionado, setSelecionado] = useState<Aluno | null>(null);
  const [ficha, setFicha] = useState<null | {
    aluno: Aluno;
    treinos: Agendamento[];
    pacotes: Array<{ pacote_nome: string; creditos_restantes: number; valido_ate: string }>;
    avaliacoes: Avaliacao[];
    frequencia: { realizados: number; faltas: number; faltas_avisadas: number; total: number; mes: string };
  }>(null);
  const [novaAvaliacao, setNovaAvaliacao] = useState({
    data: formatDateInput(hojeISO()), peso: "", altura: "", cintura: "", quadril: "", braco: "", coxa: "",
  });
  const [pacotesDisponiveis, setPacotesDisponiveis] = useState<Pacote[]>([]);
  const [erro, setErro] = useState("");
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
    setSelecionado(a);
    try {
      const f = await api<NonNullable<typeof ficha>>("GET", `/api/owner/alunos/${a.id}/ficha`);
      setFicha(f);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function salvarAvaliacao() {
    if (!selecionado) return;
    const iso = parseDateInput(novaAvaliacao.data);
    if (!iso) { setErro("Data inválida."); return; }
    try {
      await api("POST", `/api/owner/alunos/${selecionado.id}/avaliacoes`, {
        data: iso,
        peso: Number(novaAvaliacao.peso) || 0,
        altura: Number(novaAvaliacao.altura) || 0,
        cintura: Number(novaAvaliacao.cintura) || 0,
        quadril: Number(novaAvaliacao.quadril) || 0,
        braco: Number(novaAvaliacao.braco) || 0,
        coxa: Number(novaAvaliacao.coxa) || 0,
      });
      await abrirAluno(selecionado);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function venderPacote(pacoteId: number) {
    if (!selecionado) return;
    try {
      await api("POST", `/api/owner/alunos/${selecionado.id}/pacote`, {
        pacote_id: pacoteId, forma_pagamento: "pix",
      });
      await abrirAluno(selecionado);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando || (erro && alunos.length === 0)) {
    return (
      <div>
        <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Alunos</h1>
        <LoadState carregando={carregando} erro={erro} onRetry={carregar} />
      </div>
    );
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Alunos</h1>
      <p style={{ color: "#57534C", margin: "0 0 16px" }}>Aluno voltando é o que mantém a agenda cheia.</p>
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
      {alunos.length === 0 && <p style={{ color: "#57534C" }}>Nenhum aluno ainda.</p>}
      {alunos.map((a) => (
        <button
          key={a.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer" }}
          onClick={() => abrirAluno(a)}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>{a.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{a.phone}</p>
          {a.objetivo && <p style={{ margin: "4px 0 0", color: "#4A4640", fontSize: 13 }}>{a.objetivo}</p>}
        </button>
      ))}

      {selecionado && ficha && (
        <div class="card" style={{ marginTop: 16 }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{ficha.aluno.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{ficha.aluno.phone}</p>
          {ficha.aluno.objetivo && (
            <p style={{ margin: "8px 0 0", color: "#4A4640", fontSize: 14 }}>Objetivo: {ficha.aluno.objetivo}</p>
          )}
          {ficha.aluno.observacoes && (
            <p style={{ margin: "4px 0 0", color: "#4A4640", fontSize: 14 }}>Obs: {ficha.aluno.observacoes}</p>
          )}

          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Frequência do mês</h3>
          <p style={{ margin: 0, color: "#4A4640", fontSize: 14 }}>
            {ficha.frequencia.realizados} realizados · {ficha.frequencia.faltas} faltas · {ficha.frequencia.faltas_avisadas} faltas avisadas
          </p>

          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Pacotes</h3>
          {ficha.pacotes.length === 0 && <p style={{ color: "#57534C", fontSize: 14 }}>Nenhum pacote comprado.</p>}
          {ficha.pacotes.map((p, i) => (
            <p key={i} style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
              {p.pacote_nome} · {p.creditos_restantes} créditos · válido até {formatDateInput(p.valido_ate)}
            </p>
          ))}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
            {pacotesDisponiveis.map((p) => (
              <button
                key={p.id}
                class="btn-secondary"
                style={{ height: 40, width: "auto", padding: "0 12px", fontSize: 13 }}
                onClick={() => venderPacote(p.id)}
              >
                Vender {p.nome}
              </button>
            ))}
          </div>

          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Avaliação física</h3>
          {ficha.avaliacoes.length === 0 && <p style={{ color: "#57534C", fontSize: 14 }}>Nenhuma avaliação ainda.</p>}
          {ficha.avaliacoes.map((av) => (
            <div key={av.id} style={{ marginBottom: 8, paddingBottom: 8, borderBottom: "1px solid #E7E2D7" }}>
              <p style={{ margin: 0, fontWeight: 600, fontSize: 14 }}>{formatDateInput(av.data)}</p>
              <p style={{ margin: "4px 0 0", color: "#4A4640", fontSize: 13 }}>
                Peso {av.peso} kg · Altura {av.altura} cm · Cintura {av.cintura} · Quadril {av.quadril} · Braço {av.braco} · Coxa {av.coxa}
              </p>
            </div>
          ))}
          <p style={{ margin: "12px 0 8px", fontWeight: 600, fontSize: 14 }}>Nova avaliação</p>
          <label class="label">Data</label>
          <input class="field" value={novaAvaliacao.data} onInput={(e) => setNovaAvaliacao({ ...novaAvaliacao, data: (e.target as HTMLInputElement).value })} />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
            {([
              ["peso", "Peso (kg)"], ["altura", "Altura (cm)"],
              ["cintura", "Cintura"], ["quadril", "Quadril"],
              ["braco", "Braço"], ["coxa", "Coxa"],
            ] as const).map(([key, label]) => (
              <div key={key}>
                <label class="label">{label}</label>
                <input
                  class="field"
                  type="number"
                  value={novaAvaliacao[key]}
                  onInput={(e) => setNovaAvaliacao({ ...novaAvaliacao, [key]: (e.target as HTMLInputElement).value })}
                />
              </div>
            ))}
          </div>
          <button class="btn-primary" style={{ marginTop: 12 }} onClick={salvarAvaliacao}>
            Salvar avaliação
          </button>

          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Últimos treinos</h3>
          {ficha.treinos.slice(0, 8).map((t) => {
            const pill = statusPill(t.status);
            return (
              <p key={t.id} style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
                {formatDateInput(t.scheduled_date)} {t.start_time} · {t.aula_name}{" "}
                <span class="pill" style={{ background: pill.bg, color: pill.color, fontSize: 12 }}>{pill.label}</span>
              </p>
            );
          })}

          <button
            style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "12px 0 0", cursor: "pointer" }}
            onClick={() => { setSelecionado(null); setFicha(null); }}
          >
            Fechar
          </button>
        </div>
      )}
    </div>
  );
}

function CaixaTab() {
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
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Caixa fechado</h1>
      <div style={{ marginBottom: 16 }}>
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
      {erro && caixa && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
      {caixa && (
        <div>
          <div class="card" style={{ textAlign: "center", marginBottom: 12 }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 32, fontWeight: 700 }}>{formatBRL(caixa.total)}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>
              {caixa.treinos} treinos · {caixa.pacotes} pacotes vendidos
            </p>
          </div>
          <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>Por forma de pagamento</h2>
          {Object.entries(caixa.por_forma).map(([forma, valor]) => (
            <div key={forma} class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
              <span style={{ textTransform: "capitalize" }}>{forma}</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(valor)}</span>
            </div>
          ))}
          {caixa.sinais > 0 && (
            <div class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
              <span>Sinais confirmados</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(caixa.sinais)}</span>
            </div>
          )}
          {caixa.comissao_por_professor.length > 0 && (
            <>
              <h2 style={{ fontSize: 19, margin: "20px 0 12px" }}>Comissão</h2>
              {caixa.comissao_por_professor.map((c) => (
                <div key={c.professor_id} class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
                  <span>{c.professor_name} · {c.atendimentos} {c.atendimentos === 1 ? "treino" : "treinos"}</span>
                  <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(c.comissao)}</span>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
