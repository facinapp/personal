/**
 * Auth do dono — token por tenant, segredo guardado no D1 (`owner_auth`).
 *
 * Cada tenant tem uma linha em `owner_auth` com o segredo que assina o token
 * dele e, quando o dono usa PIN, o hash do PIN (PBKDF2, core/cripto.ts).
 * Contas de e-mail/senha ou Google têm a linha com `pin_hash` vazio.
 *
 * Não existe modo aberto: sem token válido do próprio tenant, as rotas do
 * dono respondem 401, mesmo que o personal ainda não tenha PIN. Também não
 * existe mais Cloudflare Access nem PIN/segredo global por variável de
 * ambiente (FACIN_OWNER_PIN/FACIN_JWT_SECRET): um PIN do Worker valeria para
 * todos os personais, e o Access aceitava o tenant de qualquer header.
 *
 * O token só vale se foi assinado com o `jwt_secret` do tenant do claim e,
 * quando o pedido traz tenant explícito (`?tenant=` ou `x-facin-tenant`),
 * se esse tenant for o mesmo do claim.
 */
import { get, query, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, isValidPinNovo, generateJwtSecret } from "../core/cripto.ts";
import { DEFAULT_TENANT } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  iss?: string;
}

export { isValidPin, isValidPinNovo };

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

type AuthContext = {
  env?: Record<string, unknown>;
  req?: {
    header?: (name: string) => string | undefined;
    query?: (name: string) => string | undefined | null;
  };
  set?: (key: string, value: unknown) => void;
};

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

/**
 * Garante a linha de `owner_auth` do tenant com um jwt_secret novo e
 * pin_hash vazio. Idempotente: se a linha já existe, devolve o segredo
 * atual sem alterar o PIN. Usado no cadastro e no login por conta.
 */
export async function ensureOwnerAuth(tenant: string): Promise<string> {
  const existing = await getOwnerAuth(tenant);
  if (existing?.jwt_secret) return existing.jwt_secret;
  const secret = generateJwtSecret();
  await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [tenant, secret],
  );
  const row = await getOwnerAuth(tenant);
  if (row?.jwt_secret) return row.jwt_secret;
  return secret;
}

/** Emite o token de sessão do dono, sempre assinado com o jwt_secret do tenant. */
export async function issueOwnerToken(
  _c: unknown,
  tenant: string,
  expiresInSeconds = 24 * 60 * 60,
): Promise<string> {
  const secret = await ensureOwnerAuth(tenant);
  return signOwnerToken(secret, tenant, expiresInSeconds);
}

/** O tenant já tem PIN? Uma linha de owner_auth com pin_hash vazio (conta
 * de e-mail/Google) NÃO conta como PIN. */
