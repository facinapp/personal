/**
 * Rotas do dono — painel, PIN, agendamentos, alunos, pacotes,
 * avaliação física e caixa.
 *
 * O PIN (setup/login/status) é público por necessidade; o resto passa
 * pela guarda do index.ts e exige o token do dono do próprio tenant.
 * O login por PIN tem limite de tentativas por tenant e por IP.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner, requireOwnerStrict, setupOwnerPin, loginOwnerPin, ownerHasPin, definirPinDoDono } from "../lib/auth.ts";
import { autorizado as suporteAutorizado } from "./suporte.ts";
import { LIMITE_CONTA, LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio } from "../core/limite.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";
import { createBooking, cancelBooking, devolverCreditoPacote, usarCreditoPacote } from "../lib/create-booking.ts";
import {
  getBooking, listBookingsForDate, caixaDoDia, resumoDoDia,
  canTransition, calcularComissao, frequenciaDoMes,
} from "../lib/bookings.ts";
import { carregarAgendamentoFila, gerarFilaParaAgendamento, cancelarFilaPendente } from "../lib/lembretes.ts";
import { ensureSeeded } from "../seed.ts";
import { isValidDateBR } from "../../shared/format.ts";
import { mesDe } from "../lib/retencao.ts";
import { estadoPlano, recursoLiberado, registrarTreinoConcluido, MSG_RECURSO_PAGO } from "../lib/plano.ts";
import { relatorioPeriodo, caixaPeriodo, validarPeriodo } from "../lib/relatorios.ts";

export const ownerRoutes = new Hono();

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

async function guard(c: Parameters<typeof requireOwner>[0]) {
  const owner = await requireOwner(c);
  if (!owner) return null;
  return owner;
}

/* ---------- PIN do dono ---------- */

