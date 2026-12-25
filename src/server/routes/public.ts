/**
 * Rotas públicas — agendamento de treinos um a um, sem login.
 *
 * Tudo aqui é público por natureza: treinos, profissionais, horários,
 * pacotes e o agendamento em si. O tenant vem de `?tenant=` (vitrine) ou
 * do host. Nada aqui toca dado do dono.
 *
 * Consultar, cancelar e remarcar exigem o código do agendamento E o
 * telefone (nenhuma rota lista agendamentos só pelo telefone), com limite
 * por personal e IP (LIMITE_CONSULTA), e só com o código novo, que tem
 * final aleatório (`AGD-N-XXXXXX`); o antigo é recusado aqui. A resposta traz só código, data, hora, treino,
 * nome do personal e status. Nunca observações, objetivo, avaliação física,
 * valores, Pix, nome ou telefone do aluno.
 *
 * Agendar tem limite por IP e personal (LIMITE_PUBLICO), contado só
 * depois de o formulário passar, e teto de tamanho nos textos. Personal que não existe (sem linha em `tenants`, fora o
 * piloto `default`) responde 404 antes de criar qualquer linha.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { getSettings, horarioDoDia, isFolga, nomeDaLoja, pixDaLoja } from "../lib/settings.ts";
import { createBooking, cancelBooking, isPastDateTime } from "../lib/create-booking.ts";
import { getBookingByIdentifier, horarioOcupado, listBookingsForAluno, type BookingRow } from "../lib/bookings.ts";
import { carregarAgendamentoFila, gerarFilaParaAgendamento, limparFilaPendente, cancelarFilaPendente } from "../lib/lembretes.ts";
import { digitsOnly, isValidPhoneBR, isValidDateBR, isValidTimeBR, minutesToTime } from "../../shared/format.ts";
import { ensureSeeded } from "../seed.ts";
import { getPlano } from "../lib/plano.ts";
import { DEFAULT_TENANT } from "../lib/tenancy.ts";
import { LIMITE_PUBLICO, LIMITE_CONSULTA, ipDoPedido, tentar, mensagemBloqueio } from "../core/limite.ts";
import { codigoPublicoValido } from "../lib/identifiers.ts";

export const publicRoutes = new Hono();

/** O personal existe? O piloto `default` sempre; os outros, com linha em `tenants`. */
async function personalExiste(tenant: string): Promise<boolean> {
  if (tenant === DEFAULT_TENANT) return true;
  const row = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]);
  return Boolean(row);
}

// Agenda de um personal que não existe: 404 antes de ler plano, uso,
// thelinkpays ou criar aluno/agendamento. `auth-config` e `tenant` ficam de
// fora: só leem, e a tela de login usa os dois.
publicRoutes.use("/api/public/*", async (c, next) => {
  const path = c.req.path;
  if (path === "/api/public/auth-config" || path === "/api/public/tenant") return next();
  const tenant = tenantId(c);
  if (!(await personalExiste(tenant))) {
    // Endereço que já foi trocado: 404 também (nada é criado nele), com o
    // endereço novo para a tela mandar o aluno para lá.
    const antigo = await get<{ tenant_id: string }>("SELECT tenant_id FROM slugs_antigos WHERE slug = ?", [tenant]);
    if (antigo) return c.json({ error: "Este personal mudou de endereço.", endereco_novo: antigo.tenant_id }, 404);
    return c.json({ error: "Personal não encontrado." }, 404);
  }
  return next();
});

/** Consultar, cancelar e remarcar: por personal e IP (uma rajada numa agenda não trava as outras). */
async function limiteConsulta(c: Parameters<typeof ipDoPedido>[0], tenant: string): Promise<number> {
  return tentar([[`consulta:${tenant}:${ipDoPedido(c)}`, LIMITE_CONSULTA]]);
}

const MSG_CODIGO_ANTIGO = "Este código é de antes da agenda nova. Para consultar, cancelar ou remarcar, fale com o personal.";

/**
 * O código que a agenda pública aceita: só o novo, com o final aleatório
 * (`AGD-N-XXXXXX`). O antigo (`AGD-N`) é sequencial e adivinhável: o
 * personal ainda vê e mexe nele no painel, mas aqui ele é recusado.
 */
function conferirCodigo(codigo: string): string | null {
  if (!codigo) return "Informe o código do agendamento.";
  if (!codigoPublicoValido(codigo)) {
    return /^[A-Z]{1,10}-\d{1,12}$/.test(codigo) ? MSG_CODIGO_ANTIGO : "Código inválido. Confira o código do agendamento.";
  }
  return null;
}

