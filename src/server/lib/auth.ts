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
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, generateJwtSecret } from "../core/cripto.ts";
import { DEFAULT_TENANT } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  iss?: string;
}

export { isValidPin };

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

/**
 * Primeiro PIN do tenant piloto (`default`), só numa instalação nova, quando
 * ainda não existe nenhuma linha em `owner_auth`. Personais de verdade
 * nascem no cadastro já com a linha criada, então nunca passam por aqui, e
 * ninguém "reserva" ou toma a conta de um personal criando um PIN para ela.
 */
export async function podeCriarPrimeiroPin(tenant: string): Promise<boolean> {
  if (tenant !== DEFAULT_TENANT) return false;
  const any = await get<{ count: number }>("SELECT COUNT(*) as count FROM owner_auth").catch(() => null);
  return (any?.count ?? 0) === 0;
}

/**
 * Cria o PIN do dono do piloto. `status` 404 quando o tenant não pode criar
 * PIN por aqui, 409 quando já existe acesso, 400 quando o PIN é inválido.
 * Nunca sobrescreve uma linha existente de `owner_auth`.
 */
export async function setupOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  if (await getOwnerAuth(tenant)) return { ok: false, status: 409, error: "O acesso deste personal já está criado — entre com o PIN ou com a conta." };
  if (!(await podeCriarPrimeiroPin(tenant))) {
    return { ok: false, status: 404, error: "Personal não encontrado. Para criar o seu, faça o cadastro com e-mail e senha." };
  }
  if (!isValidPin(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const res = await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)",
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  if (!res.changes) return { ok: false, status: 409, error: "O acesso deste personal já está criado — entre com o PIN ou com a conta." };
  return { ok: true };
}

/**
 * PIN de um personal que entrou pela conta (e-mail/Google): só com o token
 * do dono, e só quando ainda não há PIN. Trocar um PIN existente fica com o
 * suporte.
 */
export async function criarPinDaConta(
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 409; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ''",
    [await hashPin(pin), tenant],
  );
  if (!res.changes) return { ok: false, status: 409, error: "PIN já criado para esta conta." };
  return { ok: true };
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