/** Criar ou trocar o PIN logado: conta no limite do PIN antes de conferir a senha/PIN atual. */
async function trocarPin(c: Parameters<typeof ipDoPedido>[0] & { req: { json: () => Promise<unknown> } }, tenant: string) {
  const body = await c.req.json().catch(() => null) as { pin?: string; pin_novo?: string; pin_atual?: string; senha?: string } | null;
  const chaveConta = `pin:${tenant}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return { status: 429 as const, body: { error: mensagemBloqueio(espera) } };
  const result = await definirPinDoDono(tenant, {
    pin: String(body?.pin_novo ?? body?.pin ?? ""),
    pinAtual: typeof body?.pin_atual === "string" ? body.pin_atual : undefined,
    senha: typeof body?.senha === "string" ? body.senha : undefined,
  });
  if (!result.ok) return { status: result.status ?? 400, body: { error: result.error } };
  await limparTentativas(chaveConta);
  return { status: 200 as const, body: { ok: true, token: result.token, tenant } };
}

// Com o token do dono: cria o PIN (pede a senha da conta). Sem token: só o
// suporte (header x-facin-suporte = FACIN_SUPORTE_TOKEN) cria o primeiro PIN
// do piloto `default` ou de um personal antigo sem conta. Sem o segredo, 404.
ownerRoutes.post("/api/owner/setup", async (c) => {
  const owner = await requireOwner(c as never);
  if (owner) {
    const r = await trocarPin(c as never, owner.tenant);
    return c.json(r.body, r.status);
  }
  if (suporteAutorizado(c as never) !== "ok") return c.json({ error: "Não encontrado." }, 404);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const result = await setupOwnerPin(c, tenantId(c), String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  return c.json({ ok: true });
});

// Ajustes › PIN do painel: criar ou trocar, com o PIN atual ou a senha.
ownerRoutes.post("/api/owner/pin", async (c) => {
  const owner = await requireOwner(c as never);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  const r = await trocarPin(c as never, owner.tenant);
  return c.json(r.body, r.status);
});

ownerRoutes.post("/api/owner/login", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const chaveConta = `pin:${tenant}`;
  // Conta ANTES de conferir, numa instrução só (core/limite.ts `tentar`):
  // PINs em paralelo não passam do limite, e cada bloqueio seguido dobra.
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await loginOwnerPin(c, tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, 401);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

ownerRoutes.get("/api/owner/status", async (c) => {
  const tenant = tenantId(c);
  const hasPin = await ownerHasPin(c, tenant);
  return c.json({ tenant, hasPin });
});

ownerRoutes.get("/api/owner/me", async (c) => {
  const owner = await requireOwnerStrict(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  return c.json({ tenant: owner.tenant, iss: owner.iss ?? null });
});

/* ---------- Resumo e caixa ---------- */

ownerRoutes.get("/api/owner/resumo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const resumo = await resumoDoDia(tenant, data);
  const settings = await getSettings(tenant);
  return c.json({ ...resumo, shopName: nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});

ownerRoutes.get("/api/owner/caixa", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const caixa = await caixaDoDia(tenant, data);
  return c.json(caixa);
});

/* ---------- Plano, relatórios e fechamento por período ---------- */

ownerRoutes.get("/api/owner/plano", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const estado = await estadoPlano(tenant);
  return c.json({ ...estado, suporte_whatsapp: (c.env?.FACIN_SUPORTE_WHATSAPP as string) || "" });
});

ownerRoutes.get("/api/owner/relatorios", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  if (!(await recursoLiberado(tenant, "relatorios"))) {
    return c.json({ codigo: "recurso_pago", error: MSG_RECURSO_PAGO }, 403);
  }
  const inicio = c.req.query("inicio") ?? "";
  const fim = c.req.query("fim") ?? "";
  const erro = validarPeriodo(inicio, fim);
  if (erro) return c.json({ error: erro }, 400);
  return c.json(await relatorioPeriodo(tenant, inicio, fim));
});

ownerRoutes.get("/api/owner/caixa/periodo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  if (!(await recursoLiberado(tenant, "caixa_periodo"))) {
    return c.json({ codigo: "recurso_pago", error: MSG_RECURSO_PAGO }, 403);
  }
  const inicio = c.req.query("inicio") ?? "";
  const fim = c.req.query("fim") ?? "";
  const erro = validarPeriodo(inicio, fim);
  if (erro) return c.json({ error: erro }, 400);
  return c.json(await caixaPeriodo(tenant, inicio, fim));
});

/* ---------- Agendamentos ---------- */

ownerRoutes.get("/api/owner/agendamentos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data");
  const status = c.req.query("status");
  const alunoId = Number(c.req.query("aluno_id") ?? 0);
  let rows;
  if (data) {
    rows = await listBookingsForDate(tenant, data);
  } else if (alunoId > 0) {
    rows = await query(
      `SELECT b.*, c.name as aluno_name, c.phone as aluno_phone, s.name as aula_name, st.name as professor_name
       FROM agendamentos b LEFT JOIN alunos c ON c.id = b.aluno_id AND c.tenant_id = b.tenant_id
       LEFT JOIN aulas s ON s.id = b.aula_id AND s.tenant_id = b.tenant_id LEFT JOIN professores st ON st.id = b.professor_id AND st.tenant_id = b.tenant_id
       WHERE b.tenant_id = ? AND b.aluno_id = ? ORDER BY b.scheduled_date DESC, b.start_time DESC`,
      [tenant, alunoId],
    );
  } else {
    rows = await query(
      `SELECT b.*, c.name as aluno_name, c.phone as aluno_phone, s.name as aula_name, st.name as professor_name
       FROM agendamentos b LEFT JOIN alunos c ON c.id = b.aluno_id AND c.tenant_id = b.tenant_id
       LEFT JOIN aulas s ON s.id = b.aula_id AND s.tenant_id = b.tenant_id LEFT JOIN professores st ON st.id = b.professor_id AND st.tenant_id = b.tenant_id
       WHERE b.tenant_id = ? ORDER BY b.scheduled_date DESC, b.start_time DESC LIMIT 200`,
      [tenant],
    );
  }
  if (status) rows = rows.filter((r: { status: string }) => r.status === status);
  return c.json({ agendamentos: rows });
});

ownerRoutes.get("/api/owner/agendamentos/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const booking = await getBooking(tenant, Number(c.req.param("id")));
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  return c.json(booking);
});

ownerRoutes.post("/api/owner/agendamentos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; email?: string; aula_id?: number;
    professor_id?: number; data?: string; hora?: string; observacoes?: string;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const result = await createBooking(
    {
      tenant,
      nome: body.nome ?? "",
      telefone: body.telefone ?? "",
      email: body.email ?? "",
      aulaId: Number(body.aula_id ?? 0),
      professorId: Number(body.professor_id ?? 0),
      data: String(body.data ?? ""),
      hora: String(body.hora ?? ""),
      observacoes: body.observacoes ?? "",
      termoAceito: true,
      origem: "painel",
    },
    (c.env ?? {}) as Record<string, unknown>,
  );
  if (!result.ok) return c.json({ error: result.error, codigo: result.codigo }, result.codigo ? 403 : 400);
  const settings = await getSettings(tenant);
  const shopName = nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const apt = await carregarAgendamentoFila(tenant, result.bookingId!);
  if (apt) await gerarFilaParaAgendamento(tenant, shopName, apt, settings.lembrete_janelas);
  return c.json({ ok: true, identifier: result.identifier }, 201);
});

ownerRoutes.patch("/api/owner/agendamentos/:id/status", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { status?: string; forma_pagamento?: string } | null;
  const to = String(body?.status ?? "");
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  if (!canTransition(booking.status, to)) {
    return c.json({ error: `Não dá para mudar de ${booking.status} para ${to}.` }, 400);
  }
  const settings = await getSettings(tenant);
  if (to === "concluido") {
    const forma = String(body?.forma_pagamento ?? "").trim();
    if (booking.credito_origem === "avulso" && booking.total > 0 && !forma) {
      return c.json({ error: "Informe a forma de pagamento para concluir." }, 400);
    }
    const professor = await get<{ comissao_percent: number }>(
      "SELECT comissao_percent FROM professores WHERE id = ? AND tenant_id = ?",
      [booking.professor_id, tenant],
    );
    const comissao = calcularComissao(booking.total, professor?.comissao_percent ?? 0);
    const mudou = await run(
      "UPDATE agendamentos SET status = 'concluido', forma_pagamento = ?, comissao_valor = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = ?",
      [forma || booking.forma_pagamento || "", comissao, id, tenant, booking.status],
    );
    if (!mudou.changes) return c.json({ error: "O treino mudou enquanto isso — abra de novo." }, 409);
    await cancelarFilaPendente(tenant, id);
    await registrarTreinoConcluido(tenant, booking.aluno_id, id);
  } else if (to === "cancelado") {
    if (!(await cancelBooking(tenant, id))) return c.json({ error: "O treino mudou enquanto isso — abra de novo." }, 409);
    await cancelarFilaPendente(tenant, id);
  } else if (to === "falta" || to === "falta_avisada") {
    // Só muda se o status ainda é o lido: dois toques não devolvem o crédito duas vezes.
    const mudou = await run(
      "UPDATE agendamentos SET status = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = ?",
      [to, id, tenant, booking.status],
    );
    if (!mudou.changes) return c.json({ error: "O treino mudou enquanto isso — abra de novo." }, 409);
    await cancelarFilaPendente(tenant, id);
    const consome = to === "falta" ? settings.falta_sem_aviso_consome : settings.falta_avisada_consome;
    if (booking.credito_origem === "pacote" && !consome) {
      await devolverCreditoPacote(tenant, booking.aluno_id, booking.pacote_aluno_id ?? 0);
    }
  } else {
    const mudou = await run(
      "UPDATE agendamentos SET status = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = ?",
      [to, id, tenant, booking.status],
    );
    if (!mudou.changes) return c.json({ error: "O treino mudou enquanto isso — abra de novo." }, 409);
  }
  const updated = await getBooking(tenant, id);
  return c.json({ ok: true, booking: updated });
});

ownerRoutes.post("/api/owner/agendamentos/:id/sinal-confirmado", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  if (booking.sinal_status !== "pendente") {
    return c.json({ error: "Este agendamento não tem sinal pendente." }, 400);
  }
  await run(
    "UPDATE agendamentos SET sinal_status = 'confirmado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [id, tenant],
  );
  return c.json({ ok: true });
});

// A agenda pública nunca gasta crédito de pacote (quem sabe o telefone de
// um aluno não usa o pacote dele). O personal desconta aqui.
ownerRoutes.post("/api/owner/agendamentos/:id/usar-pacote", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const result = await usarCreditoPacote(tenant, id);
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ ok: true, booking: await getBooking(tenant, id) });
});

/* ---------- Cadastros ---------- */

type AntesDeCriar = (tenant: string) => Promise<{ error: string; codigo: string } | null>;

function crud(
  table: string, cols: string[], required: string[], defaults: Record<string, unknown> = {},
  antesDeCriar?: AntesDeCriar,
) {
  const r = new Hono();
  r.get("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    await ensureSeeded();
    const tenant = tenantId(c);
    const rows = await query(`SELECT * FROM ${table} WHERE tenant_id = ? ORDER BY id`, [tenant]);
    return c.json({ [table]: rows });
  });
  r.post("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    for (const col of required) {
      if (body[col] === undefined || body[col] === null || String(body[col]).trim() === "") {
        return c.json({ error: `Informe ${col}.` }, 400);
      }
    }
    const barrado = antesDeCriar ? await antesDeCriar(tenant) : null;
    if (barrado) return c.json(barrado, 403);
    const values = cols.map((col) => body[col] ?? defaults[col] ?? null);
    const res = await run(
      `INSERT INTO ${table} (tenant_id, ${cols.join(", ")}) VALUES (?, ${cols.map(() => "?").join(", ")})`,
      [tenant, ...values],
    );
    return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
  });
  r.put("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    const sets = cols.filter((col) => body[col] !== undefined).map((col) => `${col} = ?`);
    if (sets.length === 0) return c.json({ error: "Nada para atualizar." }, 400);
    const values = cols.filter((col) => body[col] !== undefined).map((col) => body[col]);
    await run(
      `UPDATE ${table} SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
      [...values, Number(c.req.param("id")), tenant],
    );
    return c.json({ ok: true });
  });
  r.delete("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    if (table === "alunos") {
      // Excluir o aluno apaga a ficha, as avaliações e os pacotes (cascata);
      // as observações dele nos agendamentos (lesões, saúde) também saem.
      const alunoId = Number(c.req.param("id"));
      await run("UPDATE agendamentos SET observacoes = '' WHERE aluno_id = ? AND tenant_id = ?", [alunoId, tenant]);
      // Os treinos ainda abertos são cancelados (não ocupam mais o horário) e
      // a fila de lembretes dele sai inteira: a mensagem leva o nome do aluno.
      await run(
        "UPDATE agendamentos SET status = 'cancelado', updated_at = datetime('now') WHERE aluno_id = ? AND tenant_id = ? AND status IN ('agendado', 'confirmado')",
        [alunoId, tenant],
      );
      await run(
        "DELETE FROM lembretes_fila WHERE tenant_id = ? AND agendamento_id IN (SELECT id FROM agendamentos WHERE aluno_id = ? AND tenant_id = ?)",
        [tenant, alunoId, tenant],
      );
    }
    await run(`DELETE FROM ${table} WHERE id = ? AND tenant_id = ?`, [Number(c.req.param("id")), tenant]);
    return c.json({ ok: true });
  });
  return r;
}

