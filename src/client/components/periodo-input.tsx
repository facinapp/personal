/** Escolha de período (início e fim em DD/MM/AAAA). Começa no mês atual. */
import { useState } from "preact/hooks";
import { hojeISO } from "../lib/format";
import { DateInput, formatDateInput, parseDateInput } from "./date-input";

export function inicioDoMes(): string {
  return `${hojeISO().slice(0, 8)}01`;
}

export function fimDoMes(): string {
  const [y, m] = hojeISO().split("-").map(Number);
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${hojeISO().slice(0, 8)}${String(ultimo).padStart(2, "0")}`;
}

export function PeriodoInput(props: { onBuscar: (inicio: string, fim: string) => void; carregando?: boolean }) {
  const [inicio, setInicio] = useState(formatDateInput(inicioDoMes()));
  const [fim, setFim] = useState(formatDateInput(fimDoMes()));
  const [erro, setErro] = useState("");

  function buscar() {
    const i = parseDateInput(inicio);
    const f = parseDateInput(fim);
    if (!i || !f) { setErro("Use datas no formato DD/MM/AAAA."); return; }
    setErro("");
    props.onBuscar(i, f);
  }

  return (
    <div class="field-block">
      <div class="grid-2">
        <div>
          <label class="label">De</label>
          <DateInput value={inicio} onChange={setInicio} />
        </div>
        <div>
          <label class="label">Até</label>
          <DateInput value={fim} onChange={setFim} />
        </div>
      </div>
      {erro && <p class="warn-banner">{erro}</p>}
      <button type="button" class="btn-secondary" style={{ marginTop: 12 }} disabled={props.carregando} onClick={buscar}>
        {props.carregando ? "Carregando..." : "Ver período"}
      </button>
    </div>
  );
}