/** Teto dos textos que o público grava (nome, e-mail, observações, objetivo). */
const TETO = { nome: 120, email: 200, observacoes: 1000, objetivo: 300 } as const;

/** Linha "Treino marcado com o facin": só no plano grátis. Só expõe um booleano. */
async function mostrarMarca(tenant: string): Promise<boolean> {
  const plano = await getPlano(tenant).catch(() => null);
  return plano?.plano !== "pago";
}

/** O que uma rota pública pode mostrar de um agendamento. */
function agendamentoPublico(r: BookingRow | null) {
  if (!r) return null;
  return {
    identifier: r.identifier,
    scheduled_date: r.scheduled_date,
    start_time: r.start_time,
    end_time: r.end_time,
    status: r.status,
    aula_name: r.aula_name ?? "",
    professor_name: r.professor_name ?? "",
  };
}

/** Resposta da criação: o agendamento recém-feito, com o que se paga. Sem dado da ficha do aluno. */
function agendamentoCriado(r: BookingRow | null) {
  if (!r) return null;
  return {
    ...agendamentoPublico(r)!,
    id: r.id,
    total: r.total,
    credito_origem: r.credito_origem,
    sinal_valor: r.sinal_valor,
    sinal_status: r.sinal_status,
  };
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

publicRoutes.get("/api/public/loja", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const row = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  const shopName = nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  return c.json({
    tenant,
    nome: shopName,
    marca_facin: await mostrarMarca(tenant),
    whatsapp: settings.whatsapp || row?.whatsapp || "",
    endereco: settings.endereco,
    horarios: settings.horarios,
    pix: {
      configurado: pixDaLoja(settings, tenant, c.env as Record<string, unknown> | undefined, shopName) !== null,
    },
  });
});

publicRoutes.get("/api/public/aulas", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, name, description, duration, price, color, category FROM aulas WHERE tenant_id = ? ORDER BY name",
    [tenant],
  );
  return c.json({ aulas: rows });
});

publicRoutes.get("/api/public/professores", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, name, title, color FROM professores WHERE tenant_id = ? ORDER BY name",
    [tenant],
  );
  return c.json({ professores: rows });
});

publicRoutes.get("/api/public/pacotes", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, nome, aulas_inclusas, preco, validade_dias FROM pacotes WHERE tenant_id = ? AND ativo = 1 ORDER BY preco",
    [tenant],
  );
  return c.json({ pacotes: rows });
});

/**
 * Horários livres de um dia, para um tipo de treino e um profissional.
 * Cada slot disponível é um a um: livre se não invade outro treino.
 * Carrega folgas e agendamentos do dia em lote (sem N+1 por slot).
 */
publicRoutes.get("/api/public/disponibilidade", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const aulaId = Number(c.req.query("aula_id") ?? 0);
  const professorId = Number(c.req.query("professor_id") ?? 0);
  const data = c.req.query("data") ?? "";
  if (!Number.isInteger(aulaId) || aulaId <= 0) return c.json({ error: "Escolha o treino." }, 400);
  if (!isValidDateBR(data)) return c.json({ error: "Data inválida." }, 400);
  const aula = await get<{ id: number; name: string; duration: number; price: number }>(
    "SELECT id, name, duration, price FROM aulas WHERE id = ? AND tenant_id = ?",
    [aulaId, tenant],
  );
  if (!aula) return c.json({ error: "Treino não encontrado." }, 404);
  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, data);
  if (!dia) return c.json({ aula, data, horarios: [] });
  const professores = professorId > 0
    ? await query<{ id: number; name: string }>(
        "SELECT id, name FROM professores WHERE id = ? AND tenant_id = ?", [professorId, tenant],
      )
    : await query<{ id: number; name: string }>(
        "SELECT id, name FROM professores WHERE tenant_id = ? ORDER BY name", [tenant],
      );
  if (professores.length === 0) return c.json({ error: "Personal não encontrado." }, 404);

  const weekday = new Date(
    Number(data.slice(0, 4)), Number(data.slice(5, 7)) - 1, Number(data.slice(8, 10)), 12,
  ).getDay();
  const profIds = professores.map((p) => p.id);
  const folgas = await query<{ professor_id: number; dia_semana: number }>(
    `SELECT professor_id, dia_semana FROM folgas_professor
     WHERE tenant_id = ? AND dia_semana = ? AND professor_id IN (${profIds.map(() => "?").join(",")})`,
    [tenant, weekday, ...profIds],
  );
  const folgaSet = new Set(folgas.map((f) => f.professor_id));
  const ocupados = await query<{ professor_id: number; start_time: string; end_time: string }>(
    `SELECT professor_id, start_time, end_time FROM agendamentos
     WHERE tenant_id = ? AND scheduled_date = ?
       AND status IN ('agendado', 'confirmado', 'concluido')
       AND professor_id IN (${profIds.map(() => "?").join(",")})`,
    [tenant, data, ...profIds],
  );
  const byProf = new Map<number, Array<{ start_time: string; end_time: string }>>();
  for (const row of ocupados) {
    const list = byProf.get(row.professor_id) ?? [];
    list.push(row);
    byProf.set(row.professor_id, list);
  }

  const now = new Date();
  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const inicioMin = Number(dia.inicio.slice(0, 2)) * 60 + Number(dia.inicio.slice(3, 5));
  const fimMin = Number(dia.fim.slice(0, 2)) * 60 + Number(dia.fim.slice(3, 5));
  const passo = Math.max(15, settings.intervalo_min);
  const horarios: Array<{ hora: string; disponivel: boolean; professores: Array<{ id: number; name: string }> }> = [];
  for (let start = inicioMin; start + aula.duration <= fimMin; start += passo) {
    const hora = minutesToTime(start);
    const fimHora = minutesToTime(start + aula.duration);
    const [y, m, d] = data.split("-").map(Number);
    const [hh, mm] = hora.split(":").map(Number);
    const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
    if (slot.getTime() - now.getTime() < antecedenciaMs) continue;
    const livres: Array<{ id: number; name: string }> = [];
    for (const prof of professores) {
      if (folgaSet.has(prof.id)) continue;
      const conflitos = byProf.get(prof.id) ?? [];
      const ocupado = conflitos.some((b) => b.start_time < fimHora && b.end_time > hora);
      if (!ocupado) livres.push(prof);
    }
    if (livres.length > 0) horarios.push({ hora, disponivel: true, professores: livres });
  }
  return c.json({ aula, data, horarios });
});