ownerRoutes.route("/api/owner/alunos", crud("alunos", ["name", "email", "phone", "objetivo", "observacoes", "nao_receber_whatsapp"], ["name", "phone"], { email: "", objetivo: "", observacoes: "", nao_receber_whatsapp: 0 }));
async function limiteProfissionais(tenant: string) {
  const estado = await estadoPlano(tenant);
  const row = await get<{ n: number }>("SELECT COUNT(*) as n FROM professores WHERE tenant_id = ?", [tenant]);
  if (Number(row?.n ?? 0) < estado.limite_profissionais) return null;
  return {
    codigo: "recurso_pago",
    error: estado.plano === "pago"
      ? "Você já usa todos os personais do seu plano. Peça um usuário extra ao suporte do facin."
      : "O segundo personal no painel faz parte do Personal Pro. Peça a ativação ao suporte do facin.",
  };
}

ownerRoutes.route("/api/owner/professores", crud("professores", ["name", "email", "title", "color", "comissao_percent"], ["name"], { email: "", title: "", color: "#12663D", comissao_percent: 0 }, limiteProfissionais));
ownerRoutes.route("/api/owner/aulas", crud("aulas", ["name", "description", "duration", "price", "color", "category"], ["name"], { description: "", color: "#12663D", category: "treino", duration: 60, price: 80 }));
ownerRoutes.route("/api/owner/pacotes", crud("pacotes", ["nome", "aulas_inclusas", "preco", "validade_dias", "ativo"], ["nome"], { preco: 0, validade_dias: 30, ativo: 1 }));

