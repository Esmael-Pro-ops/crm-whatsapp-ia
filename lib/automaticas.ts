// Follow-up e lembrete de entrega: quem recebe, quando e com que texto. Puro (relógio injetado);
// o envio e o registo idempotente vivem em lib/automaticas-servidor.ts e lib/bd.ts.
//
// Regras confirmadas por Esmael (2026-12-15):
// - Follow-up: cliente que recebeu preço/proposta e calou-se recebe UM toque cerca de 3 h antes de
//   fechar a janela de 24 h do WhatsApp, em horário de atendimento (seg–sáb 09:00–17:00, Luanda).
//   Se esse momento cair fora do horário, vai na abertura seguinte ainda dentro da janela; se já
//   não der dentro da janela, só com a template «retomar_conversa» aprovada na Meta.
//   Um por episódio de silêncio (a chave é a última mensagem do cliente): se ele responder e
//   voltar a parar noutro episódio, pode haver um novo, nunca dois no mesmo episódio.
// - Lembrete: entrega agendada recebe lembrete no dia, cerca de 2 h antes da hora marcada (nunca
//   antes das 09:00; marcada com menos de 2 h, logo que possível sem ser depois da hora; sem
//   hora, às 09:00 do dia). Fora da janela de 24 h, só com a template «lembrete_entrega» aprovada.

import { fechaEn, momentoDeHueco, sumarDias } from "./agenda";
import { diaFechado, normalizarTexto, resumoItens, type Entrega } from "./entregas";
import { ventana24h } from "./hilo";
import type { Lead } from "./tipos";

export const ZONA_LUANDA = "Africa/Luanda";
const HORA_MS = 3_600_000;
/** Horário de atendimento: segunda a sábado, 09:00–17:00 (Luanda). */
export const ATENDIMENTO = { desde: "09:00", hasta: "17:00", dias: [1, 2, 3, 4, 5, 6] } as const;
/** Quem comprou há menos disto não recebe follow-up: acabou de comprar. */
export const DIAS_SEM_FOLLOWUP_APOS_COMPRA = 7;

function diaSemana(fecha: string): number {
  return new Date(`${fecha}T00:00:00Z`).getUTCDay();
}

function momento(fecha: string, hora: string): number {
  return momentoDeHueco(`${fecha}T${hora}`, ZONA_LUANDA);
}

/** Se o instante cai em horário de atendimento (seg–sáb 09:00–17:00 de Luanda). */
export function emHorarioAtendimento(ts: number): boolean {
  const { fecha, hora } = fechaEn(new Date(ts), ZONA_LUANDA);
  return !diaFechado(fecha) && (ATENDIMENTO.dias as readonly number[]).includes(diaSemana(fecha)) && hora >= ATENDIMENTO.desde && hora < ATENDIMENTO.hasta;
}

/** O próprio instante se já está em horário; senão a abertura seguinte (09:00 do próximo dia aberto). */
export function proximaAbertura(ts: number): number {
  if (emHorarioAtendimento(ts)) return ts;
  let { fecha } = fechaEn(new Date(ts), ZONA_LUANDA);
  for (let i = 0; i < 8; i++) {
    if (!diaFechado(fecha) && (ATENDIMENTO.dias as readonly number[]).includes(diaSemana(fecha))) {
      const abertura = momento(fecha, ATENDIMENTO.desde);
      if (abertura > ts) return abertura;
    }
    fecha = sumarDias(fecha, 1);
  }
  return ts;
}

