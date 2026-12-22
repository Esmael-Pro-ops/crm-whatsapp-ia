// «Devolver ao teu assistente» responder já ao pendente. Puro: a rota da etapa decide com isto
// antes de religar, e o processo revalida com isto antes de enviar. Sem base de dados nem rede.

import { ventana24h } from "./hilo";
import type { Lead, Mensaje } from "./tipos";

/** Estados de entrega que bloqueiam a resposta imediata: já há acordo com este cliente. */
export const ESTADOS_ENTREGA_BLOQUEANTES: ReadonlySet<string> = new Set([
  "agendada",
  "em_rota",
  "entregue",
  "remarcada",
  "cancelada",
  "imprevisto",
]);

function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/**
 * Frases com que o assistente passa a conversa à equipa (ou diz que vai confirmar com ela) sem
 * resolver o pedido. Uma mensagem assim não conta como resposta ao pendente: o pedido do cliente
 * antes dela continua por responder. A frase configurada (`frases.pase`) entra à parte, exata.
 */
const PADROES_PASSAGEM = [
  "vou passar",
  "passar a conversa",
  "passar para a equipa",
  "passar a equipa",
  "passo com um companheiro",
  "te paso con",
  "le paso con",
  "alguem da equipa",
  "confirmar com a equipa",
  "vou confirmar se fazemos entrega",
  "ja te respondemos por aqui",
  "equipa vai responder",
  "passar para alguem",
];

export function ehMensagemDePassagem(m: Mensaje, frasePase?: string): boolean {
  if (m.de !== "agente" || m.manual || m.plantilla) return false;
  if (frasePase && m.texto.trim() === frasePase.trim()) return true;
  const texto = normalizar(m.texto);
  return PADROES_PASSAGEM.some((p) => texto.includes(p));
}

/**
 * O pedido do cliente que ficou pendente: as mensagens dele depois da última resposta que resolve
 * — manual da equipa ou do assistente que não seja a frase de passagem. Inclui o pedido que fez a
 * IA passar a conversa, mesmo estando antes da frase «vou passar…», e o que ele escreveu depois.
 * Templates não resolvem nada, por isso não cortam o pendente.
 */
export function pedidoPendente(mensajes: Mensaje[], frasePase?: string): Mensaje[] {
  let corte = -1;
  for (let i = 0; i < mensajes.length; i++) {
    const m = mensajes[i];
    if (m.de === "agente" && !m.plantilla && !ehMensagemDePassagem(m, frasePase)) corte = i;
  }
  return mensajes.slice(corte + 1).filter((m) => m.de === "cliente");
}

export type MotivoNaoResponder =
  | "sem-pendente"
  | "fora-da-janela"
  | "assistente-desligado"
  | "silenciado-ou-spam"
  | "entrega-registada"
  | "ja-tratado";

export interface DecisaoDevolver {
  responder: boolean;
  motivo: MotivoNaoResponder | null;
  pendentes: Mensaje[];
}

export interface ContextoDevolver {
  agora: number;
  assistenteActivo: boolean;
  frasePase?: string;
  estadosEntregas: readonly string[];
}

function temEntregaBloqueante(estados: readonly string[]): boolean {
  return estados.some((e) => ESTADOS_ENTREGA_BLOQUEANTES.has(e));
}

/**
 * Se, ao devolver a conversa ao assistente, ele responde já ao pendente. Só dentro da janela de
 * 24 h, com o assistente ligado, cliente não silenciado/spam e sem entrega registada; fora disso
 * a conversa fica só religada, como antes.
 */
export function decidirRespostaAoDevolver(
  lead: Pick<Lead, "mensajes" | "estado" | "silenciadoEn" | "ejemplo">,
  ctx: ContextoDevolver,
): DecisaoDevolver {
  const pendentes = pedidoPendente(lead.mensajes, ctx.frasePase);
  const nao = (motivo: MotivoNaoResponder): DecisaoDevolver => ({ responder: false, motivo, pendentes });
  if (lead.ejemplo || lead.estado === "spam" || lead.silenciadoEn) return nao("silenciado-ou-spam");
  if (!ctx.assistenteActivo) return nao("assistente-desligado");
  if (pendentes.length === 0) return nao("sem-pendente");
  if (!ventana24h(lead, ctx.agora).abierta) return nao("fora-da-janela");
  if (temEntregaBloqueante(ctx.estadosEntregas)) return nao("entrega-registada");
  return { responder: true, motivo: null, pendentes };
}

/**
 * Revalidação no processo, mesmo antes de o agente responder ao reprocesso: se entretanto a
 * equipa respondeu manualmente, o assistente já respondeu por outro lote, o cliente escreveu
 * outra vez (esse lote novo responde com o contexto todo), a conversa voltou a uma pessoa, a
 * janela fechou ou apareceu uma entrega, cancela-se para não duplicar nem atropelar.
 */
export function revalidarReprocesso(
  lead: Pick<Lead, "mensajes" | "estado" | "silenciadoEn">,
  pendenteIds: readonly string[],
  ctx: ContextoDevolver,
): boolean {
  if (lead.estado === "persona" || lead.estado === "spam" || lead.silenciadoEn) return false;
  if (!ctx.assistenteActivo) return false;
  if (!ventana24h(lead, ctx.agora).abierta) return false;
  if (temEntregaBloqueante(ctx.estadosEntregas)) return false;
  const ids = new Set(pendenteIds);
  const pendentes = lead.mensajes.filter((m) => ids.has(m.id));
  if (pendentes.length === 0) return false;
  const primeiroTs = Math.min(...pendentes.map((m) => m.ts));
  const ultimoTs = Math.max(...pendentes.map((m) => m.ts));
  for (const m of lead.mensajes) {
    if (m.de === "cliente" && !ids.has(m.id) && m.ts > primeiroTs) return false;
    if (m.de === "agente" && m.manual && m.ts >= primeiroTs) return false;
    if (m.de === "agente" && !m.manual && !m.plantilla && !ehMensagemDePassagem(m, ctx.frasePase) && m.ts > ultimoTs) return false;
  }
  return true;
}
