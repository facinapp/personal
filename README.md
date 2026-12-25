# facin personal

Agenda e gestão para personal trainers: agenda pública de treinos (sem login
para o aluno), ficha do aluno, pacotes de aulas, avaliação física, caixa,
lembretes por WhatsApp e o plano pago vendido no thelinkpays.

Roda num Cloudflare Worker (`src/server/`, Hono + D1) com o painel em Preact
(`src/client/`), veja `wrangler.toml`. O antigo Studio OS em Express, que
estava neste repositório como código morto, foi removido, junto com a
documentação dele.

## Desenvolvimento

```sh
npm ci
npm test          # node --test com SQLite em memória, contra o schema.sql real
npx vite build    # painel e agenda pública em dist/
```

Bancos novos: `src/server/schema.sql`. Bancos que já existem: as migrações de
`src/server/migrations/`, em ordem.

## License

MIT

## Plano pago pelo thelinkpays

O plano pago deste app é vendido como assinatura no [thelinkpays](https://thelinkpays.com).
O app conta o uso no plano grátis e, quando o dono quer mais, o botão
"Assinar o plano pago" abre o checkout no thelinkpays. Ao voltar, o app
confere o plano e libera o pago.

- `THELINKPAYS_URL` fica em `wrangler.toml` (`[vars]`).
- `THELINKPAYS_SECRET` (chave `tlp_sk_…`) é segredo do Worker: no painel da
  Cloudflare, em Settings › Variables and secrets, tipo Secret. A chave sai do
  Studio do thelinkpays, em Apps, e aparece uma vez só.
- Sem a chave, o app segue como antes (ativação manual pelo suporte).
- Publicação: cada merge no branch principal publica pelo Workers Builds.

## Segurança

O que o Worker garante, para que um personal que se cadastra nunca alcance os dados de outro:

- **Painel só com token do próprio personal.** Toda rota do dono exige o token assinado com o segredo do tenant (`owner_auth.jwt_secret`), com o tenant no token. Não existe modo piloto aberto, Cloudflare Access nem PIN/segredo global (`FACIN_OWNER_PIN`, `FACIN_JWT_SECRET`, `CF_ACCESS_*` foram removidos).
- **PIN.** PIN novo tem de 6 a 8 dígitos (os antigos de 4 continuam entrando). Sem login, `/api/owner/setup` só funciona com o header `x-facin-suporte` igual a `FACIN_SUPORTE_TOKEN`, para o piloto `default` ou um personal antigo sem conta; sem o segredo, 404. Logado, o personal cria ou troca o PIN em Ajustes › PIN do painel (`POST /api/owner/pin`): criar pede a senha da conta, trocar pede o PIN atual ou a senha, e o segredo do token gira (os outros aparelhos entram de novo).
- **Login com Google** confere o ID token no Google (`aud`, `iss`, `exp`, e-mail verificado). Sem `GOOGLE_CLIENT_ID`, a rota responde 503.
- **Limite de tentativas** (`core/limite.ts`, `tentar`): a tentativa é contada antes de conferir, numa instrução só, então pedidos em paralelo não passam; cada bloqueio seguido dobra (até 24 h). PIN e senha: 5 por tenant/e-mail ou 20 por IP em 15 minutos; cadastro (e-mail ou Google): 5 por IP por hora; agendar pela agenda pública: 30 por hora por IP e personal, contados só depois de o formulário passar; consultar, cancelar ou remarcar: 20 em 15 minutos por IP e personal (sem dobrar). PIN e senha também têm teto por dia (20 por conta, 100 por IP). PIN e senha usam PBKDF2 (o hash antigo é refeito no próximo login certo).
- **Endereço em uso** é qualquer slug com linha em `tenants` ou em qualquer tabela do tenant (personal antigo sem linha em `tenants` inclusive). Cadastro nunca recebe esse endereço nem o segredo dele, e a troca de endereço responde 409 sem apagar nada. Agenda pública de personal que não existe responde 404 antes de criar qualquer linha.
- **Google** entra só pela conta já ligada ao `google_sub`, e só se o e-mail confirmado pelo Google for o da conta (um id plantado pelo código antigo não entra). Um e-mail que já tem conta com senha não é ligado pelo Google (409: entre com e-mail e senha), porque o cadastro não confirma o e-mail.
- **Conta no thelinkpays** é `tenants.conta_id`, aleatória no cadastro e fixa: trocar o endereço leva a assinatura junto.
- **Plano pago** só vem do thelinkpays ou do suporte (`/api/suporte/plano` com `FACIN_SUPORTE_TOKEN`); o dono não marca o pago pelo painel.
- **Isolamento**: todo id que chega no pedido é conferido no tenant do pedido, e todo JOIN entre tabelas do tenant compara o `tenant_id`.
- **Dados de saúde do aluno** (observações, objetivo, avaliação física) nunca saem por rota pública. Consultar, cancelar e remarcar pedem o código do agendamento E o telefone (nada é listado só pelo telefone) e devolvem só data, hora, treino, personal e status. O agendamento público não toca a ficha de um aluno que já existe e nunca gasta crédito de pacote: o personal desconta o crédito no painel ("Usar crédito do pacote"). Excluir o aluno apaga também as observações dos agendamentos dele.
- **Pix por personal**: cada personal cadastra a própria chave em Configurações. `FACIN_PIX_*` e `FACIN_SHOP_NAME` do Worker só valem para o piloto `default`.
- **Código do agendamento** (`AGD-N-XXXXXX`): número de um contador único e atômico mais 6 caracteres aleatórios (30 bits). A agenda pública só aceita o código novo; um código antigo (`AGD-N`) manda o aluno falar com o personal, que segue vendo e mexendo nele no painel.
- **Corridas**: agendar e remarcar gravam só se o horário continua livre, na mesma instrução; usar o pacote, cancelar e mudar o status passam uma vez só (toque duplo não gasta nem devolve crédito duas vezes).
- **Troca de endereço** uma vez só, antes do plano pago, levando todas as tabelas do tenant. O endereço que sai fica reservado para sempre (`slugs_antigos`): ninguém mais pega, e a agenda nele responde 404 com o endereço novo.

Bancos que já existem precisam da migração `src/server/migrations/005-seguranca.sql` antes do deploy:

```sh
npx wrangler d1 execute db-personal --remote --file src/server/migrations/005-seguranca.sql
```

A 005 também cria a linha em `tenants` (e a `conta_id`) para todo personal antigo que só tinha `owner_auth` ou dados. Rode uma vez só: os `ALTER TABLE` falham na segunda.

O núcleo comum (`src/server/core/`) é igual nos apps facin; não edite aqui (veja `src/server/core/README.md`).