export async function ownerHasPin(_c: unknown, tenant: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

/** Tenant explícito na URL (?tenant=) ou no header x-facin-tenant. */
function explicitRequestTenant(c: AuthContext): string | null {
  try {
    const fromQuery = c.req?.query?.("tenant");
    if (typeof fromQuery === "string" && TENANT_RE.test(fromQuery)) return fromQuery;
  } catch { /* sem query */ }
  const fromHeader = c.req?.header?.("x-facin-tenant");
  if (typeof fromHeader === "string" && TENANT_RE.test(fromHeader)) return fromHeader;
  return null;
}

const MSG_PIN_NOVO = "PIN inválido. Use de 6 a 8 dígitos.";

/**
 * PIN pelo suporte (header `x-facin-suporte` = FACIN_SUPORTE_TOKEN): o
 * piloto `default` e personais antigos sem conta e sem PIN (criados no modo
 * aberto antigo) só ganham o primeiro PIN assim. Sem o segredo, 404: um
 * anônimo nunca cria PIN, nem numa instalação nova.
 */
export async function setupOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  const existente = await getOwnerAuth(tenant);
  if (existente?.pin_hash) return { ok: false, status: 409, error: "O acesso deste personal já está criado — entre com o PIN ou com a conta." };
  const existe = tenant === DEFAULT_TENANT
    || Boolean(await get("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null));
  if (!existe) return { ok: false, status: 404, error: "Personal não encontrado." };
  if (await get("SELECT id FROM tenant_contas WHERE tenant_id = ? LIMIT 1", [tenant]).catch(() => null)) {
    return { ok: false, status: 409, error: "Este personal tem conta: o PIN é criado em Ajustes, entrando com a conta." };
  }
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: MSG_PIN_NOVO };
  // Segredo novo junto com o PIN: token emitido antes (de quem for) cai.
  const res = await run(
    `INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET pin_hash = excluded.pin_hash, jwt_secret = excluded.jwt_secret, updated_at = datetime('now')
     WHERE owner_auth.pin_hash = ''`,
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  if (!res.changes) return { ok: false, status: 409, error: "O acesso deste personal já está criado — entre com o PIN ou com a conta." };
  return { ok: true };
}

/**
 * Criar ou trocar o PIN do dono, já logado (token do próprio tenant).
 *
 * Um token roubado (24 h) não vira acesso permanente: com PIN já criado,
 * pede o PIN atual ou a senha da conta; sem PIN, numa conta que tem senha,
 * pede a senha. Só uma conta que entra apenas pelo Google (sem senha) cria
 * o primeiro PIN só com o token. PIN novo: 6 a 8 dígitos (os antigos de 4
 * continuam entrando). Gira o `jwt_secret` e devolve um token novo: os
 * tokens de antes param de valer.
 *
 * Quem chama conta a tentativa no limite antes (`pin:<tenant>`).
 */
export async function definirPinDoDono(
  tenant: string,
  dados: { pin: string; pinAtual?: string; senha?: string },
): Promise<{ ok: boolean; status?: 400 | 401 | 409; error?: string; token?: string }> {
  if (!isValidPinNovo(dados.pin)) return { ok: false, status: 400, error: MSG_PIN_NOVO };
  const row = await getOwnerAuth(tenant);
  if (!row) return { ok: false, status: 401, error: "Login necessário." };
  const contas = await query<{ senha_hash: string }>(
    "SELECT senha_hash FROM tenant_contas WHERE tenant_id = ?", [tenant],
  ).catch(() => [] as Array<{ senha_hash: string }>);
  const comSenha = contas.filter((ct) => ct.senha_hash);
  let confere = false;
  if (dados.pinAtual && row.pin_hash && isValidPin(dados.pinAtual)) {
    confere = await verifyPin(dados.pinAtual, row.pin_hash);
  }
  if (!confere && dados.senha) {
    for (const ct of comSenha) {
      if (await verifyPin(dados.senha, ct.senha_hash)) { confere = true; break; }
    }
  }
  const precisa = row.pin_hash !== "" || comSenha.length > 0;
  if (precisa && !confere) {
    return {
      ok: false, status: 401,
      error: row.pin_hash ? "Confirme com o PIN atual ou com a senha da conta." : "Confirme com a senha da conta.",
    };
  }
  const segredo = generateJwtSecret();
  // Só grava se o PIN ainda é o que foi conferido (nada mudou no meio).
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ?",
    [await hashPin(dados.pin), segredo, tenant, row.pin_hash],
  );
  if (!res.changes) return { ok: false, status: 409, error: "O PIN mudou enquanto isso — tente de novo." };
  return { ok: true, token: await signOwnerToken(segredo, tenant, 24 * 60 * 60) };
}

/** Valida o PIN e devolve o token de sessão (24h). Hash antigo é refeito em PBKDF2. */
export async function loginOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para esta conta." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  if (hashLegado(row.pin_hash)) {
    await run("UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?", [await hashPin(pin), tenant])
      .catch(() => undefined);
  }
  return { ok: true, token: await signOwnerToken(row.jwt_secret, tenant, 24 * 60 * 60) };
}

/**
 * Valida o token do dono de um pedido. Devolve os claims ou null.
 * Só o Bearer assinado com o segredo do tenant do claim passa; um tenant
 * explícito diferente do claim é recusado.
 */
export async function verifyOwner(c: AuthContext): Promise<OwnerClaims | null> {
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const payload = parseOwnerToken(token);
  if (!payload?.tenant || !TENANT_RE.test(payload.tenant)) return null;
  const explicit = explicitRequestTenant(c);
  if (explicit && explicit !== payload.tenant) return null;
  const tenant = payload.tenant;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  if (!(await verifyOwnerToken(token, row.jwt_secret, tenant))) return null;
  try { c.set?.("tenantId", tenant); } catch { /* contexto sem Variables */ }
  return { tenant, iss: "facin" };
}

/** Guarda de rota do dono: sem login válido, null (a rota responde 401). */
export async function requireOwner(c: AuthContext): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** Guarda das rotas `/api/owner/*`. Mesma regra de `requireOwner`. */
export async function requireOwnerStrict(c: AuthContext): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** Decodifica o token (sem verificar) só para saber de qual tenant ele diz ser. */
function parseOwnerToken(token: string): { tenant?: string } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4)), (ch) => ch.charCodeAt(0)),
      ),
    ) as { tenant?: unknown };
    return typeof payload?.tenant === "string" ? { tenant: payload.tenant } : null;
  } catch {
    return null;
  }
}
