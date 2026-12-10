/** Tela Treinos: tipos de treino (CRUD) e personais (CRUD). */
import { useEffect, useState } from "preact/hooks";
import { api, type Aula, type Professor } from "../api";
import { formatBRL } from "../lib/format";
import { LoadState } from "./load-state";
import { EmptyState, FeedbackErro, FeedbackOk, ScreenHeader } from "./ui";

export function TreinosView() {
  const [aulas, setAulas] = useState<Aula[]>([]);
  const [professores, setProfessores] = useState<Professor[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [editAula, setEditAula] = useState<Aula | null>(null);
  const [editProf, setEditProf] = useState<Professor | null>(null);
  const [criandoAula, setCriandoAula] = useState(false);
  const [criandoProf, setCriandoProf] = useState(false);
  const [novaAula, setNovaAula] = useState({ name: "", description: "", duration: 60, price: 80 });
  const [novoProf, setNovoProf] = useState({ name: "", title: "Personal trainer", comissao_percent: 0 });

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const a = await api<{ aulas: Aula[] }>("GET", "/api/owner/aulas");
      setAulas(a.aulas);
      const p = await api<{ professores: Professor[] }>("GET", "/api/owner/professores");
      setProfessores(p.professores);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar os treinos.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function criarAula() {
    setErro(""); setOk("");
    try {
      await api("POST", "/api/owner/aulas", { ...novaAula, color: "#12663D", category: "treino" });
      setNovaAula({ name: "", description: "", duration: 60, price: 80 });
      setCriandoAula(false);
      setOk("Treino criado.");
      await carregar();
    } catch (e) { setErro((e as Error).message); }
  }

  async function salvarAula() {
    if (!editAula) return;
    setErro(""); setOk("");
    try {
      await api("PUT", `/api/owner/aulas/${editAula.id}`, editAula);
      setEditAula(null);
      setOk("Treino atualizado.");
      await carregar();
    } catch (e) { setErro((e as Error).message); }
  }

  async function removerAula(id: number) {
    setErro(""); setOk("");
    try {
      await api("DELETE", `/api/owner/aulas/${id}`);
      setOk("Treino removido.");
      await carregar();
    } catch (e) { setErro((e as Error).message); }
  }

  async function criarProf() {
    setErro(""); setOk("");
    try {
      await api("POST", "/api/owner/professores", { ...novoProf, email: "", color: "#12663D" });
      setNovoProf({ name: "", title: "Personal trainer", comissao_percent: 0 });
      setCriandoProf(false);
      setOk("Personal cadastrado.");
      await carregar();
    } catch (e) { setErro((e as Error).message); }
  }

  async function salvarProf() {
    if (!editProf) return;
    setErro(""); setOk("");
    try {
      await api("PUT", `/api/owner/professores/${editProf.id}`, editProf);
      setEditProf(null);
      setOk("Personal atualizado.");
      await carregar();
    } catch (e) { setErro((e as Error).message); }
  }

  async function removerProf(id: number) {
    setErro(""); setOk("");
    try {
      await api("DELETE", `/api/owner/professores/${id}`);
      setOk("Personal removido.");
      await carregar();
    } catch (e) { setErro((e as Error).message); }
  }

  if (carregando || (erro && aulas.length === 0 && professores.length === 0)) {
    return (
      <div>
        <ScreenHeader title="Treinos" subtitle="Tipos de treino e personais que atendem." />
        <LoadState carregando={carregando} erro={erro} onRetry={carregar} />
      </div>
    );
  }

  return (
    <div>
      <ScreenHeader title="Treinos" subtitle="Tipos de treino e personais que atendem." />
      <FeedbackErro>{erro}</FeedbackErro>
      <FeedbackOk>{ok}</FeedbackOk>

      <div class="row-between" style={{ marginTop: 8 }}>
        <h2 class="section-title" style={{ margin: 0 }}>Tipos de treino</h2>
        <button type="button" class="btn-secondary btn-compact" onClick={() => { setCriandoAula(true); setEditAula(null); }}>
          Novo
        </button>
      </div>

      {criandoAula && (
        <div class="card stack-card">
          <p class="card-title">Novo tipo de treino</p>
          <label class="label">Nome</label>
          <input class="field" placeholder="Ex.: Treino funcional" value={novaAula.name} onInput={(e) => setNovaAula({ ...novaAula, name: (e.target as HTMLInputElement).value })} />
          <div class="field-block">
            <label class="label">Descrição</label>
            <input class="field" value={novaAula.description} onInput={(e) => setNovaAula({ ...novaAula, description: (e.target as HTMLInputElement).value })} />
          </div>
          <div class="grid-2">
            <div>
              <label class="label">Duração (min)</label>
              <input class="field" type="number" value={novaAula.duration} onInput={(e) => setNovaAula({ ...novaAula, duration: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div>
              <label class="label">Preço (R$)</label>
              <input class="field" type="number" value={novaAula.price} onInput={(e) => setNovaAula({ ...novaAula, price: Number((e.target as HTMLInputElement).value) })} />
            </div>
          </div>
          <div class="action-row">
            <button type="button" class="btn-primary btn-touch" disabled={!novaAula.name.trim()} onClick={criarAula}>Criar</button>
            <button type="button" class="btn-secondary btn-touch" onClick={() => setCriandoAula(false)}>Cancelar</button>
          </div>
        </div>
      )}

      {aulas.length === 0 && !criandoAula ? (
        <EmptyState
          title="Nenhum treino cadastrado"
          body="Crie os tipos de treino que aparecem no link público de agendamento."
          action={<button type="button" class="btn-primary" onClick={() => setCriandoAula(true)}>Criar treino</button>}
        />
      ) : aulas.map((a) => (
        <div key={a.id} class="card stack-card">
          {editAula?.id === a.id ? (
            <>
              <label class="label">Nome</label>
              <input class="field" value={editAula.name} onInput={(e) => setEditAula({ ...editAula, name: (e.target as HTMLInputElement).value })} />
              <div class="field-block">
                <label class="label">Descrição</label>
                <input class="field" value={editAula.description} onInput={(e) => setEditAula({ ...editAula, description: (e.target as HTMLInputElement).value })} />
              </div>
              <div class="grid-2">
                <div>
                  <label class="label">Duração (min)</label>
                  <input class="field" type="number" value={editAula.duration} onInput={(e) => setEditAula({ ...editAula, duration: Number((e.target as HTMLInputElement).value) })} />
                </div>
                <div>
                  <label class="label">Preço (R$)</label>
                  <input class="field" type="number" value={editAula.price} onInput={(e) => setEditAula({ ...editAula, price: Number((e.target as HTMLInputElement).value) })} />
                </div>
              </div>
              <div class="action-row">
                <button type="button" class="btn-primary btn-touch" onClick={salvarAula}>Salvar</button>
                <button type="button" class="btn-secondary btn-touch" onClick={() => setEditAula(null)}>Cancelar</button>
              </div>
            </>
          ) : (
            <>
              <div class="row-between">
                <p class="card-title">{a.name}</p>
                <p class="font-mono card-title">{formatBRL(a.price)}</p>
              </div>
              <p class="card-meta">{a.duration} min · individual</p>
              {a.description && <p class="card-meta-soft">{a.description}</p>}
              <div class="action-row">
                <button type="button" class="btn-secondary btn-touch" onClick={() => setEditAula(a)}>Editar</button>
                <button type="button" class="btn-secondary btn-touch" onClick={() => removerAula(a.id)}>Remover</button>
              </div>
            </>
          )}
        </div>
      ))}

      <div class="row-between" style={{ marginTop: 28 }}>
        <h2 class="section-title" style={{ margin: 0 }}>Personal</h2>
        <button type="button" class="btn-secondary btn-compact" onClick={() => { setCriandoProf(true); setEditProf(null); }}>
          Novo
        </button>
      </div>

      {criandoProf && (
        <div class="card stack-card">
          <p class="card-title">Novo personal</p>
          <label class="label">Nome</label>
          <input class="field" value={novoProf.name} onInput={(e) => setNovoProf({ ...novoProf, name: (e.target as HTMLInputElement).value })} />
          <div class="field-block">
            <label class="label">Título</label>
            <input class="field" value={novoProf.title} onInput={(e) => setNovoProf({ ...novoProf, title: (e.target as HTMLInputElement).value })} />
          </div>
          <div class="field-block">
            <label class="label">Comissão (%)</label>
            <input class="field" type="number" value={novoProf.comissao_percent} onInput={(e) => setNovoProf({ ...novoProf, comissao_percent: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div class="action-row">
            <button type="button" class="btn-primary btn-touch" disabled={!novoProf.name.trim()} onClick={criarProf}>Cadastrar</button>
            <button type="button" class="btn-secondary btn-touch" onClick={() => setCriandoProf(false)}>Cancelar</button>
          </div>
        </div>
      )}

      {professores.length === 0 && !criandoProf ? (
        <EmptyState
          title="Nenhum personal"
          body="Cadastre quem atende. Sem personal, o aluno não consegue agendar."
          action={<button type="button" class="btn-primary" onClick={() => setCriandoProf(true)}>Cadastrar personal</button>}
        />
      ) : professores.map((p) => (
        <div key={p.id} class="card stack-card">
          {editProf?.id === p.id ? (
            <>
              <label class="label">Nome</label>
              <input class="field" value={editProf.name} onInput={(e) => setEditProf({ ...editProf, name: (e.target as HTMLInputElement).value })} />
              <div class="field-block">
                <label class="label">Título</label>
                <input class="field" value={editProf.title} onInput={(e) => setEditProf({ ...editProf, title: (e.target as HTMLInputElement).value })} />
              </div>
              <div class="field-block">
                <label class="label">Comissão (%)</label>
                <input class="field" type="number" value={editProf.comissao_percent ?? 0} onInput={(e) => setEditProf({ ...editProf, comissao_percent: Number((e.target as HTMLInputElement).value) })} />
              </div>
              <div class="action-row">
                <button type="button" class="btn-primary btn-touch" onClick={salvarProf}>Salvar</button>
                <button type="button" class="btn-secondary btn-touch" onClick={() => setEditProf(null)}>Cancelar</button>
              </div>
            </>
          ) : (
            <>
              <p class="card-title">{p.name}</p>
              <p class="card-meta">
                {p.title}{p.comissao_percent ? ` · comissão ${p.comissao_percent}%` : ""}
              </p>
              <div class="action-row">
                <button type="button" class="btn-secondary btn-touch" onClick={() => setEditProf(p)}>Editar</button>
                <button type="button" class="btn-secondary btn-touch" onClick={() => removerProf(p.id)}>Remover</button>
              </div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
