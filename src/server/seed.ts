/**
 * Seed do piloto personal — dados de exemplo em PT-BR, sem dado real.
 *
 * Um profissional (o dono), tipos de treino um a um, pacotes de aulas e
 * alunos com objetivo. O seed só insere quando a tabela está vazia no D1
 * inteiro (piloto) ou quando o tenant novo não tem profissionais
 * (seedTenant, cadastro). Sample data must never fail a request.
 */
import { get, query, run } from "./db.ts";

/** [id, name, email, title, color, comissao_percent] */
const PROFISSIONAIS: ReadonlyArray<readonly [number, string, string, string, string, number]> = [
  [1, "Lucas Mendes", "", "Personal trainer", "#12663D", 0],
];

/** [id, name, description, duration, price, color, category] */
const TREINOS: ReadonlyArray<readonly [number, string, string, number, number, string, string]> = [
  [1, "Treino", "Treino individual de 60 minutos com o personal.", 60, 80, "#12663D", "treino"],
  [2, "Aula experimental", "Primeira sessão de 45 minutos para conhecer o método.", 45, 80, "#0D4F2F", "experimental"],
];

/** [id, name, email, phone, objetivo, observacoes] */
const ALUNOS: ReadonlyArray<readonly [number, string, string, string, string, string]> = [
  [1, "Ana Souza", "", "81999112233", "Perder peso", "Dor no joelho esquerdo em agachamento profundo."],
  [2, "Bruno Almeida", "", "81988223344", "Ganhar massa", "Treina de manhã; evita exercícios de ombro acima da cabeça."],
  [3, "Carla Mendes", "", "81977334455", "Condicionamento", ""],
];

/** [id, nome, aulas_inclusas, preco, validade_dias, ativo] */
const PACOTES: ReadonlyArray<readonly [number, string, number, number, number, number]> = [
  [1, "Aula avulsa", 1, 80, 7, 1],
  [2, "Mensal 8 aulas", 8, 520, 30, 1],
  [3, "Mensal 12 aulas", 12, 690, 30, 1],
  [4, "Trimestral 36 aulas", 36, 1800, 90, 1],
];

async function seedIfEmpty(
  table: string,
  cols: string[],
  rows: ReadonlyArray<readonly unknown[]>,
): Promise<void> {
  const row = await get<{ count: number }>(`SELECT COUNT(*) as count FROM ${table}`);
  if ((row?.count ?? 0) > 0) return;
  const placeholders = cols.map(() => "?").join(", ");
  for (const values of rows) {
    await run(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`, [...values]);
  }
}

export async function ensureSeeded(): Promise<void> {
  try {
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_prefix', 'AGD')");
    await seedIfEmpty("professores", ["id", "name", "email", "title", "color", "comissao_percent"], PROFISSIONAIS);
    await seedIfEmpty("aulas", ["id", "name", "description", "duration", "price", "color", "category"], TREINOS);
    await seedIfEmpty(
      "alunos",
      ["id", "name", "email", "phone", "objetivo", "observacoes"],
      ALUNOS,
    );
    await seedIfEmpty("pacotes", ["id", "nome", "aulas_inclusas", "preco", "validade_dias", "ativo"], PACOTES);
  } catch {
    // Sample data must never fail a request; retry on the next one.
  }
}

/**
 * Seed de um tenant novo (cadastro): os mesmos treinos, pacotes e o
 * profissional de exemplo do piloto, com o tenant_id do novo tenant.
 * Grava o nome real nas configurações para a vitrine pública.
 * Idempotente: se o tenant já tem profissionais, só garante o nome.
 */
export async function seedTenant(tenant: string, nomePersonal = ""): Promise<void> {
  const nomeRow = await get<{ nome: string }>(
    "SELECT nome FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  const nome = (nomePersonal || nomeRow?.nome || "").trim();
  if (nome) {
    await run(
      `INSERT INTO configuracoes (tenant_id, nome) VALUES (?, ?)
       ON CONFLICT(tenant_id) DO UPDATE SET nome = CASE
         WHEN configuracoes.nome = '' OR configuracoes.nome IS NULL THEN excluded.nome
         ELSE configuracoes.nome
       END`,
      [tenant, nome],
    ).catch(() => null);
  }
  const existing = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM professores WHERE tenant_id = ?", [tenant],
  );
  if ((existing?.count ?? 0) > 0) return;
  for (const [, name, email, title, color, comissao] of PROFISSIONAIS) {
    await run(
      "INSERT INTO professores (tenant_id, name, email, title, color, comissao_percent) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, name, email, title, color, comissao],
    );
  }
  for (const [, name, description, duration, price, color, category] of TREINOS) {
    await run(
      "INSERT INTO aulas (tenant_id, name, description, duration, price, color, category) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, description, duration, price, color, category],
    );
  }
  for (const [, nomePacote, aulasInclusas, preco, validadeDias, ativo] of PACOTES) {
    await run(
      "INSERT INTO pacotes (tenant_id, nome, aulas_inclusas, preco, validade_dias, ativo) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, nomePacote, aulasInclusas, preco, validadeDias, ativo],
    );
  }
  await run(
    "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')",
    [tenant, nome],
  );
}

export async function listProfessores(tenant: string): Promise<unknown[]> {
  return query("SELECT * FROM professores WHERE tenant_id = ? ORDER BY name", [tenant]);
}
