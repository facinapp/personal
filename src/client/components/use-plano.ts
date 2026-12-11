/** Estado do plano do personal (uso do mês, teto, carência e recursos). */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import type { Tela } from "./nav-types";

export type RecursoPago = "relatorios" | "caixa_periodo" | "avaliacao_completa" | "profissional_extra" | "sem_marca";

export interface EstadoPlano {
  plano: "gratis" | "pago";
  nome_plano: string;
  ativado_em: string;
  mes: string;
  alunos_ativos: number;
  teto: number | null;
  estado: "ilimitado" | "livre" | "carencia" | "bloqueado";
  carencia_fim: string;
  horas_restantes: number;
  limite_profissionais: number;
  recursos: Record<RecursoPago, boolean>;
  marca_facin: boolean;
  suporte_whatsapp: string;
}

const MESES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

export function nomeDoMes(mes: string): string {
  const m = Number((mes ?? "").slice(5, 7));
  return MESES[m - 1] ?? mes;
}

export function usePlano() {
  const [plano, setPlano] = useState<EstadoPlano | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function recarregar() {
    setErro("");
    setCarregando(true);
    try {
      setPlano(await api<EstadoPlano>("GET", "/api/owner/plano"));
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar o plano.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { recarregar(); }, []);
  return { plano, erro, carregando, recarregar };
}

/** Pede à casca do painel para abrir uma tela (sem prop drilling). */
export function abrirTela(tela: Tela) {
  window.dispatchEvent(new CustomEvent<Tela>("facin:tela", { detail: tela }));
}
