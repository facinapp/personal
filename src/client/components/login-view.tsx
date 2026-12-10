/** Login do dono — marca facin + nome do negócio, conta e PIN, recuperação visível. */
import { useEffect, useState } from "preact/hooks";
import { api, getTenant, setToken } from "../api";

export function LoginView(props: { onLogin: (tenant: string) => void }) {
  const [modo, setModo] = useState<"pin" | "conta">("conta");
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nomeEstudio, setNomeEstudio] = useState("");
  const [nomeNegocio, setNomeNegocio] = useState("");
  const [cadastro, setCadastro] = useState(false);
  const [recuperar, setRecuperar] = useState(false);
  const [erroPin, setErroPin] = useState("");
  const [erroConta, setErroConta] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [criarPin, setCriarPin] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const loja = await api<{ nome: string }>("GET", "/api/public/loja");
        if (alive && loja.nome) setNomeNegocio(loja.nome);
      } catch {
        const t = getTenant();
        if (alive && t) setNomeNegocio(t);
      }
    })();
    return () => { alive = false; };
  }, []);

  async function entrarPin() {
    setErroPin("");
    setCarregando(true);
    try {
      if (criarPin) {
        await api("POST", "/api/owner/setup", { pin });
      }
      const d = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      setToken(d.token, d.tenant);
      props.onLogin(d.tenant);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes("Nenhum PIN criado")) {
        setCriarPin(true);
        setErroPin("Crie o PIN de acesso do painel (4 a 8 dígitos). Só a primeira vez.");
      } else {
        setErroPin(msg);
      }
    } finally {
      setCarregando(false);
    }
  }

  async function entrarConta() {
    setErroConta("");
    setCarregando(true);
    try {
      const path = cadastro ? "/api/auth/cadastro" : "/api/auth/login";
      const body = cadastro
        ? { email, senha, nome_estudio: nomeEstudio }
        : { email, senha };
      const d = await api<{ token: string; tenant: string }>("POST", path, body);
      setToken(d.token, d.tenant);
      props.onLogin(d.tenant);
    } catch (e) {
      setErroConta((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div class="login-shell">
      <div class="login-hero" aria-hidden="true">
        <div class="login-hero__glow" />
        <div class="login-hero__grain" />
      </div>

      <div class="login-card">
        <p class="brand-mark">facin</p>
        {nomeNegocio ? (
          <h1 class="login-title">{nomeNegocio}</h1>
        ) : (
          <h1 class="login-title">Painel do dono</h1>
        )}
        <p class="login-sub">
          {nomeNegocio
            ? "Entre com a conta ou com o PIN deste personal."
            : "Entre com a sua conta ou com o PIN."}
        </p>

        <div class="segment" role="tablist" aria-label="Forma de entrada">
          <button
            type="button"
            class={`segment__btn${modo === "conta" ? " is-active" : ""}`}
            onClick={() => { setModo("conta"); setRecuperar(false); }}
          >
            Conta
          </button>
          <button
            type="button"
            class={`segment__btn${modo === "pin" ? " is-active" : ""}`}
            onClick={() => { setModo("pin"); setRecuperar(false); }}
          >
            PIN
          </button>
        </div>

        {modo === "pin" && (
          <div>
            {erroPin && <p class="feedback feedback--erro" role="alert">{erroPin}</p>}
            <label class="label" htmlFor="pin">{criarPin ? "Crie o PIN de acesso" : "PIN de acesso"}</label>
            <input
              id="pin"
              class="field"
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="••••"
              maxLength={8}
              value={pin}
              onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
              onKeyDown={(e) => {
                if (e.key === "Enter") entrarPin();
              }}
            />
            <div class="pin-pad">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                <button
                  key={n}
                  type="button"
                  class="btn-secondary"
                  onClick={() => setPin((p) => (p + String(n)).slice(0, 8))}
                >
                  {n}
                </button>
              ))}
              <button type="button" class="btn-secondary" onClick={() => setPin("")}>Limpar</button>
              <button type="button" class="btn-secondary" onClick={() => setPin((p) => (p + "0").slice(0, 8))}>0</button>
              <button type="button" class="btn-secondary" onClick={() => setPin((p) => p.slice(0, -1))}>Apagar</button>
            </div>
            <button type="button" class="btn-primary" style={{ marginTop: 16 }} disabled={carregando || pin.length < 4} onClick={entrarPin}>
              {carregando ? "Entrando..." : criarPin ? "Criar PIN e entrar" : "Entrar com PIN"}
            </button>
          </div>
        )}

        {modo === "conta" && !recuperar && (
          <div>
            {erroConta && <p class="feedback feedback--erro" role="alert">{erroConta}</p>}
            {cadastro && (
              <div class="field-block">
                <label class="label" htmlFor="nome-estudio">Nome do personal</label>
                <input
                  id="nome-estudio"
                  class="field"
                  placeholder="Ex.: Lucas Mendes Personal"
                  value={nomeEstudio}
                  onInput={(e) => setNomeEstudio((e.target as HTMLInputElement).value)}
                />
              </div>
            )}
            <label class="label" htmlFor="email">E-mail</label>
            <input
              id="email"
              class="field"
              inputMode="email"
              autoComplete="email"
              placeholder="você@exemplo.com"
              value={email}
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
            />
            <div class="field-block">
              <label class="label" htmlFor="senha">Senha</label>
              <input
                id="senha"
                class="field"
                type="password"
                autoComplete={cadastro ? "new-password" : "current-password"}
                placeholder="Sua senha"
                value={senha}
                onInput={(e) => setSenha((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") entrarConta();
                }}
              />
            </div>
            <button type="button" class="btn-primary" style={{ marginTop: 20 }} disabled={carregando} onClick={entrarConta}>
              {carregando ? "Entrando..." : cadastro ? "Criar conta e entrar" : "Entrar com conta"}
            </button>
            <button
              type="button"
              class="link-btn link-btn--block"
              onClick={() => { setCadastro(!cadastro); setErroConta(""); }}
            >
              {cadastro ? "Já tenho conta" : "Criar conta"}
            </button>
            <button
              type="button"
              class="link-btn link-btn--block"
              onClick={() => setRecuperar(true)}
            >
              Esqueceu a senha?
            </button>
          </div>
        )}

        {modo === "conta" && recuperar && (
          <div class="card stack-card">
            <p class="card-title">Recuperar acesso</p>
            <p class="card-meta">
              Se você esqueceu a senha da conta, entre com o PIN do painel nesta mesma tela.
              Se também não tiver o PIN, escreva para{" "}
              <a href="mailto:suporte@facin.app" style={{ color: "#12663D", fontWeight: 600 }}>
                suporte@facin.app
              </a>{" "}
              com o e-mail da conta.
            </p>
            <button type="button" class="btn-secondary" onClick={() => { setModo("pin"); setRecuperar(false); }}>
              Entrar com PIN
            </button>
            <button type="button" class="link-btn link-btn--block" onClick={() => setRecuperar(false)}>
              Voltar ao login
            </button>
          </div>
        )}

        <p class="login-footer">
          <a href="/">Voltar à página pública</a>
        </p>
      </div>
    </div>
  );
}
