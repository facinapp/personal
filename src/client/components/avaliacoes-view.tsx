/** Tela Avaliações físicas: escolher aluno, listar, criar e ver detalhe. */
import { useEffect, useState } from "preact/hooks";
import { api, type Aluno, type Avaliacao } from "../api";
import { hojeISO } from "../lib/format";
import { DateInput, formatDateInput, parseDateInput } from "./date-input";
import { LoadState } from "./load-state";
import { EmptyState, FeedbackErro, FeedbackOk, ScreenHeader } from "./ui";
import { RecursoPro } from "./recurso-pro";
import { usePlano } from "./use-plano";

const CAMPOS = [
  ["peso", "Peso (kg)"], ["altura", "Altura (cm)"],
  ["cintura", "Cintura"], ["quadril", "Quadril"],
  ["braco", "Braço"], ["coxa", "Coxa"],
] as const;

const MEDIDAS_EVOLUCAO = [
  ["peso", "Peso", "kg"], ["cintura", "Cintura", "cm"], ["quadril", "Quadril", "cm"],
  ["braco", "Braço", "cm"], ["coxa", "Coxa", "cm"],
] as const;

function Evolucao(props: { lista: Avaliacao[] }) {
  const ordenada = [...props.lista].sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id);
  const primeira = ordenada[0];
  const ultima = ordenada[ordenada.length - 1];
  const linhas = MEDIDAS_EVOLUCAO.filter(([k]) => Number(primeira[k]) > 0 && Number(ultima[k]) > 0);
  return (
    <div class="card stack-card">
      <p class="card-title">Evolução</p>
      <p class="card-meta">De {formatDateInput(primeira.data)} a {formatDateInput(ultima.data)}</p>
      {linhas.length === 0 ? (
        <p class="card-meta">Registre as mesmas medidas em duas datas para ver a diferença.</p>
      ) : linhas.map(([k, nome, unidade]) => {
        const diff = Math.round((Number(ultima[k]) - Number(primeira[k])) * 10) / 10;
        return (
          <div key={k} class="row-between">
            <span class="card-meta">{nome}</span>
            <span class="font-mono" style={{ fontWeight: 700 }}>
              {diff > 0 ? "+" : ""}{diff.toLocaleString("pt-BR")} {unidade}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function AvaliacoesView() {
  const { plano } = usePlano();
  const completa = Boolean(plano?.recursos.avaliacao_completa);
  const [alunos, setAlunos] = useState<Aluno[]>([]);
  const [alunoId, setAlunoId] = useState<number | null>(null);
  const [lista, setLista] = useState<Avaliacao[]>([]);
  const [detalhe, setDetalhe] = useState<Avaliacao | null>(null);
  const [criando, setCriando] = useState(false);
  const [form, setForm] = useState({
    data: formatDateInput(hojeISO()),
    peso: "", altura: "", cintura: "", quadril: "", braco: "", coxa: "",
  });
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [carregandoLista, setCarregandoLista] = useState(false);

  async function carregarAlunos() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ alunos: Aluno[] }>("GET", "/api/owner/alunos");
      setAlunos(d.alunos);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar os alunos.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregarAlunos(); }, []);

  async function carregarAvaliacoes(id: number) {
    setErro("");
    setCarregandoLista(true);
    try {
      const d = await api<{ avaliacoes: Avaliacao[] }>("GET", `/api/owner/alunos/${id}/avaliacoes`);
      setLista(d.avaliacoes);
    } catch (e) {
      setLista([]);
      setErro((e as Error).message);
    } finally {
      setCarregandoLista(false);
    }
  }

  function escolherAluno(id: number) {
    setAlunoId(id);
    setDetalhe(null);
    setCriando(false);
    void carregarAvaliacoes(id);
  }

  async function salvar() {
    if (!alunoId) return;
    const iso = parseDateInput(form.data);
    if (!iso) { setErro("Data inválida. Use DD/MM/AAAA."); return; }
    setErro(""); setOk("");
    try {
      await api("POST", `/api/owner/alunos/${alunoId}/avaliacoes`, {
        data: iso,
        peso: Number(form.peso) || 0,
        altura: Number(form.altura) || 0,
        ...(completa ? {
          cintura: Number(form.cintura) || 0,
          quadril: Number(form.quadril) || 0,
          braco: Number(form.braco) || 0,
          coxa: Number(form.coxa) || 0,
        } : {}),
      });
      setOk("Avaliação salva.");
      setCriando(false);
      setForm({
        data: formatDateInput(hojeISO()),
        peso: "", altura: "", cintura: "", quadril: "", braco: "", coxa: "",
      });
      await carregarAvaliacoes(alunoId);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  const alunoNome = alunos.find((a) => a.id === alunoId)?.name;

  if (carregando || (erro && alunos.length === 0)) {
    return (
      <div>
        <ScreenHeader title="Avaliações físicas" subtitle="Medidas e evolução por aluno." />
        <LoadState carregando={carregando} erro={erro} onRetry={carregarAlunos} />
      </div>
    );
  }

  if (!alunoId) {
    return (
      <div>
        <ScreenHeader title="Avaliações físicas" subtitle="Escolha o aluno para ver e registrar medidas." />
        <FeedbackErro>{erro}</FeedbackErro>
        {alunos.length === 0 ? (
          <EmptyState
            title="Cadastre um aluno primeiro"
            body="As avaliações ficam na ficha de cada aluno. Crie a ficha em Alunos."
          />
        ) : alunos.map((a) => (
          <button key={a.id} type="button" class="card stack-card card-button" onClick={() => escolherAluno(a.id)}>
            <p class="card-title">{a.name}</p>
            <p class="card-meta">{a.phone}</p>
          </button>
        ))}
      </div>
    );
  }

  if (detalhe) {
    return (
      <div>
        <ScreenHeader title={`Avaliação · ${alunoNome}`} subtitle={formatDateInput(detalhe.data)} />
        <div class="card stack-card">
          <p class="card-meta">Peso {detalhe.peso} kg</p>
          <p class="card-meta">Altura {detalhe.altura} cm</p>
          {detalhe.cintura > 0 && <p class="card-meta">Cintura {detalhe.cintura} cm</p>}
          {detalhe.quadril > 0 && <p class="card-meta">Quadril {detalhe.quadril} cm</p>}
          {detalhe.braco > 0 && <p class="card-meta">Braço {detalhe.braco} cm</p>}
          {detalhe.coxa > 0 && <p class="card-meta">Coxa {detalhe.coxa} cm</p>}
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
        <ScreenHeader title="Nova avaliação" subtitle={alunoNome ?? ""} />
        <FeedbackErro>{erro}</FeedbackErro>
        <label class="label">Data</label>
        <DateInput value={form.data} onChange={(v) => setForm({ ...form, data: v })} />
        <div class="grid-2" style={{ marginTop: 12 }}>
          {CAMPOS.filter(([key]) => completa || key === "peso" || key === "altura").map(([key, label]) => (
            <div key={key}>
              <label class="label">{label}</label>
              <input
                class="field"
                type="number"
                value={form[key]}
                onInput={(e) => setForm({ ...form, [key]: (e.target as HTMLInputElement).value })}
              />
            </div>
          ))}
        </div>
        {!completa && (
          <div style={{ marginTop: 12 }}>
            <RecursoPro
              titulo="Avaliação completa"
              texto="Cintura, quadril, braço e coxa entram na avaliação completa. No plano grátis você registra peso e altura."
            />
          </div>
        )}
        <button type="button" class="btn-primary" style={{ marginTop: 16 }} onClick={salvar}>
          Salvar avaliação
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
        title="Avaliações físicas"
        subtitle={alunoNome}
        action={
          <button type="button" class="btn-secondary btn-compact" onClick={() => setCriando(true)}>
            Nova
          </button>
        }
      />
      <FeedbackErro>{erro}</FeedbackErro>
      <FeedbackOk>{ok}</FeedbackOk>
      <button type="button" class="link-btn" style={{ marginBottom: 12 }} onClick={() => setAlunoId(null)}>
        Trocar aluno
      </button>
      {carregandoLista ? (
        <LoadState carregando />
      ) : lista.length === 0 ? (
        <EmptyState
          title="Nenhuma avaliação"
          body={completa ? "Registre peso, altura e circunferências para acompanhar a evolução." : "Registre peso e altura do aluno na primeira avaliação."}
          action={<button type="button" class="btn-primary" onClick={() => setCriando(true)}>Registrar avaliação</button>}
        />
      ) : (
        <>
          {lista.length >= 2 && (completa ? <Evolucao lista={lista} /> : (
            <RecursoPro
              titulo="Evolução entre avaliações"
              texto="Compare a primeira e a última avaliação do aluno, medida por medida. Todas as avaliações seguem visíveis abaixo."
            />
          ))}
          {lista.map((av) => (
            <button key={av.id} type="button" class="card stack-card card-button" onClick={() => setDetalhe(av)}>
              <p class="card-title">{formatDateInput(av.data)}</p>
              <p class="card-meta">Peso {av.peso} kg · Altura {av.altura} cm</p>
            </button>
          ))}
        </>
      )}
    </div>
  );
}
