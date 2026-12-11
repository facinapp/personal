/** Casca do painel: sessão, navegação principal + Mais, e roteamento de telas. */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken } from "./api";
import { LoginView } from "./components/login-view";
import { LoadState } from "./components/load-state";
import { BottomNav } from "./components/bottom-nav";
import { MoreSheet } from "./components/more-sheet";
import type { Tela } from "./components/nav-types";
import { HojeView } from "./components/hoje-view";
import { AgendaView } from "./components/agenda-view";
import { AlunosView } from "./components/alunos-view";
import { TreinosView } from "./components/treinos-view";
import { PacotesView } from "./components/pacotes-view";
import { AvaliacoesView } from "./components/avaliacoes-view";
import { CaixaView } from "./components/caixa-view";
import { LembretesView } from "./components/lembretes-view";
import { MessagesView } from "./components/messages-view";
import { SettingsView } from "./components/settings-view";
import { RelatoriosView } from "./components/relatorios-view";
import { PlanoView } from "./components/plano-view";
import { PlanoAvisoTopo } from "./components/plano-aviso-topo";

export function App() {
  const [logado, setLogado] = useState(false);
  const [checando, setChecando] = useState(true);
  const [erroSessao, setErroSessao] = useState("");
  const [tela, setTela] = useState<Tela>("hoje");
  const [maisAberto, setMaisAberto] = useState(false);
  const [nomeNegocio, setNomeNegocio] = useState("");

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

  useEffect(() => {
    const abrir = (e: Event) => {
      setTela((e as CustomEvent<Tela>).detail);
      setMaisAberto(false);
    };
    window.addEventListener("facin:tela", abrir);
    return () => window.removeEventListener("facin:tela", abrir);
  }, []);

  useEffect(() => {
    if (!logado) return;
    let alive = true;
    (async () => {
      try {
        const s = await api<{ nome: string }>("GET", "/api/settings");
        if (alive && s.nome) setNomeNegocio(s.nome);
      } catch {
        /* nome opcional na casca */
      }
    })();
    return () => { alive = false; };
  }, [logado]);

  if (checando || erroSessao) {
    return (
      <div class="app-shell">
        <LoadState carregando={checando} erro={erroSessao} onRetry={checarSessao} />
      </div>
    );
  }
  if (!logado) {
    return <LoginView onLogin={() => setLogado(true)} />;
  }

  function irPara(t: Tela) {
    setTela(t);
    setMaisAberto(false);
  }

  return (
    <div class="app-shell">
      <header class="app-topbar">
        <div>
          <p class="brand-mark brand-mark--sm">facin</p>
          {nomeNegocio && <p class="app-topbar__shop">{nomeNegocio}</p>}
        </div>
        <button
          type="button"
          class="btn-secondary btn-compact"
          onClick={() => setMaisAberto(true)}
          aria-label="Abrir menu Mais"
        >
          Mais
        </button>
      </header>

      {tela !== "plano" && <PlanoAvisoTopo key={tela} />}

      <main class="app-main" key={tela}>
        {tela === "hoje" && <HojeView />}
        {tela === "agenda" && <AgendaView />}
        {tela === "alunos" && <AlunosView />}
        {tela === "treinos" && <TreinosView />}
        {tela === "pacotes" && <PacotesView />}
        {tela === "avaliacoes" && <AvaliacoesView />}
        {tela === "caixa" && <CaixaView />}
        {tela === "lembretes" && <LembretesView />}
        {tela === "mensagens" && <MessagesView />}
        {tela === "relatorios" && <RelatoriosView />}
        {tela === "plano" && <PlanoView />}
        {tela === "ajustes" && <SettingsView />}
      </main>

      <BottomNav
        tela={tela}
        maisAberto={maisAberto}
        onSelect={irPara}
        onMais={() => setMaisAberto(true)}
      />

      <MoreSheet
        open={maisAberto}
        atual={tela}
        onSelect={irPara}
        onClose={() => setMaisAberto(false)}
        onSair={() => { setToken(null); setLogado(false); setMaisAberto(false); }}
      />
    </div>
  );
}
