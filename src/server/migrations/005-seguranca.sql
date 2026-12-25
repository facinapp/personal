-- 005 (personal): segurança antes da venda no thelinkpays (24/12/2026).
-- Aplicar ANTES do deploy com
--   wrangler d1 execute db-personal --remote --file src/server/migrations/005-seguranca.sql
--
-- Para bancos NOVOS, src/server/schema.sql já cria tudo.
--
-- O que muda:
--  - Pix por personal (antes vinha de FACIN_PIX_* do Worker, igual para
--    todos). O tenant piloto `default` continua com o Pix do Worker até
--    cadastrar o próprio; os outros personais cadastram o deles em Ajustes.
--  - Troca de endereço registrada (só uma vez, antes do plano pago).
--  - Tabela de tentativas para o limite de login, cadastro e rotas públicas.
--  - Conta no thelinkpays por personal (tenants.conta_id). Os personais que
--    já existem ficam com o próprio slug, que é a conta que já usam lá.
--  - Endereços antigos reservados (slugs_antigos): depois de uma troca,
--    ninguém mais pega o endereço que saiu.
--  - Linha em `tenants` para todo personal antigo que não tem (criado pelo
--    setup de PIN ou pelo modo piloto, antes do cadastro). Sem ela, o
--    endereço dele parecia livre e as rotas públicas dele respondem 404.
--
-- Não é para rodar duas vezes: os ALTER TABLE falham com "duplicate column"
-- e o --file para no primeiro erro. Se falhar no meio, rode as instruções
-- que faltam uma a uma com --command.
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
ALTER TABLE tenants ADD COLUMN conta_id TEXT NOT NULL DEFAULT '';
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT tenant_id, '', '' FROM owner_auth WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM tenant_contas WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM alunos WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM agendamentos WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
UPDATE tenants SET conta_id = tenant_id WHERE conta_id = '';
CREATE TABLE IF NOT EXISTS slugs_antigos (slug TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
