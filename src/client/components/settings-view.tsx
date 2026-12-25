/** Configurações do personal — horários, antecedência, lembretes, sinal e falta. */
import { useEffect, useState } from "preact/hooks";
import { api, setToken } from "../api";
import { LoadState } from "./load-state";
import { FeedbackErro, FeedbackOk, ScreenHeader } from "./ui";

interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Record<string, DiaHorario>;
  lembrete_janelas: number[];
  retorno_dias: number;
  sinal_tipo: string;
  sinal_valor: number;
  falta_sem_aviso_consome: boolean;
  falta_avisada_consome: boolean;
  pix_chave: string;
  pix_nome: string;
  pix_cidade: string;
  dias_semana: string[];
}

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

/** PIN do painel: criar ou trocar, confirmando com o PIN atual ou a senha da conta. */
function PinDoPainel() {
  const [pinNovo, setPinNovo] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function salvarPin() {
    setErro("");
    setOk("");
    if (!/^\d{6,8}$/.test(pinNovo)) {
      setErro("O PIN novo precisa de 6 a 8 dígitos.");
      return;
    }
    setSalvando(true);
    try {
      // A confirmação vale como PIN atual (só dígitos) ou como senha da conta.
      const d = await api<{ token: string; tenant: string }>("POST", "/api/owner/pin", {
        pin_novo: pinNovo,
        pin_atual: /^\d{4,8}$/.test(confirmacao) ? confirmacao : undefined,
        senha: confirmacao,
      });
      setToken(d.token, d.tenant);
      setPinNovo("");
      setConfirmacao("");
      setOk("PIN salvo. Os outros aparelhos precisam entrar de novo.");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div>
      <h3 class="section-title">PIN do painel</h3>
      <p style={{ margin: "0 0 12px", color: "#57534C", fontSize: 14 }}>
        Para entrar pelo PIN neste aparelho. Crie ou troque confirmando com o PIN atual ou com a senha da conta.
      </p>
      {erro && <FeedbackErro>{erro}</FeedbackErro>}
      {ok && <FeedbackOk>{ok}</FeedbackOk>}
      <label class="label" htmlFor="cfg-pin-novo">PIN novo (6 a 8 dígitos)</label>
      <input
        id="cfg-pin-novo" class="field" inputMode="numeric" type="password" autoComplete="new-password" maxLength={8}
        value={pinNovo}
        onInput={(e) => setPinNovo((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
      />
      <label class="label" htmlFor="cfg-pin-conf" style={{ marginTop: 12 }}>PIN atual ou senha da conta</label>
      <input
        id="cfg-pin-conf" class="field" type="password" autoComplete="current-password" maxLength={200}
        value={confirmacao}
        onInput={(e) => setConfirmacao((e.target as HTMLInputElement).value)}
      />
      <button class="btn-secondary" style={{ marginTop: 12 }} disabled={salvando} onClick={salvarPin}>
        {salvando ? "Salvando..." : "Salvar PIN"}
      </button>
    </div>
  );
}

export function SettingsView() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const s = await api<Settings>("GET", "/api/settings");
      setSettings(s);
    } catch (e) {
      setSettings(null);
      setErro((e as Error).message || "Não foi possível carregar as configurações.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function salvar() {
    if (!settings) return;
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("PUT", "/api/settings", settings);
      setOk("Configurações salvas.");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  if (carregando || (erro && !settings)) {
    return (
      <div>
        <ScreenHeader title="Ajustes" subtitle="Horários, sinal, lembretes e regras de falta." />
        <LoadState carregando={carregando} erro={erro} onRetry={carregar} />
      </div>
    );
  }

  if (!settings) return null;

  return (
    <div>
      <ScreenHeader title="Ajustes" subtitle="Horários, sinal, lembretes e regras de falta." />
      <FeedbackErro>{erro}</FeedbackErro>
      <FeedbackOk>{ok}</FeedbackOk>

      <h3 class="section-title">A conta</h3>
      <label class="label" htmlFor="cfg-nome">Nome do personal</label>
      <input id="cfg-nome" class="field" value={settings.nome} onInput={(e) => setSettings({ ...settings, nome: (e.target as HTMLInputElement).value })} />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-wa">WhatsApp</label>
        <input id="cfg-wa" class="field" inputMode="tel" placeholder="(00) 00000-0000" value={settings.whatsapp} onInput={(e) => setSettings({ ...settings, whatsapp: (e.target as HTMLInputElement).value })} />
      </div>
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-end">Endereço ou local</label>
        <input id="cfg-end" class="field" placeholder="Rua, número, bairro ou academia parceira" value={settings.endereco} onInput={(e) => setSettings({ ...settings, endereco: (e.target as HTMLInputElement).value })} />
      </div>

      <h3 class="section-title">Expediente</h3>
      {DIAS.map((dia, i) => {
        const h = settings.horarios[String(i)] ?? { aberto: false, inicio: "07:00", fim: "21:00" };
        return (
          <div key={i} class="card" style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={h.aberto}
                onChange={(e) => setSettings({
                  ...settings,
                  horarios: { ...settings.horarios, [String(i)]: { ...h, aberto: (e.target as HTMLInputElement).checked } },
                })}
                style={{ width: 20, height: 20, accentColor: "#12663D" }}
              />
              <span style={{ fontWeight: 600 }}>{dia}</span>
            </label>
            {h.aberto && (
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  class="field"
                  style={{ width: 84, height: 44, padding: "0 8px", textAlign: "center" }}
                  value={h.inicio}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, inicio: (e.target as HTMLInputElement).value } },
                  })}
                />
                <span style={{ color: "#57534C" }}>às</span>
                <input
                  class="field"
                  style={{ width: 84, height: 44, padding: "0 8px", textAlign: "center" }}
                  value={h.fim}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, fim: (e.target as HTMLInputElement).value } },
                  })}
                />
              </span>
            )}
          </div>
        );
      })}

      <div style={{ display: "flex", gap: 12, marginTop: 16 }}>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="cfg-ant">Antecedência mínima (min)</label>
          <input
            id="cfg-ant" class="field" inputMode="numeric" type="number" min={0}
            value={settings.antecedencia_minima_min}
            onInput={(e) => setSettings({ ...settings, antecedencia_minima_min: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="cfg-int">Intervalo entre treinos (min)</label>
          <input
            id="cfg-int" class="field" inputMode="numeric" type="number" min={15}
            value={settings.intervalo_min}
            onInput={(e) => setSettings({ ...settings, intervalo_min: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
      </div>

      <h3 class="section-title">Lembretes e retorno</h3>
      <label class="label" htmlFor="cfg-jan">Lembretes antes do treino (minutos, separados por vírgula)</label>
      <input
        id="cfg-jan" class="field" placeholder="1440, 120"
        value={settings.lembrete_janelas.join(", ")}
        onInput={(e) => {
          const nums = (e.target as HTMLInputElement).value.split(",").map((v) => Number(v.trim())).filter((n) => Number.isFinite(n));
          setSettings({ ...settings, lembrete_janelas: nums });
        }}
      />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-ret">Dias sem treino para entrar em "Hora de voltar"</label>
        <input
          id="cfg-ret" class="field" inputMode="numeric" type="number" min={1}
          value={settings.retorno_dias}
          onInput={(e) => setSettings({ ...settings, retorno_dias: Number((e.target as HTMLInputElement).value) })}
        />
      </div>

      <h3 class="section-title">Sinal via Pix</h3>
      <label class="label" htmlFor="cfg-sinal-tipo">Tipo de sinal</label>
      <select
        id="cfg-sinal-tipo" class="field"
        value={settings.sinal_tipo}
        onChange={(e) => setSettings({ ...settings, sinal_tipo: (e.target as HTMLSelectElement).value })}
      >
        <option value="nenhum">Sem sinal</option>
        <option value="fixo">Valor fixo (R$)</option>
        <option value="percentual">Percentual do total (%)</option>
      </select>
      {settings.sinal_tipo !== "nenhum" && (
        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="cfg-sinal-v">Valor do sinal</label>
          <input
            id="cfg-sinal-v" class="field" inputMode="decimal" type="number" min={0} step="0.01"
            value={settings.sinal_valor}
            onInput={(e) => setSettings({ ...settings, sinal_valor: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
      )}

      <h3 class="section-title">Pix do personal</h3>
      <p style={{ margin: "0 0 12px", color: "#57534C", fontSize: 14 }}>
        O sinal cai nesta chave. Sem chave, a agenda não mostra Pix.
      </p>
      <label class="label" htmlFor="cfg-pix-chave">Chave Pix (CPF/CNPJ só números, celular com +55, e-mail ou chave aleatória)</label>
      <input
        id="cfg-pix-chave" class="field" autoComplete="off" maxLength={77}
        value={settings.pix_chave ?? ""}
        onInput={(e) => setSettings({ ...settings, pix_chave: (e.target as HTMLInputElement).value })}
      />
      <label class="label" htmlFor="cfg-pix-nome" style={{ marginTop: 12 }}>Nome de quem recebe</label>
      <input
        id="cfg-pix-nome" class="field" maxLength={25}
        value={settings.pix_nome ?? ""}
        onInput={(e) => setSettings({ ...settings, pix_nome: (e.target as HTMLInputElement).value })}
      />
      <label class="label" htmlFor="cfg-pix-cidade" style={{ marginTop: 12 }}>Cidade</label>
      <input
        id="cfg-pix-cidade" class="field" maxLength={15}
        value={settings.pix_cidade ?? ""}
        onInput={(e) => setSettings({ ...settings, pix_cidade: (e.target as HTMLInputElement).value })}
      />

      <h3 class="section-title">Regra de falta</h3>
      <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", marginBottom: 12 }}>
        <input
          type="checkbox"
          checked={settings.falta_sem_aviso_consome}
          onChange={(e) => setSettings({ ...settings, falta_sem_aviso_consome: (e.target as HTMLInputElement).checked })}
          style={{ width: 20, height: 20, accentColor: "#12663D" }}
        />
        <span>Falta sem aviso consome aula do pacote</span>
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={settings.falta_avisada_consome}
          onChange={(e) => setSettings({ ...settings, falta_avisada_consome: (e.target as HTMLInputElement).checked })}
          style={{ width: 20, height: 20, accentColor: "#12663D" }}
        />
        <span>Falta avisada consome aula do pacote</span>
      </label>

      <button class="btn-primary" style={{ marginTop: 24 }} disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando..." : "Salvar configurações"}
      </button>

      <PinDoPainel />
    </div>
  );
}