/** As mesmas conferências de formato que `createBooking` faz, sem tocar no banco. */
function conferirFormulario(body: {
  nome?: string; telefone?: string; aula_id?: number; professor_id?: number;
  data?: string; hora?: string; termo_aceito?: boolean;
}): string | null {
  if (String(body.nome ?? "").trim().length < 2) return "Informe o nome completo.";
  if (!isValidPhoneBR(digitsOnly(String(body.telefone ?? "")))) return "Informe o telefone com DDD.";
  if (body.termo_aceito !== true) return "É preciso aceitar o termo de responsabilidade.";
  const aulaId = Number(body.aula_id ?? 0);
  if (!Number.isInteger(aulaId) || aulaId <= 0) return "Escolha o treino.";
  const professorId = Number(body.professor_id ?? 0);
  if (!Number.isInteger(professorId) || professorId < 0) return "Escolha o personal.";
  if (!isValidDateBR(String(body.data ?? ""))) return "Data inválida.";
  if (!isValidTimeBR(String(body.hora ?? ""))) return "Hora inválida.";
  return null;
}

publicRoutes.post("/api/public/agendamentos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; email?: string; aula_id?: number;
    professor_id?: number; data?: string; hora?: string; observacoes?: string;
    objetivo?: string; termo_aceito?: boolean;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  for (const [campo, max] of Object.entries(TETO)) {
    const valor = (body as Record<string, unknown>)[campo];
    if (valor !== undefined && String(valor).length > max) {
      return c.json({ error: `Texto longo demais em ${campo} (máximo ${max} caracteres).` }, 400);
    }
  }
  // O formulário é conferido ANTES de contar no limite: erro de digitação
  // não gasta tentativa de quem divide o IP (Wi-Fi do estúdio, operadora).
  const erroForm = conferirFormulario(body);
  if (erroForm) return c.json({ error: erroForm }, 400);
  // Por IP e personal (sem teto por personal inteiro: isso deixaria um
  // estranho travar a agenda de alguém de fora).
  const espera = await tentar([[`pub:${tenant}:${ipDoPedido(c)}`, LIMITE_PUBLICO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  let professorId = Number(body.professor_id ?? 0);
  if (professorId === 0) {
    const aula = await get<{ duration: number }>(
      "SELECT duration FROM aulas WHERE id = ? AND tenant_id = ?", [Number(body.aula_id ?? 0), tenant],
    );
    if (!aula) return c.json({ error: "Escolha o treino." }, 400);
    const hora = String(body.hora ?? "");
    const fimHora = minutesToTime(
      Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5)) + aula.duration,
    );
    const professores = await query<{ id: number }>(
      "SELECT id FROM professores WHERE tenant_id = ? ORDER BY id", [tenant],
    );
    let escolhido = 0;
    for (const prof of professores) {
      if (await isFolga(tenant, prof.id, String(body.data ?? ""))) continue;
      const ocupado = await horarioOcupado(tenant, prof.id, String(body.data ?? ""), hora, fimHora);
      if (!ocupado) { escolhido = prof.id; break; }
    }
    if (!escolhido) return c.json({ error: "Este horário já está ocupado." }, 409);
    professorId = escolhido;
  }
  const result = await createBooking(
    {
      tenant,
      nome: body.nome ?? "",
      telefone: body.telefone ?? "",
      email: body.email ?? "",
      aulaId: Number(body.aula_id ?? 0),
      professorId,
      data: String(body.data ?? ""),
      hora: String(body.hora ?? ""),
      observacoes: body.observacoes ?? "",
      objetivo: body.objetivo ?? "",
      termoAceito: body.termo_aceito === true,
      origem: "agendamento_publico",
    },
    (c.env ?? {}) as Record<string, unknown>,
  );
  if (!result.ok) return c.json({ error: result.error, codigo: result.codigo }, result.codigo ? 403 : 400);
  const settings = await getSettings(tenant);
  const shopName = nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const apt = await carregarAgendamentoFila(tenant, result.bookingId!);
  if (apt) await gerarFilaParaAgendamento(tenant, shopName, apt, settings.lembrete_janelas);
  const booking = await getBookingByIdentifier(tenant, result.identifier!);
  return c.json({
    ok: true,
    identifier: result.identifier,
    marca_facin: await mostrarMarca(tenant),
    credito_origem: result.creditoOrigem,
    total: result.total,
    sinal_valor: result.sinalValor,
    sinal_pix: result.sinalPix ?? "",
    pix_payload: result.pixPayload ?? "",
    booking: agendamentoCriado(booking),
  }, 201);
});

