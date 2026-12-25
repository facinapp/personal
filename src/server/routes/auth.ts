/**
 * Auth de tenants — cadastro de personais, login e Google (Fase 3).
 *
 * Fluxos:
 *   - POST /api/auth/cadastro: cria a conta (e-mail + senha), o tenant
 *     com slug único, o seed próprio e a linha em owner_auth. Devolve
 *     token + tenant.
 *   - POST /api/auth/login: e-mail + senha -> token + tenant.
 *   - POST /api/auth/google: id_token do Google (GIS), conferido no Google
 *     (core/google.ts: assinatura, aud, iss, exp, e-mail verificado) ->
 *     conta pelo google_sub, cria o tenant quando é a primeira vez.
 *     Sem GOOGLE_CLIENT_ID, 503.
 *   - POST /api/auth/slug: troca o endereço do tenant uma vez só, antes do
 *     plano pago, movendo TODAS as tabelas do tenant.
 *
 * Limites (core/limite.ts, `tentar`: conta antes de conferir, numa instrução
 * só, e cada bloqueio seguido dobra): login com 5 tentativas por e-mail ou
 * 20 por IP em 15 min bloqueia; cadastro (e-mail ou Google) no máximo 5 por
 * IP por hora.
 *
 * Google: entra pela conta já ligada ao `google_sub`. Um e-mail que já tem
 * conta com senha NÃO é ligado nem aberto pelo Google (409): o cadastro não
 * confirma o e-mail, então a senha pode ser de quem cadastrou o e-mail alheio.
 *
 * O token é sempre um JWT HMAC assinado com o jwt_secret da linha em
 * owner_auth do tenant. Não há segredo derivado do e-mail nem segredo
 * global do Worker. O Cloudflare Access saiu: ele provava só o e-mail da
 * equipe, não o tenant.
 */
import { Hono } from "hono";
import { get, run } from "../db.ts";
import { tenantId, slugifyTenant, isValidTenantSlug, DEFAULT_TENANT } from "../lib/tenancy.ts";
import { hashPin, verifyPin, hashLegado, generateJwtSecret } from "../core/cripto.ts";
import { verificarIdTokenGoogle } from "../core/google.ts";
import {
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { ensureOwnerAuth, issueOwnerToken, requireOwner } from "../lib/auth.ts";
import { getPlano } from "../lib/plano.ts";
import { sincronizarPlano } from "../lib/thelinkpays.ts";
import { seedTenant } from "../seed.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";

export const authRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function issueToken(tenant: string): Promise<string> {
  await ensureOwnerAuth(tenant);
  return issueOwnerToken(null, tenant);
}

/**
 * Todas as tabelas com `tenant_id`. A troca de endereço move todas, e um
 * endereço só está livre se NENHUMA delas tem linha para ele.
 */
const TABELAS_DO_TENANT = [
  "tenant_contas", "owner_auth", "configuracoes", "professores", "folgas_professor",
  "aulas", "alunos", "pacotes", "pacotes_alunos", "avaliacoes_fisicas", "agendamentos",
  "lembretes_fila", "mensagens_agendadas", "mensagem_envios", "tenant_plano", "uso_mensal",
];

/**
 * O endereço já é de alguém? Olha `tenants` E todas as tabelas do tenant.
 * Um personal antigo (criado pelo setup de PIN ou pelo modo piloto, antes do
 * cadastro) tem `owner_auth` e dados mas não tem linha em `tenants`: esse
 * endereço também está em uso, e nunca é entregue a um cadastro novo nem
 * apagado numa troca de endereço.
 */
export async function slugEmUso(slug: string): Promise<boolean> {
  if (slug === DEFAULT_TENANT) return true;
  // Endereço que já foi de alguém (trocado depois): reservado para sempre.
  // Os links antigos (cartão, bio, WhatsApp) nunca abrem a agenda de outro.
  if (await get("SELECT slug FROM slugs_antigos WHERE slug = ?", [slug])) return true;
  for (const tabela of ["tenants", ...TABELAS_DO_TENANT]) {
    const row = await get<{ tenant_id: string }>(`SELECT tenant_id FROM ${tabela} WHERE tenant_id = ? LIMIT 1`, [slug]);
    if (row) return true;
  }
  return false;
}

class EnderecoOcupado extends Error {}

async function findOrCreateTenantForEmail(
  email: string, nomeEstudio: string, googleSub?: string,
): Promise<{ tenant: string; created: boolean }> {
  const existing = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (existing?.tenant_id) return { tenant: existing.tenant_id, created: false };
  let slug = slugifyTenant(nomeEstudio) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(slug)) slug = `personal-${Date.now().toString(36)}`;
  let candidate = slug;
  let n = 2;
  // conta_id = a conta no thelinkpays. Aleatória e fixa: não muda quando o
  // personal troca o endereço, e não dá para adivinhar pelo slug.
  // INSERT OR IGNORE + changes: dois cadastros com o mesmo nome ao mesmo
  // tempo não caem em 500; o segundo pega o próximo sufixo.
  for (let tentativa = 0; ; tentativa++) {
    while (await slugEmUso(candidate)) candidate = `${slug}-${n++}`;
    const criado = await run(
      "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp, conta_id) VALUES (?, ?, '', ?)",
      [candidate, nomeEstudio, crypto.randomUUID()],
    );
    if (criado.changes) break;
    if (tentativa >= 20) throw new EnderecoOcupado();
    candidate = `${slug}-${n++}`;
  }
  // owner_auth novo, nunca o segredo de alguém: se a linha já existe (corrida
  // com outro pedido), o cadastro para aqui sem emitir token.
  const auth = await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [candidate, generateJwtSecret()],
  );
  if (!auth.changes) {
    await run("DELETE FROM tenants WHERE tenant_id = ? AND NOT EXISTS (SELECT 1 FROM tenant_contas WHERE tenant_id = ?)", [candidate, candidate]);
    throw new EnderecoOcupado();
  }
  await run(
    "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, '', ?)",
    [candidate, email, nomeEstudio, googleSub ?? ""],
  );
  await seedTenant(candidate, nomeEstudio);
  return { tenant: candidate, created: true };
}

