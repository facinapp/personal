/** Tela Pacotes: lista, criação, edição e ativar/desativar. */
import { useEffect, useState } from "preact/hooks";
import { api, type Pacote } from "../api";
import { formatBRL } from "../lib/format";
import { LoadState } from "./load-state";
import { EmptyState, FeedbackErro, FeedbackOk, ScreenHeader } from "./ui";

export function PacotesView() {
  const [pacotes, setPacotes] = useState<Pacote[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [edit, setEdit] = useState<Pacote | null>(null);
  const [criando, setCriando] = useState(false);
  const [novo, setNovo] = useState({ nome: "", aulas_inclusas: 8, preco: 520, validade_dias: 30 });

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const pc = await api<{ pacotes: Pacote[] }>("GET", "/api/owner/pacotes");
      setPacotes(pc.pacotes);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar os pacotes.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function criar() {
    setErro(""); setOk("");
    try {
      await api("POST", "/api/owner/pacotes", { ...novo, ativo: 1 });
      setNovo({ nome: "", aulas_inclusas: 8, preco: 520, validade_dias: 30 });
      setCriando(false);
      setOk("Pacote criado.");
      await carregar();
    } catch (e) { setErro((e as Error).message); }
  }

  async function salvar() {
    if (!edit) return;
    setErro(""); setOk("");
    try {
      await api("PUT", `/api/owner/pacotes/${edit.id}`, edit);
      setEdit(null);
      setOk("Pacote atualizado.");
      await carregar();
    } catch (e) { setErro((e as Error).message); }
  }

  async function alternar(p: Pacote) {
    setErro(""); setOk("");
    try {
      await api("PUT", `/api/owner/pacotes/${p.id}`, { ...p, ativo: p.ativo ? 0 : 1 });
      setOk(p.ativo ? "Pacote desativado." : "Pacote reativado.");
      await carregar();
    } catch (e) { setErro((e as Error).message); }
  }

  if (carregando || (erro && pacotes.length === 0)) {
    return (
      <div>
        <ScreenHeader title="Pacotes" subtitle="Pacotes de aulas com preço e validade." />
        <LoadState carregando={carregando} erro={erro} onRetry={carregar} />
      </div>
    );
  }

  return (
    <div>
      <ScreenHeader
        title="Pacotes"
        subtitle="Pacotes de aulas com preço e validade."
        action={
          <button type="button" class="btn-secondary btn-compact" onClick={() => { setCriando(true); setEdit(null); }}>
            Novo
          </button>
        }
      />
      <FeedbackErro>{erro}</FeedbackErro>
      <FeedbackOk>{ok}</FeedbackOk>

      {criando && (
        <div class="card stack-card">
          <p class="card-title">Novo pacote</p>
          <label class="label">Nome</label>
          <input class="field" placeholder="Ex.: Mensal 8 aulas" value={novo.nome} onInput={(e) => setNovo({ ...novo, nome: (e.target as HTMLInputElement).value })} />
          <div class="grid-3">
            <div>
              <label class="label">Aulas</label>
              <input class="field" type="number" value={novo.aulas_inclusas} onInput={(e) => setNovo({ ...novo, aulas_inclusas: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div>
              <label class="label">Preço</label>
              <input class="field" type="number" value={novo.preco} onInput={(e) => setNovo({ ...novo, preco: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div>
              <label class="label">Dias</label>
              <input class="field" type="number" value={novo.validade_dias} onInput={(e) => setNovo({ ...novo, validade_dias: Number((e.target as HTMLInputElement).value) })} />
            </div>
          </div>
          <div class="action-row">
            <button type="button" class="btn-primary btn-touch" disabled={!novo.nome.trim()} onClick={criar}>Criar</button>
            <button type="button" class="btn-secondary btn-touch" onClick={() => setCriando(false)}>Cancelar</button>
          </div>
        </div>
      )}

      {pacotes.length === 0 && !criando ? (
        <EmptyState
          title="Nenhum pacote"
          body="Crie pacotes para vender créditos de aula e aparecer na página pública."
          action={<button type="button" class="btn-primary" onClick={() => setCriando(true)}>Criar pacote</button>}
        />
      ) : pacotes.map((p) => (
        <div key={p.id} class="card stack-card" style={{ opacity: p.ativo ? 1 : 0.55 }}>
          {edit?.id === p.id ? (
            <>
              <label class="label">Nome</label>
              <input class="field" value={edit.nome} onInput={(e) => setEdit({ ...edit, nome: (e.target as HTMLInputElement).value })} />
              <div class="grid-3">
                <div>
                  <label class="label">Aulas</label>
                  <input class="field" type="number" value={edit.aulas_inclusas} onInput={(e) => setEdit({ ...edit, aulas_inclusas: Number((e.target as HTMLInputElement).value) })} />
                </div>
                <div>
                  <label class="label">Preço</label>
                  <input class="field" type="number" value={edit.preco} onInput={(e) => setEdit({ ...edit, preco: Number((e.target as HTMLInputElement).value) })} />
                </div>
                <div>
                  <label class="label">Dias</label>
                  <input class="field" type="number" value={edit.validade_dias} onInput={(e) => setEdit({ ...edit, validade_dias: Number((e.target as HTMLInputElement).value) })} />
                </div>
              </div>
              <div class="action-row">
                <button type="button" class="btn-primary btn-touch" onClick={salvar}>Salvar</button>
                <button type="button" class="btn-secondary btn-touch" onClick={() => setEdit(null)}>Cancelar</button>
              </div>
            </>
          ) : (
            <>
              <div class="row-between">
                <p class="card-title">{p.nome}{!p.ativo ? " (inativo)" : ""}</p>
                <p class="font-mono card-title">{formatBRL(p.preco)}</p>
              </div>
              <p class="card-meta">
                {p.aulas_inclusas} {p.aulas_inclusas === 1 ? "aula" : "aulas"} · válido por {p.validade_dias} dias
              </p>
              <div class="action-row">
                <button type="button" class="btn-secondary btn-touch" onClick={() => setEdit(p)}>Editar</button>
                <button type="button" class="btn-secondary btn-touch" onClick={() => alternar(p)}>
                  {p.ativo ? "Desativar" : "Reativar"}
                </button>
              </div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
