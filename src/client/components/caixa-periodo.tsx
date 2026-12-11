/** Fechamento de caixa por período (Personal Pro). */
import { useState } from "preact/hooks";
import { api } from "../api";
import { formatBRL } from "../lib/format";
import { PeriodoInput } from "./periodo-input";
import { RecursoPro } from "./recurso-pro";
import { FeedbackErro } from "./ui";

interface Fechamento {
  total: number;
  avulsos: { quantidade: number; valor: number };
  pacotes: { quantidade: number; valor: number };
  renovacoes: { quantidade: number; valor: number };
  sinais: number;
  comissao_por_professor: Array<{ professor_id: number; professor_name: string; comissao: number; atendimentos: number }>;
}

function Linha(props: { rotulo: string; qtd?: number; valor: number }) {
  return (
    <div class="card row-between" style={{ marginBottom: 8 }}>
      <span>{props.rotulo}{props.qtd !== undefined && ` · ${props.qtd}`}</span>
      <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(props.valor)}</span>
    </div>
  );
}

export function CaixaPeriodo(props: { liberado: boolean }) {
  const [dados, setDados] = useState<Fechamento | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);

  if (!props.liberado) {
    return (
      <RecursoPro
        titulo="Fechamento por período"
        texto="Some pacotes vendidos, aulas avulsas e renovações de uma semana, de um mês ou do intervalo que quiser."
      />
    );
  }

  async function buscar(inicio: string, fim: string) {
    setErro("");
    setCarregando(true);
    try {
      setDados(await api<Fechamento>("GET", `/api/owner/caixa/periodo?inicio=${inicio}&fim=${fim}`));
    } catch (e) {
      setErro((e as Error).message || "Não foi possível fechar o período.");
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div>
      <PeriodoInput onBuscar={buscar} carregando={carregando} />
      <FeedbackErro>{erro}</FeedbackErro>
      {dados && (
        <>
          <div class="card stat-card" style={{ marginBottom: 8 }}>
            <p class="font-mono stat-card__num" style={{ fontSize: 28 }}>{formatBRL(dados.total)}</p>
            <p class="stat-card__label">total do período</p>
          </div>
          <Linha rotulo="Aulas avulsas" qtd={dados.avulsos.quantidade} valor={dados.avulsos.valor} />
          <Linha rotulo="Pacotes vendidos" qtd={dados.pacotes.quantidade} valor={dados.pacotes.valor} />
          <Linha rotulo="Renovações de pacote" qtd={dados.renovacoes.quantidade} valor={dados.renovacoes.valor} />
          {dados.sinais > 0 && <Linha rotulo="Sinais confirmados" valor={dados.sinais} />}
          {dados.comissao_por_professor.map((c) => (
            <Linha key={c.professor_id} rotulo={`Comissão de ${c.professor_name}`} qtd={c.atendimentos} valor={c.comissao} />
          ))}
        </>
      )}
    </div>
  );
}