authRoutes.post("/api/auth/cadastro", async (c) => {
  // Conta antes de tudo, numa instrução só: rajada em paralelo não passa.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; nome_estudio?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nomeEstudio = String(body?.nome_estudio ?? body?.nome ?? "").trim();
  if (!EMAIL_RE.test(email) || email.length > 200) return c.json({ error: "E-mail inválido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa de pelo menos 6 caracteres." }, 400);
  if (senha.length > 200) return c.json({ error: "Senha longa demais." }, 400);
  if (nomeEstudio.length < 2) return c.json({ error: "Informe o nome do personal." }, 400);
  if (nomeEstudio.length > 120) return c.json({ error: "Nome do personal longo demais." }, 400);
  const dupe = await get<{ email: string }>(
    "SELECT email FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (dupe) return c.json({ error: "Este e-mail já tem conta." }, 409);
  let tenant: string;
  try {
    ({ tenant } = await findOrCreateTenantForEmail(email, nomeEstudio));
  } catch (err) {
    if (err instanceof EnderecoOcupado) return c.json({ error: "Este endereço já está em uso — tente de novo." }, 409);
    throw err;
  }
  const senhaHash = await hashPin(senha);
  await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [senhaHash, email]);
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email) || !senha) return c.json({ error: "E-mail ou senha inválidos." }, 400);
  const chaveConta = `senha:${email}`;
  // Conta a tentativa ANTES de conferir a senha (core/limite.ts `tentar`).
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ tenant_id: string; senha_hash: string }>(
    "SELECT tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (!conta || !conta.senha_hash || !(await verifyPin(senha, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  await limparTentativas(chaveConta);
  if (hashLegado(conta.senha_hash)) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [await hashPin(senha), email]);
  }
  const token = await issueToken(conta.tenant_id);
  return c.json({ ok: true, token, tenant: conta.tenant_id });
});

authRoutes.post("/api/auth/google", async (c) => {
  const clientId = (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) {
    return c.json({ error: "O login com Google ainda não foi configurado — entre com e-mail e senha." }, 503);
  }
  const body = await c.req.json().catch(() => null) as { id_token?: string; nome_estudio?: string } | null;
  const claims = await verificarIdTokenGoogle(clientId, String(body?.id_token ?? ""));
  if (!claims) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
  // Conta já ligada a este Google: entra.
  const porSub = await get<{ tenant_id: string; email: string }>(
    "SELECT tenant_id, email FROM tenant_contas WHERE google_sub = ? AND google_sub <> ''", [claims.sub],
  );
  if (porSub) {
    // O código antigo gravava o google_sub de um token sem assinatura: um
    // invasor pode ter plantado o id do Google DELE na conta de outra pessoa.
    // Então o e-mail confirmado pelo Google tem de ser o e-mail da conta.
    if (porSub.email.trim().toLowerCase() !== claims.email.trim().toLowerCase()) {
      return c.json({ error: "Esta conta Google não é a desta conta. Entre com e-mail e senha ou fale com o suporte." }, 409);
    }
    const token = await issueToken(porSub.tenant_id);
    return c.json({ ok: true, token, tenant: porSub.tenant_id });
  }
  // O cadastro não confirma o e-mail: alguém pode ter criado uma conta com
  // senha usando o e-mail de outra pessoa. Ligar o Google a essa conta
  // entregaria os dados da vítima a quem sabe a senha. Então, com senha (ou
  // com outro Google), não liga nem entra: pede para entrar com a senha.
  const porEmail = await get<{ tenant_id: string; senha_hash: string; google_sub: string | null }>(
    "SELECT tenant_id, senha_hash, google_sub FROM tenant_contas WHERE email = ?", [claims.email],
  );
  if (porEmail) {
    if (porEmail.senha_hash || (porEmail.google_sub ?? "") !== "") {
      return c.json({ error: "Já existe uma conta com este e-mail. Entre com e-mail e senha." }, 409);
    }
    // Conta antiga sem senha nem Google (criada pelo Access): o Google, que
    // confirmou o e-mail, é o único jeito de entrar.
    await run("UPDATE tenant_contas SET google_sub = ? WHERE email = ? AND senha_hash = '' AND COALESCE(google_sub, '') = ''", [claims.sub, claims.email]);
    const token = await issueToken(porEmail.tenant_id);
    return c.json({ ok: true, token, tenant: porEmail.tenant_id });
  }
  // Primeira entrada pelo Google cria o personal: conta como cadastro.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const nomeEstudio = (String(body?.nome_estudio ?? claims.nome ?? "").trim() || "Meu personal").slice(0, 120);
  let criado: { tenant: string; created: boolean };
  try {
    criado = await findOrCreateTenantForEmail(claims.email, nomeEstudio, claims.sub);
  } catch (err) {
    if (err instanceof EnderecoOcupado) return c.json({ error: "Este endereço já está em uso — tente de novo." }, 409);
    throw err;
  }
  const token = await issueToken(criado.tenant);
  return c.json({ ok: true, token, tenant: criado.tenant, created: criado.created }, criado.created ? 201 : 200);
});

