/**
 * Estrutura do client pós-onda 3: telas decompostas + primitivas.
 * Não renderiza JSX (suite Node); valida arquivos e exports públicos.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)));

const TELAS = [
  "hoje-view",
  "agenda-view",
  "alunos-view",
  "treinos-view",
  "pacotes-view",
  "avaliacoes-view",
  "caixa-view",
  "lembretes-view",
  "messages-view",
  "settings-view",
] as const;

const EXPORTS: Record<string, string> = {
  "hoje-view": "HojeView",
  "agenda-view": "AgendaView",
  "alunos-view": "AlunosView",
  "treinos-view": "TreinosView",
  "pacotes-view": "PacotesView",
  "avaliacoes-view": "AvaliacoesView",
  "caixa-view": "CaixaView",
  "lembretes-view": "LembretesView",
  "messages-view": "MessagesView",
  "settings-view": "SettingsView",
};

const PRIMITIVAS = [
  "ui/empty-state.tsx",
  "ui/page-skeleton.tsx",
  "ui/state-error.tsx",
  "ui/screen-header.tsx",
  "ui/feedback.tsx",
  "ui/status-pill.tsx",
  "bottom-nav.tsx",
  "more-sheet.tsx",
  "nav-types.ts",
  "login-view.tsx",
];

describe("client structure (onda 3)", () => {
  it("tem um componente por tela em components/", () => {
    for (const name of TELAS) {
      const path = join(root, "components", `${name}.tsx`);
      assert.ok(existsSync(path), `falta ${name}.tsx`);
      const src = readFileSync(path, "utf8");
      assert.match(src, new RegExp(`export function ${EXPORTS[name]}`));
      assert.match(src, /EmptyState|ScreenHeader|LoadState|PageSkeleton|StateError/);
    }
  });

  it("tem primitivas compartilhadas e navegação Mais", () => {
    for (const rel of PRIMITIVAS) {
      assert.ok(existsSync(join(root, "components", rel)), `falta ${rel}`);
    }
    const nav = readFileSync(join(root, "components", "nav-types.ts"), "utf8");
    for (const id of ["hoje", "agenda", "alunos", "treinos", "pacotes", "avaliacoes", "caixa", "lembretes", "mensagens", "ajustes"]) {
      assert.match(nav, new RegExp(`"${id}"`));
    }
    const more = readFileSync(join(root, "components", "more-sheet.tsx"), "utf8");
    assert.match(more, /TODAS_TELAS/);
    assert.match(more, /Todos os módulos/);
  });

  it("app.tsx é casca de navegação, não implementa telas monolíticas", () => {
    const app = readFileSync(join(root, "app.tsx"), "utf8");
    assert.match(app, /HojeView/);
    assert.match(app, /AgendaView/);
    assert.match(app, /TreinosView/);
    assert.match(app, /PacotesView/);
    assert.match(app, /AvaliacoesView/);
    assert.match(app, /LembretesView/);
    assert.match(app, /MoreSheet/);
    assert.match(app, /BottomNav/);
    assert.doesNotMatch(app, /function Hoje\b/);
    assert.doesNotMatch(app, /function AgendaTab\b/);
    assert.doesNotMatch(app, /function AlunosTab\b/);
    assert.doesNotMatch(app, /function CaixaTab\b/);
    assert.ok(app.split("\n").length < 200, "app.tsx deve permanecer fino");
  });

  it("login tem marca, conta/PIN e recuperação; landing usa dados do negócio", () => {
    const login = readFileSync(join(root, "components", "login-view.tsx"), "utf8");
    assert.match(login, /brand-mark/);
    assert.match(login, /Esqueceu a senha/);
    assert.match(login, /Entrar com PIN|modo === "pin"/);
    assert.match(login, /\/api\/public\/loja/);

    const landing = readFileSync(join(root, "public", "landing.tsx"), "utf8");
    assert.match(landing, /landing-hero/);
    assert.match(landing, /endereco/);
    assert.match(landing, /horarios/);
    assert.doesNotMatch(landing, /plataforma|micro SaaS|CRM|dashboard|sistema de gestão/i);
  });
});
