/** Página pública de um personal: /p/<slug>. Um link por conta. */
import { useEffect, useState } from "preact/hooks";
import { api, type Aula, type Professor, type Pacote } from "../api";
import { LoadState } from "../components/load-state";
import { MarcaFacin } from "../components/marca-facin";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function Vitrine() {
  const slug = window.location.pathname.split("/p/")[1]?.split("/")[0] ?? "";
  const [nome, setNome] = useState("");
  const [marca, setMarca] = useState(false);
  const [aulas, setAulas] = useState<Aula[]>([]);
  const [professores, setProfessores] = useState<Professor[]>([]);
  const [pacotes, setPacotes] = useState<Pacote[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setErro("");
    setCarregando(true);
    const qs = `?tenant=${encodeURIComponent(slug)}`;
    try {
      const loja = await api<{ nome: string; marca_facin?: boolean }>("GET", `/api/public/loja${qs}`);
      setNome(loja.nome || slug);
      setMarca(loja.marca_facin !== false);
      const a = await api<{ aulas: Aula[] }>("GET", `/api/public/aulas${qs}`);
      setAulas(a.aulas);
      const p = await api<{ professores: Professor[] }>("GET", `/api/public/professores${qs}`);
      setProfessores(p.professores);
      const pc = await api<{ pacotes: Pacote[] }>("GET", `/api/public/pacotes${qs}`);
      setPacotes(pc.pacotes);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar esta página.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, [slug]);

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
      <header style={{ padding: "24px 0 8px" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 28, color: "#12663D", letterSpacing: "-0.02em" }}>facin</p>
        <h1 style={{ margin: "12px 0 8px", fontSize: 32, lineHeight: 1.15, letterSpacing: "-0.02em" }}>
          {nome || slug || "Personal"}
        </h1>
        <p style={{ margin: 0, color: "#4A4640", fontSize: 17 }}>
          Treino um a um. Escolha o horário e deixe seus dados.
        </p>
      </header>

      <a href={`/agendar?tenant=${encodeURIComponent(slug)}`} class="btn-primary" style={{ textDecoration: "none", margin: "20px 0" }}>
        Agendar treino
      </a>

      <LoadState carregando={carregando} erro={erro} onRetry={carregar}>
        <h2 style={{ fontSize: 19, margin: "28px 0 12px" }}>Tipos de treino</h2>
        {aulas.length === 0 && <p style={{ color: "#57534C" }}>Nenhum treino cadastrado ainda.</p>}
        {aulas.map((aula) => (
          <div key={aula.id} style={{ marginBottom: 16, paddingBottom: 16, borderBottom: "1px solid #D4CEC2" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <div>
                <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{aula.name}</p>
                <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{aula.description}</p>
                <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>
                  {aula.duration} min · individual
                </p>
              </div>
              <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap" }}>
                {formatBRL(aula.price)}
              </p>
            </div>
          </div>
        ))}

        <h2 style={{ fontSize: 19, margin: "28px 0 12px" }}>Pacotes</h2>
        {pacotes.map((p) => (
          <div key={p.id} style={{ marginBottom: 12, display: "flex", justifyContent: "space-between", gap: 12 }}>
            <div>
              <p style={{ margin: 0, fontWeight: 600 }}>{p.nome}</p>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
                {p.aulas_inclusas} {p.aulas_inclusas === 1 ? "aula" : "aulas"} · {p.validade_dias} dias
              </p>
            </div>
            <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(p.preco)}</p>
          </div>
        ))}

        {professores.length > 0 && (
          <>
            <h2 style={{ fontSize: 19, margin: "28px 0 12px" }}>Personal</h2>
            {professores.map((prof) => (
              <div key={prof.id} style={{ marginBottom: 12 }}>
                <p style={{ margin: 0, fontWeight: 600 }}>{prof.name}</p>
                <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{prof.title}</p>
              </div>
            ))}
          </>
        )}
      </LoadState>

      <footer style={{ marginTop: 32, paddingTop: 16, borderTop: "1px solid #D4CEC2", color: "#57534C", fontSize: 14 }}>
        <p style={{ margin: 0 }}>personal.facin.app é a plataforma de agenda e gestão para personal trainers.</p>
        <p style={{ margin: "8px 0 0" }}>
          <a href="/privacidade" style={{ color: "#12663D" }}>Política de Privacidade</a>
        </p>
        <MarcaFacin visivel={marca} />
      </footer>
    </div>
  );
}
