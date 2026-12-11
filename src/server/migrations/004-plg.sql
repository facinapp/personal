-- 004 (personal): camada de plano. Aplicar com
--   wrangler d1 execute db-personal --remote --file src/server/migrations/004-plg.sql
--
-- tenant_plano: plano do tenant (gratis | pago), ativado À MÃO pelo
-- suporte do facin. Sem gateway, sem Pix automático, sem webhook.
-- uso_mensal: um registro por (tenant, mês, aluno) que concluiu treino no
-- mês (America/Sao_Paulo). A métrica "alunos ativos" é a contagem desses
-- registros; a chave primária torna o incremento idempotente.
CREATE TABLE IF NOT EXISTS tenant_plano (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis' CHECK (plano IN ('gratis', 'pago')),
  ativado_em TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT 'manual',
  usuarios_extra INTEGER NOT NULL DEFAULT 0,
  carencia_mes TEXT NOT NULL DEFAULT '',
  carencia_inicio TEXT NOT NULL DEFAULT '',
  observacao TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS uso_mensal (
  tenant_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  aluno_id INTEGER NOT NULL,
  agendamento_id INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, mes, aluno_id)
);
CREATE INDEX IF NOT EXISTS idx_uso_mensal_tenant_mes ON uso_mensal(tenant_id, mes);