/* ---------- Pacotes do aluno ---------- */

ownerRoutes.post("/api/owner/alunos/:id/pacote", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const alunoId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { pacote_id?: number; forma_pagamento?: string } | null;
  const pacoteId = Number(body?.pacote_id ?? 0);
  const forma = String(body?.forma_pagamento ?? "").trim();
  if (!Number.isInteger(pacoteId) || pacoteId <= 0) return c.json({ error: "Escolha o pacote." }, 400);
  if (!forma) return c.json({ error: "Informe a forma de pagamento." }, 400);
  const aluno = await get<{ id: number }>("SELECT id FROM alunos WHERE id = ? AND tenant_id = ?", [alunoId, tenant]);
  if (!aluno) return c.json({ error: "Aluno não encontrado." }, 404);
  const pacote = await get<{ id: number; aulas_inclusas: number; validade_dias: number }>(
    "SELECT id, aulas_inclusas, validade_dias FROM pacotes WHERE id = ? AND tenant_id = ?", [pacoteId, tenant],
  );
  if (!pacote) return c.json({ error: "Pacote não encontrado." }, 404);
  const hoje = todayISO();
  const valido = new Date(Date.now() + pacote.validade_dias * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await run(
    "INSERT INTO pacotes_alunos (tenant_id, aluno_id, pacote_id, creditos_restantes, comprado_em, valido_ate, forma_pagamento) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [tenant, alunoId, pacoteId, pacote.aulas_inclusas, hoje, valido, forma],
  );
  return c.json({ ok: true }, 201);
});