/**
 * Situação de um agendamento: código E telefone. Só com o telefone não sai
 * nada (antes, a lista entregava os códigos, e com eles qualquer um que
 * soubesse o telefone cancelava ou remarcava o treino de outra pessoa).
 * Devolve uma lista com 0 ou 1 item, para a tela continuar igual.
 */
publicRoutes.get("/api/public/meus-agendamentos", async (c) => {
  const tenant = tenantId(c);
  const espera = await limiteConsulta(c, tenant);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const telefone = digitsOnly(c.req.query("telefone") ?? "");
  const codigo = String(c.req.query("codigo") ?? "").trim().toUpperCase().slice(0, 40);
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  const erroCodigo = conferirCodigo(codigo);
  if (erroCodigo) return c.json({ error: erroCodigo }, 400);
  const booking = await getBookingByIdentifier(tenant, codigo);
  if (!booking || booking.aluno_phone !== telefone) return c.json({ agendamentos: [] });
  return c.json({ agendamentos: [agendamentoPublico(booking)] });
});

publicRoutes.post("/api/public/agendamentos/:id/cancelar", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const espera = await limiteConsulta(c, tenant);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const identifier = String(c.req.param("id") ?? "").trim().toUpperCase().slice(0, 40);
  const body = await c.req.json().catch(() => null) as { telefone?: string } | null;
  const telefone = digitsOnly(body?.telefone ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  const erroCodigo = conferirCodigo(identifier);
  if (erroCodigo) return c.json({ error: erroCodigo }, 400);
  const booking = await getBookingByIdentifier(tenant, identifier);
  if (!booking || booking.aluno_phone !== telefone) {
    return c.json({ error: "Agendamento não encontrado." }, 404);
  }
  if (booking.status === "concluido" || booking.status === "cancelado" || booking.status === "falta" || booking.status === "falta_avisada") {
    return c.json({ error: "Este agendamento não pode ser cancelado." }, 400);
  }
  if (!(await cancelBooking(tenant, booking.id))) {
    return c.json({ error: "Este agendamento não pode ser cancelado." }, 400);
  }
  await cancelarFilaPendente(tenant, booking.id);
  return c.json({ ok: true });
});