/**
 * Troca o endereço (slug) do personal. Uma vez só, e antes do plano pago:
 * depois disso o endereço já está em cartão, anúncio e na conta do
 * thelinkpays, e quem troca é o suporte. Move TODAS as tabelas do tenant,
 * inclusive plano, uso do mês e configurações.
 *
 * Endereço em uso (qualquer linha em qualquer tabela, inclusive de um
 * personal antigo sem linha em `tenants`, ou um endereço que já foi de
 * alguém, em `slugs_antigos`) é 409. O endereço que sai fica em
 * `slugs_antigos` para sempre: ninguém mais pega, e as rotas públicas
 * nele respondem 404. Nada do endereço de destino
 * é apagado: não existe linha "solta" que possa ser jogada fora, porque as
 * rotas públicas não criam nada para um personal que não existe.
 */
authRoutes.post("/api/auth/slug", async (c) => {
  const owner = await requireOwner(c as never);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const tenant = owner.tenant;
  const body = await c.req.json().catch(() => null) as { slug?: string } | null;
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  // Só o formato que o cadastro gera (sem `_`, sem hífen duplo): nada de
  // `orf_a` ao lado de `orf-a`, quase igual ao endereço de outro personal.
  if (!isValidTenantSlug(slug) || slugifyTenant(slug) !== slug) return c.json({ error: "Slug inválido. Use letras minúsculas, números e hífen." }, 400);
  if (slug === tenant) return c.json({ error: "Este já é o endereço do personal." }, 400);
  const atual = await get<{ slug_trocado_em: string }>(
    "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (!atual || atual.slug_trocado_em) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  // Confere o plano no thelinkpays antes: quem pagou e ainda não voltou ao
  // painel tem a linha local `gratis`, e trocaria o endereço com o pago.
  await sincronizarPlano(tenant, true);
  if ((await getPlano(tenant)).plano === "pago") {
    return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
  }
  if (await slugEmUso(slug)) return c.json({ error: "Este endereço já está em uso." }, 409);
  // Trava a troca numa instrução só: dois pedidos ao mesmo tempo não passam
  // os dois pela conferência de slug_trocado_em.
  let trava: { changes?: number };
  try {
    trava = await run(
      "UPDATE tenants SET tenant_id = ?, slug_trocado_em = datetime('now') WHERE tenant_id = ? AND slug_trocado_em = ''",
      [slug, tenant],
    );
  } catch {
    // tenants.tenant_id é a chave: outro pedido criou o destino agora há pouco.
    return c.json({ error: "Este endereço já está em uso." }, 409);
  }
  if (!trava.changes) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  for (const table of TABELAS_DO_TENANT) {
    await run(`UPDATE ${table} SET tenant_id = ? WHERE tenant_id = ?`, [slug, tenant]);
  }
  // O endereço antigo fica reservado para sempre, apontando para o novo.
  await run("INSERT OR IGNORE INTO slugs_antigos (slug, tenant_id) VALUES (?, ?)", [tenant, slug]);
  await run("UPDATE slugs_antigos SET tenant_id = ? WHERE tenant_id = ?", [slug, tenant]);
  const token = await issueToken(slug);
  return c.json({ ok: true, tenant: slug, token });
});

authRoutes.get("/api/auth/me", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({ tenant, shopName: nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});