ownerRoutes.get("/api/owner/alunos/:id/pacotes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const rows = await query(
    `SELECT pa.*, p.nome as pacote_nome FROM pacotes_alunos pa
     LEFT JOIN pacotes p ON p.id = pa.pacote_id AND p.tenant_id = pa.tenant_id
     WHERE pa.tenant_id = ? AND pa.aluno_id = ? ORDER BY pa.comprado_em DESC`,
    [tenant, Number(c.req.param("id"))],
  );
  return c.json({ pacotes: rows });
});

/* ---------- Avaliação física e frequência ---------- */

ownerRoutes.get("/api/owner/alunos/:id/avaliacoes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const alunoId = Number(c.req.param("id"));
  const rows = await query(
    `SELECT * FROM avaliacoes_fisicas WHERE tenant_id = ? AND aluno_id = ? ORDER BY data DESC, id DESC`,
    [tenant, alunoId],
  );
  return c.json({ avaliacoes: rows });
});

ownerRoutes.post("/api/owner/alunos/:id/avaliacoes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const alunoId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as {
    data?: string; peso?: number; altura?: number;
    cintura?: number; quadril?: number; braco?: number; coxa?: number;
  } | null;
  const data = String(body?.data ?? "");
  if (!isValidDateBR(data)) return c.json({ error: "Data inválida." }, 400);
  const aluno = await get<{ id: number }>("SELECT id FROM alunos WHERE id = ? AND tenant_id = ?", [alunoId, tenant]);
  if (!aluno) return c.json({ error: "Aluno não encontrado." }, 404);
  const peso = Number(body?.peso ?? 0);
  const altura = Number(body?.altura ?? 0);
  const cintura = Number(body?.cintura ?? 0);
  const quadril = Number(body?.quadril ?? 0);
  const braco = Number(body?.braco ?? 0);
  const coxa = Number(body?.coxa ?? 0);
  if (!(peso >= 0) || !(altura >= 0)) return c.json({ error: "Peso e altura inválidos." }, 400);
  if ((cintura > 0 || quadril > 0 || braco > 0 || coxa > 0) && !(await recursoLiberado(tenant, "avaliacao_completa"))) {
    return c.json({
      codigo: "recurso_pago",
      error: "Cintura, quadril, braço e coxa fazem parte da avaliação completa do Personal Pro. No plano grátis você registra peso e altura.",
    }, 403);
  }
  const res = await run(
    `INSERT INTO avaliacoes_fisicas (tenant_id, aluno_id, data, peso, altura, cintura, quadril, braco, coxa)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [tenant, alunoId, data, peso, altura, cintura, quadril, braco, coxa],
  );
  return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
});

ownerRoutes.get("/api/owner/alunos/:id/frequencia", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const alunoId = Number(c.req.param("id"));
  const mes = c.req.query("mes") || mesDe(todayISO());
  if (!/^\d{4}-\d{2}$/.test(mes)) return c.json({ error: "Mês inválido (AAAA-MM)." }, 400);
  const freq = await frequenciaDoMes(tenant, alunoId, mes);
  return c.json({ mes, ...freq });
});

ownerRoutes.get("/api/owner/alunos/:id/ficha", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const alunoId = Number(c.req.param("id"));
  const aluno = await get("SELECT * FROM alunos WHERE id = ? AND tenant_id = ?", [alunoId, tenant]);
  if (!aluno) return c.json({ error: "Aluno não encontrado." }, 404);
  const treinos = await query(
    `SELECT b.*, s.name as aula_name, st.name as professor_name
     FROM agendamentos b
     LEFT JOIN aulas s ON s.id = b.aula_id AND s.tenant_id = b.tenant_id
     LEFT JOIN professores st ON st.id = b.professor_id AND st.tenant_id = b.tenant_id
     WHERE b.tenant_id = ? AND b.aluno_id = ?
     ORDER BY b.scheduled_date DESC, b.start_time DESC LIMIT 50`,
    [tenant, alunoId],
  );
  const pacotes = await query(
    `SELECT pa.*, p.nome as pacote_nome FROM pacotes_alunos pa
     LEFT JOIN pacotes p ON p.id = pa.pacote_id AND p.tenant_id = pa.tenant_id
     WHERE pa.tenant_id = ? AND pa.aluno_id = ? ORDER BY pa.comprado_em DESC`,
    [tenant, alunoId],
  );
  const avaliacoes = await query(
    `SELECT * FROM avaliacoes_fisicas WHERE tenant_id = ? AND aluno_id = ? ORDER BY data DESC, id DESC`,
    [tenant, alunoId],
  );
  const frequencia = await frequenciaDoMes(tenant, alunoId, mesDe(todayISO()));
  return c.json({ aluno, treinos, pacotes, avaliacoes, frequencia });
});

ownerRoutes.post("/api/owner/alunos/:id/opt-out", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const alunoId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { nao_receber_whatsapp?: boolean } | null;
  await run(
    "UPDATE alunos SET nao_receber_whatsapp = ? WHERE id = ? AND tenant_id = ?",
    [body?.nao_receber_whatsapp ? 1 : 0, alunoId, tenant],
  );
  return c.json({ ok: true });
});
