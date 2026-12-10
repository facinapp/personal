/** Mensagens do dono: avisos manuais para os alunos, com link wa.me. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { LoadState } from "./load-state";
import { EmptyState, FeedbackErro, FeedbackOk, ScreenHeader } from "./ui";

interface Mensagem {
  id: number;
  titulo: string;
  mensagem: string;
  enviar_apos: string;
  status: string;
  envios: number;
  enviados: number;
}

interface Envio {
  id: number;
  aluno_id: number;
  aluno_name: string;
  aluno_phone: string;
  status: string;
  mensagem: string;
  whatsapp_link: string;
}

export function MessagesView() {
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [modo, setModo] = useState<"lista" | "criar" | "detalhe">("lista");
  const [aberta, setAberta] = useState<null | { id: number; titulo: string; envios: Envio[] }>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [carregandoLista, setCarregandoLista] = useState(true);

  async function carregar() {
    setErro("");
    setCarregandoLista(true);
    try {
      const d = await api<{ mensagens: Mensagem[] }>("GET", "/api/mensagens");
      setMensagens(d.mensagens);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar as mensagens.");
    } finally {
      setCarregandoLista(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function criar() {
    setErro(""); setOk("");
    setCarregando(true);
    try {
      await api("POST", "/api/mensagens", { titulo, mensagem: texto });
      setTitulo("");
      setTexto("");
      setOk("Mensagem criada.");
      setModo("lista");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  async function abrir(id: number, tituloMsg: string) {
    setErro("");
    try {
      const d = await api<{ envios: Envio[] }>("GET", `/api/mensagens/${id}`);
      setAberta({ id, titulo: tituloMsg, envios: d.envios });
      setModo("detalhe");
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function marcarEnviado(mensagemId: number, envioId: number) {
    setErro(""); setOk("");
    try {
      await api("POST", `/api/mensagens/${mensagemId}/envios/${envioId}/enviado`);
      setOk("Marcado como enviado.");
      if (aberta) await abrir(mensagemId, aberta.titulo);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregandoLista || (erro && mensagens.length === 0 && modo === "lista")) {
    return (
      <div>
        <ScreenHeader title="Mensagens" subtitle="Avisos manuais com o WhatsApp no seu celular." />
        <LoadState carregando={carregandoLista} erro={erro} onRetry={carregar} />
      </div>
    );
  }

  if (modo === "criar") {
    return (
      <div>
        <ScreenHeader title="Nova mensagem" subtitle='Use {nome} para o primeiro nome do aluno.' />
        <FeedbackErro>{erro}</FeedbackErro>
        <p class="card-meta" style={{ marginBottom: 12 }}>
          Nada é enviado sozinho: você toca em “Enviar no WhatsApp” e o app abre com o texto pronto.
        </p>
        <label class="label" htmlFor="msg-titulo">Título</label>
        <input id="msg-titulo" class="field" placeholder="Ex.: Aula extra de sábado" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
        <div class="field-block">
          <label class="label" htmlFor="msg-texto">Mensagem</label>
          <textarea
            id="msg-texto"
            class="field field-textarea"
            placeholder="Oi, {nome}! ..."
            value={texto}
            onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)}
          />
        </div>
        <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={carregando || !titulo || !texto} onClick={criar}>
          {carregando ? "Criando..." : "Criar mensagem"}
        </button>
        <button type="button" class="link-btn link-btn--block" onClick={() => setModo("lista")}>
          Cancelar
        </button>
      </div>
    );
  }

  if (modo === "detalhe" && aberta) {
    return (
      <div>
        <ScreenHeader title={aberta.titulo} subtitle="Envios por aluno" />
        <FeedbackErro>{erro}</FeedbackErro>
        <FeedbackOk>{ok}</FeedbackOk>
        {aberta.envios.length === 0 ? (
          <EmptyState title="Nenhum envio" body="Esta mensagem ainda não gerou fila de alunos." />
        ) : aberta.envios.map((env) => (
          <div key={env.id} class="card stack-card">
            <p class="card-title">{env.aluno_name}</p>
            <p class="card-meta">{env.mensagem}</p>
            {env.status === "enviado" ? (
              <span class="pill" style={{ background: "#E3F1EA", color: "#0D4F2F" }}>Enviado</span>
            ) : (
              <div class="action-row">
                <a href={env.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary btn-touch" style={{ textDecoration: "none" }}>
                  Enviar no WhatsApp
                </a>
                <button type="button" class="btn-secondary btn-touch" onClick={() => marcarEnviado(aberta.id, env.id)}>
                  Marcar enviado
                </button>
              </div>
            )}
          </div>
        ))}
        <button type="button" class="link-btn link-btn--block" onClick={() => { setAberta(null); setModo("lista"); }}>
          Voltar à lista
        </button>
      </div>
    );
  }

  return (
    <div>
      <ScreenHeader
        title="Mensagens"
        subtitle="Avisos manuais com o WhatsApp no seu celular."
        action={
          <button type="button" class="btn-secondary btn-compact" onClick={() => setModo("criar")}>
            Nova
          </button>
        }
      />
      <FeedbackErro>{erro}</FeedbackErro>
      <FeedbackOk>{ok}</FeedbackOk>
      {mensagens.length === 0 ? (
        <EmptyState
          title="Nenhuma mensagem ainda"
          body="Crie um aviso, abra a lista de envios e mande pelo WhatsApp um a um."
          action={<button type="button" class="btn-primary" onClick={() => setModo("criar")}>Criar mensagem</button>}
        />
      ) : mensagens.map((m) => (
        <button key={m.id} type="button" class="card stack-card card-button" onClick={() => abrir(m.id, m.titulo)}>
          <p class="card-title">{m.titulo}</p>
          <p class="card-meta">{m.enviados ?? 0} de {m.envios ?? 0} enviados</p>
        </button>
      ))}
    </div>
  );
}
