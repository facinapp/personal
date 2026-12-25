/**
 * Ação de suporte do facin: ativar ou voltar o plano de um tenant, à mão.
 *
 * Fora da guarda do dono (o dono não ativa o próprio plano). Exige o
 * header `x-facin-suporte` igual ao secret FACIN_SUPORTE_TOKEN; sem o
 * secret configurado a rota fica desligada. Não há cobrança: o suporte
 * ativa depois de combinar o pagamento por fora (Pix manual).
 */
import { Hono } from "hono";
import { isValidTenantSlug, DEFAULT_TENANT } from "../lib/tenancy.ts";
import { definirPlano, estadoPlano, type Plano } from "../lib/plano.ts";

export const suporteRoutes = new Hono();

const MIN_TOKEN = 16;

function iguais(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function autorizado(c: { env?: Record<string, unknown>; req: { header: (n: string) => string | undefined } }): "ok" | "desligado" | "negado" {
  const segredo = typeof c.env?.FACIN_SUPORTE_TOKEN === "string" ? c.env.FACIN_SUPORTE_TOKEN : "";
  if (segredo.length < MIN_TOKEN) return "desligado";
  return iguais(c.req.header("x-facin-suporte") ?? "", segredo) ? "ok" : "negado";
}

function tenantValido(t: string): boolean {
  return t === DEFAULT_TENANT || isValidTenantSlug(t);
}

suporteRoutes.get("/api/suporte/plano", async (c) => {
  const auth = autorizado(c as never);
  if (auth === "desligado") return c.json({ error: "Ação de suporte desligada neste ambiente." }, 503);
  if (auth === "negado") return c.json({ error: "Acesso negado." }, 401);
  const tenant = c.req.query("tenant") ?? "";
  if (!tenantValido(tenant)) return c.json({ error: "Informe o tenant." }, 400);
  return c.json({ tenant, ...(await estadoPlano(tenant)) });
});

suporteRoutes.post("/api/suporte/plano", async (c) => {
  const auth = autorizado(c as never);
  if (auth === "desligado") return c.json({ error: "Ação de suporte desligada neste ambiente." }, 503);
  if (auth === "negado") return c.json({ error: "Acesso negado." }, 401);
  const body = await c.req.json().catch(() => null) as {
    tenant?: string; plano?: string; usuarios_extra?: number; observacao?: string;
  } | null;
  const tenant = String(body?.tenant ?? "");
  if (!tenantValido(tenant)) return c.json({ error: "Informe o tenant." }, 400);
  const plano = String(body?.plano ?? "");
  if (plano !== "gratis" && plano !== "pago") return c.json({ error: "Plano deve ser gratis ou pago." }, 400);
  const row = await definirPlano(tenant, {
    plano: plano as Plano,
    usuarios_extra: body?.usuarios_extra,
    observacao: body?.observacao,
  });
  return c.json({ ok: true, plano: row, estado: await estadoPlano(tenant) });
});