/** O primeiro nome, se parecer um nome (quem não tem nome de perfil guarda o telefone mascarado). */
export function nomeCliente(nome: string): string {
  const primeiro = (nome ?? "").trim().split(/\s+/)[0] ?? "";
  return /\p{L}/u.test(primeiro) ? primeiro.replace(/[^\p{L}'-]/gu, "") : "";
}

// ---- Follow-up ----

/** O produto de que se falou: dados guardados ou um produto do catálogo citado na conversa. */
export function produtoInteresse(lead: Lead, produtos: readonly string[] = []): string | null {
  for (const [campo, valor] of Object.entries(lead.datos ?? {})) {
    if (/produto|producto|interesse|interes/i.test(campo) && valor.trim()) return valor.trim();
  }
  const conversa = normalizarTexto(lead.mensajes.slice(-6).map((m) => m.texto).join(" "));
  return produtos.find((p) => p.trim() && conversa.includes(normalizarTexto(p))) ?? null;
}

/** Se a nossa última mensagem foi uma proposta: preço, total, entrega ou um produto do catálogo. */
function houveProposta(lead: Lead, produtos: readonly string[]): boolean {
  const ultima = lead.mensajes[lead.mensajes.length - 1];
  if (!ultima || ultima.de !== "agente") return false;
  if (/\d[\d.\s]*\s*(kz|kwanzas?|€|\$)|pre[çc]o|total|entrega|pagamento na entrega/i.test(ultima.texto)) return true;
  const texto = normalizarTexto(ultima.texto);
  return produtos.some((p) => p.trim() && texto.includes(normalizarTexto(p)));
}

export interface FollowupDevido {
  /** Um por episódio de silêncio: lead + última mensagem do cliente. */
  chave: string;
  /** «livre» dentro da janela de 24 h; «template» fora dela (só se aprovada na Meta). */
  modo: "livre" | "template";
  produto: string | null;
}

/**
 * O follow-up devido a este cliente agora, ou null. Não vai a quem tem entrega agendada, comprou
 * há menos de 7 dias, pediu para parar (opt-out), está com uma pessoa, espera a nossa resposta
 * (Por responder), já fechou, é exemplo/spam, ou cuja última mensagem nossa não foi uma proposta
 * (manual incluída: se foi Esmael quem escreveu, a conversa é dele).
 */
export function followupDevido(
  lead: Lead,
  entregasDoLead: readonly Entrega[],
  agora: number,
  produtos: readonly string[] = [],
): FollowupDevido | null {
  if (lead.ejemplo || lead.estado !== "conversacion" || lead.silenciadoEn || lead.cierre) return null;
  const ultima = lead.mensajes[lead.mensajes.length - 1];
  if (!ultima || ultima.de !== "agente" || ultima.manual) return null; // Por responder ou conversa manual
  if (entregasDoLead.some((e) => e.estado === "agendada" || e.estado === "em_rota")) return null;
  const comprouRecente = entregasDoLead.some(
    (e) => e.estado === "entregue" && agora - e.actualizadoEn < DIAS_SEM_FOLLOWUP_APOS_COMPRA * 24 * HORA_MS,
  );
  if (comprouRecente || !houveProposta(lead, produtos)) return null;

  const { abierta, hasta } = ventana24h(lead, agora);
  if (hasta === null) return null;
  const ultimaDoCliente = Math.max(...lead.mensajes.filter((m) => m.de === "cliente").map((m) => m.ts));
  // Cerca de 3 h antes de fechar a janela; fora do horário, na abertura seguinte.
  const devido = proximaAbertura(hasta - 3 * HORA_MS);
  if (agora < devido || !emHorarioAtendimento(agora)) return null;
  // Episódio antigo (janela fechada há mais de 3 dias): já não é follow-up, é spam ao backlog.
  if (agora - hasta > 72 * HORA_MS) return null;
  return {
    chave: `followup-${lead.id}-${ultimaDoCliente}`,
    modo: abierta ? "livre" : "template",
    produto: produtoInteresse(lead, produtos),
  };
}

/** Texto curto em português, sem desconto inventado. */
export function textoFollowup(nome: string, produto: string | null): string {
  const ola = nome ? `Olá ${nome}, ` : "Olá, ";
  return produto
    ? `${ola}falávamos de ${produto}: ainda tens interesse? Continuamos por aqui para te ajudar a fechar a entrega. Diz-me se queres avançar ou se tens alguma dúvida.`
    : `${ola}continuamos por aqui sobre o teu pedido. Queres avançar ou tens alguma dúvida? Responde a esta mensagem e atendemos-te.`;
}

// ---- Lembrete de entrega ----

export interface LembreteDevido {
  chave: string;
  modo: "livre" | "template";
  /** Depois disto já não se manda (a hora da entrega, ou as 17:00 nas entregas sem hora). */
  limite: number;
}

/**
 * O lembrete devido a esta entrega agora, ou null: no dia, cerca de 2 h antes da hora marcada
 * (nunca antes das 09:00; marcada com menos de 2 h, logo que possível sem ser depois da hora;
 * sem hora, às 09:00 do dia e nunca depois das 17:00). Não vai a quem pediu para parar nem a
 * conversas de spam/exemplo; com uma pessoa na conversa vai na mesma, é a confirmação da entrega.
 */
export function lembreteDevido(entrega: Entrega, lead: Lead, agora: number): LembreteDevido | null {
  if (entrega.estado !== "agendada" || lead.ejemplo || lead.estado === "spam" || lead.silenciadoEn) return null;
  // Natal (25 e 26 dez 2026): a loja fecha e o lembrete não dispara nesses dias, nem para uma
  // entrega antiga ainda marcada para 25/26 (não se apaga nem remarca sozinha: decide o dono).
  if (diaFechado(entrega.dia) || diaFechado(fechaEn(new Date(agora), ZONA_LUANDA).fecha)) return null;
  const abertura = momento(entrega.dia, ATENDIMENTO.desde);
  let devido: number;
  let limite: number;
  if (entrega.hora) {
    limite = momento(entrega.dia, entrega.hora);
    devido = Math.max(limite - 2 * HORA_MS, abertura, Math.min(entrega.creadoEn, limite));
    // Marcada já dentro das 2 h: devido é a criação, ou seja, logo que o agendador passar.
    if (entrega.creadoEn > limite - 2 * HORA_MS) devido = Math.max(entrega.creadoEn, Math.min(abertura, limite));
  } else {
    limite = momento(entrega.dia, ATENDIMENTO.hasta);
    devido = Math.max(abertura, Math.min(entrega.creadoEn, limite));
    if (entrega.creadoEn > abertura) devido = entrega.creadoEn;
  }
  if (!Number.isFinite(devido) || !Number.isFinite(limite) || agora < devido || agora >= limite) return null;
  const { abierta } = ventana24h(lead, agora);
  return { chave: `lembrete-${entrega.id}-${entrega.dia}-${entrega.hora || "sem-hora"}`, modo: abierta ? "livre" : "template", limite };
}

/** Confirma produto, local e valor a pagar na entrega, e pede «confirmas?». */
export function textoLembrete(entrega: Entrega, nome: string, valor: string): string {
  const ola = nome ? `Olá ${nome}, ` : "Olá, ";
  const quando = entrega.hora ? `hoje às ${entrega.hora}` : "hoje";
  const local = entrega.localPorConfirmar || !entrega.local.trim() ? "local por confirmar" : `em ${entrega.local.trim()}`;
  return `${ola}lembramos a tua entrega de ${quando}: ${resumoItens(entrega)}, ${local}, valor a pagar na entrega ${valor}. Confirmas? Responde SIM para confirmar; se precisares de remarcar ou cancelar, diz-nos por aqui.`;
}

// ---- Resposta ao lembrete ----

const MUDA_OU_RECUSA =
  /\b(nao|nunca|remarcar|remarca|cancelar|cancela|anular|outra hora|outro dia|amanha|mais tarde|mais cedo|depois|mas|espera|problema|nao posso|nao da|nao vou|nao quero)\b/;
const CONFIRMA =
  /^(sim|confirmado|confirmada|confirmo|esta confirmado|esta confirmada|fica confirmado|fica confirmada|ok|certo|combinado|esta bem|pode vir|pode ser|sim confirmo|confirmo sim|sim confirmado|sim confirmada|sim esta confirmado|sim esta confirmada|sim pode vir|sim ok|sim certo|sim combinado|👍|✅)[\s.!👍✅]*$/;

/**
 * A primeira resposta ao lembrete: confirmação clara («sim», «confirmado», «pode vir»…) ou outra
 * coisa qualquer. Remarcar/cancelar/«sim, mas…» nunca conta como confirmação: passa a pessoa.
 */
export function respostaLembrete(texto: string): "confirmada" | "outra" {
  const limpo = normalizarTexto(texto).replace(/\s+/g, " ").trim();
  if (MUDA_OU_RECUSA.test(limpo)) return "outra";
  if (!limpo) return /👍|✅/.test(texto) ? "confirmada" : "outra";
  return CONFIRMA.test(limpo) ? "confirmada" : "outra";
}

/** Se a template exata (nome + idioma) está aprovada na Meta, da lista de aprovadas. */
export function templateAprovada(
  aprovadas: readonly { nombre: string; idioma: string }[],
  nome: string,
  idioma: string,
): boolean {
  return aprovadas.some((p) => p.nombre === nome && p.idioma === idioma);
}