publicRoutes.post("/api/public/agendamentos/:id/remarcar", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const espera = await limiteConsulta(c, tenant);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const identifier = String(c.req.param("id") ?? "").trim().toUpperCase().slice(0, 40);
  const body = await c.req.json().catch(() => null) as {
    telefone?: string; data?: string; hora?: string; professor_id?: number;
  } | null;
  const telefone = digitsOnly(body?.telefone ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  const erroCodigo = conferirCodigo(identifier);
  if (erroCodigo) return c.json({ error: erroCodigo }, 400);
  if (!isValidDateBR(String(body?.data ?? ""))) return c.json({ error: "Data inválida." }, 400);
  const booking = await getBookingByIdentifier(tenant, identifier);
  if (!booking || booking.aluno_phone !== telefone) {
    return c.json({ error: "Agendamento não encontrado." }, 404);
  }
  if (booking.status === "concluido" || booking.status === "cancelado" || booking.status === "falta" || booking.status === "falta_avisada") {
    return c.json({ error: "Este agendamento não pode ser remarcado." }, 400);
  }
  const professorId = Number(body?.professor_id ?? booking.professor_id);
  // O personal do corpo tem de ser deste tenant.
  const professor = await get<{ id: number }>(
    "SELECT id FROM professores WHERE id = ? AND tenant_id = ?", [professorId, tenant],
  );
  if (!professor) return c.json({ error: "Personal não encontrado." }, 400);
  if (!isValidTimeBR(String(body?.hora ?? ""))) return c.json({ error: "Hora inválida." }, 400);
  const aula = await get<{ duration: number }>(
    "SELECT duration FROM aulas WHERE id = ? AND tenant_id = ?", [booking.aula_id, tenant],
  );
  if (!aula) return c.json({ error: "Treino não encontrado." }, 404);
  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, String(body!.data));
  if (!dia) return c.json({ error: "O personal não atende neste dia." }, 400);
  const hora = String(body!.hora ?? "");
  if (hora < dia.inicio || hora >= dia.fim) return c.json({ error: "Horário fora do funcionamento." }, 400);
  const fimHora = minutesToTime(Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5)) + aula.duration);
  if (fimHora > dia.fim) return c.json({ error: "O treino termina depois do fechamento." }, 400);
  // Mesmas regras de tempo do agendamento: nada no passado nem em cima da hora.
  const agora = new Date();
  if (isPastDateTime(String(body!.data), hora, agora)) return c.json({ error: "Escolha um horário no futuro." }, 400);
  const [ay, am, ad] = String(body!.data).split("-").map(Number);
  const slot = new Date(ay, am - 1, ad, Number(hora.slice(0, 2)), Number(hora.slice(3, 5)), 0, 0);
  if (slot.getTime() - agora.getTime() < settings.antecedencia_minima_min * 60 * 1000) {
    return c.json({ error: `Remarque com pelo menos ${settings.antecedencia_minima_min} min de antecedência.` }, 400);
  }
  if (await isFolga(tenant, professorId, String(body!.data))) {
    return c.json({ error: "O personal não atende neste dia." }, 400);
  }
  const ocupado = await horarioOcupado(tenant, professorId, String(body!.data), hora, fimHora, {
    alunoId: booking.aluno_id,
    ignoreBookingId: booking.id,
  });
  if (ocupado) return c.json({ error: "Este horário já está ocupado." }, 409);
  // Muda só se o horário continua livre e o treino continua aberto, na
  // mesma instrução que confere: duas remarcações ao mesmo tempo para o
  // mesmo horário não passam as duas.
  const mudou = await run(
    `UPDATE agendamentos SET scheduled_date = ?, start_time = ?, end_time = ?, professor_id = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ? AND status IN ('agendado', 'confirmado')
       AND NOT EXISTS (
         SELECT 1 FROM agendamentos o
         WHERE o.tenant_id = ? AND o.scheduled_date = ? AND (o.professor_id = ? OR o.aluno_id = ?)
           AND o.status IN ('agendado', 'confirmado', 'concluido')
           AND o.start_time < ? AND o.end_time > ? AND o.id <> ?
       )`,
    [String(body!.data), hora, fimHora, professorId, booking.id, tenant,
     tenant, String(body!.data), professorId, booking.aluno_id, fimHora, hora, booking.id],
  );
  if (!mudou.changes) return c.json({ error: "Este horário já está ocupado." }, 409);
  await limparFilaPendente(tenant, booking.id);
  const apt = await carregarAgendamentoFila(tenant, booking.id);
  if (apt) await gerarFilaParaAgendamento(tenant, nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined), apt, settings.lembrete_janelas);
  const updated = await getBookingByIdentifier(tenant, identifier);
  return c.json({ ok: true, booking: agendamentoPublico(updated) });
});

publicRoutes.get("/api/public/auth-config", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({
    tenant,
    google: typeof (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID === "string" && Boolean((c.env as Record<string, unknown>).GOOGLE_CLIENT_ID),
    emailSenha: true,
    pin: true,
    shopName: nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined),
  });
});

publicRoutes.get("/api/public/tenant", async (c) => {
  const tenant = tenantId(c);
  const row = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  return c.json({ tenant, nome: row?.nome ?? "", whatsapp: row?.whatsapp ?? "" });
});

void todayISO;
