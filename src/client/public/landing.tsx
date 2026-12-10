/** Landing do personal: identidade do negócio + treinos + entrada do agendamento. */
import { useEffect, useState } from "preact/hooks";
import { api, type Aula, type Professor, type Pacote } from "../api";
import { formatBRL, resumoHorarios } from "../lib/format";
import { LoadState } from "../components/load-state";

export function Landing() {
  const [nome, setNome] = useState("");
  const [endereco, setEndereco] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [horarios, setHorarios] = useState<Record<string, { aberto: boolean; inicio: string; fim: string }>>({});
  const [aulas, setAulas] = useState<Aula[]>([]);
  const [professores, setProfessores] = useState<Professor[]>([]);
  const [pacotes, setPacotes] = useState<Pacote[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const loja = await api<{
        nome: string;
        endereco?: string;
        whatsapp?: string;
        horarios?: Record<string, { aberto: boolean; inicio: string; fim: string }>;
      }>("GET", "/api/public/loja");
      setNome(loja.nome || "Personal Piloto");
      setEndereco(loja.endereco || "");
      setWhatsapp(loja.whatsapp || "");
      setHorarios(loja.horarios || {});
      const a = await api<{ aulas: Aula[] }>("GET", "/api/public/aulas");
      setAulas(a.aulas);
      const p = await api<{ professores: Professor[] }>("GET", "/api/public/professores");
      setProfessores(p.professores);
      const pc = await api<{ pacotes: Pacote[] }>("GET", "/api/public/pacotes");
      setPacotes(pc.pacotes);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar a página.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  const linhasHorario = resumoHorarios(horarios);

  return (
    <div class="landing">
      <section class="landing-hero" aria-label="Apresentação">
        <div class="landing-hero__visual" role="img" aria-label="Espaço de treino">
          <div class="landing-hero__photo" />
          <div class="landing-hero__veil" />
        </div>
        <div class="landing-hero__content">
          <p class="brand-mark brand-mark--on-dark">facin</p>
          <h1 class="landing-hero__name">{nome || "Personal"}</h1>
          <p class="landing-hero__tag">
            Treino um a um. Escolha o horário e deixe seus dados.
          </p>
          {(endereco || linhasHorario.length > 0) && (
            <div class="landing-hero__meta">
              {endereco && <p>{endereco}</p>}
              {linhasHorario.length > 0 && (
                <p>{linhasHorario.slice(0, 3).join(" · ")}{linhasHorario.length > 3 ? " · …" : ""}</p>
              )}
            </div>
          )}
          <a href="/agendar" class="btn-primary landing-hero__cta">
            Agendar treino
          </a>
        </div>
      </section>

      <div class="landing-body">
        <LoadState carregando={carregando} erro={erro} onRetry={carregar}>
          <h2 class="section-title">Tipos de treino</h2>
          {aulas.length === 0 && <p class="card-meta">Nenhum treino cadastrado ainda.</p>}
          {aulas.map((aula) => (
            <div key={aula.id} class="landing-row">
              <div>
                <p class="card-title">{aula.name}</p>
                {aula.description && <p class="card-meta">{aula.description}</p>}
                <p class="card-meta-soft">{aula.duration} min · individual</p>
              </div>
              <p class="font-mono card-title">{formatBRL(aula.price)}</p>
            </div>
          ))}

          {pacotes.length > 0 && (
            <>
              <h2 class="section-title">Pacotes</h2>
              {pacotes.map((p) => (
                <div key={p.id} class="landing-row">
                  <div>
                    <p class="card-title">{p.nome}</p>
                    <p class="card-meta-soft">
                      {p.aulas_inclusas} {p.aulas_inclusas === 1 ? "aula" : "aulas"} · {p.validade_dias} dias
                    </p>
                  </div>
                  <p class="font-mono card-title">{formatBRL(p.preco)}</p>
                </div>
              ))}
            </>
          )}

          {professores.length > 0 && (
            <>
              <h2 class="section-title">Personal</h2>
              {professores.map((prof) => (
                <div key={prof.id} class="landing-row">
                  <div>
                    <p class="card-title">{prof.name}</p>
                    <p class="card-meta-soft">{prof.title}</p>
                  </div>
                </div>
              ))}
            </>
          )}

          {(endereco || linhasHorario.length > 0 || whatsapp) && (
            <>
              <h2 class="section-title">Onde e quando</h2>
              <div class="card stack-card">
                {endereco && <p class="card-meta" style={{ margin: 0 }}>{endereco}</p>}
                {linhasHorario.map((l) => (
                  <p key={l} class="card-meta" style={{ margin: "6px 0 0" }}>{l}</p>
                ))}
                {whatsapp && (
                  <p class="card-meta" style={{ margin: "6px 0 0" }}>WhatsApp {whatsapp}</p>
                )}
              </div>
            </>
          )}
        </LoadState>

        <footer class="landing-footer">
          <p>Agenda e acompanhamento para personal trainers.</p>
          <p>
            <a href="/privacidade">Política de Privacidade</a>
            {" · "}
            <a href="/painel">Painel do dono</a>
          </p>
        </footer>
      </div>
    </div>
  );
}
