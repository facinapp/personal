/**
 * Mensagens de WhatsApp — só texto pronto + link wa.me.
 *
 * REGRA PERMANENTE: não há envio automático de WhatsApp. O app nunca
 * envia sozinho: ele monta a mensagem e abre o wa.me no WhatsApp do
 * celular do dono, pelo número do próprio personal, sem custo e sem
 * conta Business. Ver lib/lembretes.ts.
 */
import { digitsOnly, formatISODateBR } from "../../shared/format.ts";

/** Link wa.me com a mensagem já preenchida. */
export function waMeLink(phone: string, message: string): string {
  const digits = digitsOnly(phone);
  const ddi = digits.startsWith("55") ? digits : `55${digits}`;
  return `https://wa.me/${ddi}?text=${encodeURIComponent(message)}`;
}

export interface BookingMessageOpts {
  shopName: string;
  clientName: string;
  className: string;
  professorName: string;
  date: string;
  startTime: string;
}

/** Confirmação do agendamento (dono -> aluno). */
export function confirmationMessage(opts: BookingMessageOpts): string {
  const date = formatISODateBR(opts.date);
  return (
    `Oi, ${opts.clientName}! Aqui é ${opts.shopName}. ` +
    `Seu treino de ${opts.className} com ${opts.professorName} está marcado para ${date} às ${opts.startTime}. ` +
    `Qualquer coisa, responde aqui.`
  );
}

/** Lembrete do treino (dono -> aluno). */
export function reminderMessage(opts: BookingMessageOpts): string {
  const date = formatISODateBR(opts.date);
  return (
    `Oi, ${opts.clientName}! Lembrando do seu treino de ${opts.className} com ${opts.professorName} ` +
    `amanhã, ${date}, às ${opts.startTime}. Te vejo lá.`
  );
}

/** Mensagem de confirmação do agendamento, do ponto de vista do dono. */
export function confirmacaoDonoMessage(opts: BookingMessageOpts): string {
  const date = formatISODateBR(opts.date);
  return (
    `Oi, ${opts.clientName}! Aqui é ${opts.shopName}. ` +
    `Seu treino de ${opts.className} com ${opts.professorName} está marcado para ${date} às ${opts.startTime}. ` +
    `Qualquer coisa, responde aqui.`
  );
}
