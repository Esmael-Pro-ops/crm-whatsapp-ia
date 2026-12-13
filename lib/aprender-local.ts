// Aprender locais de entrega com o dono: quando um cliente fala um local que não está na tabela
// de zonas, a IA cala-se e passa a conversa a uma pessoa (lib/agente.ts). Se depois o dono
// responder manualmente nessa conversa a confirmar o local e a taxa (ou que é grátis), esse local
// entra na tabela de zonas e a IA passa a conhecê-lo.
//
// É determinístico de propósito, sem chamada ao modelo: só aprende de mensagens manuais do dono
// (nunca do cliente, nunca do assistente) e só com confirmação + taxa/grátis explícitos na mesma
// mensagem. Em qualquer dúvida — taxa ambígua, duas taxas diferentes, negação, confirmação sem
// dizer a taxa — não aprende nada. Melhor não aprender do que aprender errado: uma zona errada
// faz a IA prometer entregas/taxas falsas a todos os clientes seguintes. O local aprendido fica
// na aba Zonas, visível, editável e apagável pelo dono. Puro.

import { buscarZona, normalizarTexto, type CatalogoEntregas } from "./entregas";
import type { Mensaje } from "./tipos";

export interface LocalAprendido {
  nombre: string;
  /** 0 = grátis. */
  taxa: number;
}

/** O local que fez a IA calar-se, do motivo guardado no lead («Local fora da tabela…: «X»»). */
export function localDoMotivo(motivoPersona: string | null | undefined): string | null {
  const m = /Local fora da tabela de entregas:\s*«([^»]+)»/.exec(motivoPersona ?? "");
  const local = m?.[1]?.trim() ?? "";
  return local && local !== "sem local" ? local : null;
}

// Sobre normalizarTexto (minúsculas, sem acentos): «entregamos aí», «fazemos entrega nesse bairro»…
const CONFIRMA_ENTREGA =
  /\b(entregamos|fazemos entrega|fazemos entregas|da para entregar|damos entrega|entrega (?:ai|nesse|nessa|nesse local|nessa zona|nesse bairro)|sim,? entregamos|sim,? fazemos|podemos entregar|entrega (?:gratis|gratuita))\b/;
const NEGA_ENTREGA =
  /\b(nao entregamos|nao fazemos entrega|nao da para entregar|nao entregamos ai|fora da (?:zona|area)|nao chegamos ai|sem entrega ai)\b/;
const GRATIS = /\b(gratis|gratuita|gratuito|sem taxa|taxa zero|entrega gratuita|nao cobramos (?:taxa|entrega))\b/;
// A taxa tem de vir colada à palavra «taxa»/«entrega»: um preço de produto solto («são 6.000 kz»)
// nunca conta como taxa. Aceita «taxa de 500», «taxa é 500 kz», «500 kz de taxa», «entrega 500 kz».
const TAXA = [
  /\btaxa(?: de entrega)?\s*(?:e|de|:)?\s*(\d{1,3}(?:[.\s]\d{3})+|\d+)\s*(?:kz|kwanzas?)?\b/g,
  /\b(\d{1,3}(?:[.\s]\d{3})+|\d+)\s*(?:kz|kwanzas?)?\s+de taxa\b/g,
  /\bentrega\s*(?:e|custa|:)?\s*(\d{1,3}(?:[.\s]\d{3})+|\d+)\s*(?:kz|kwanzas)\b/g,
];
// «entregamos no Kassequel», «fazemos entrega na Camunda» — nomeia o local na própria mensagem.
const LOCAL_NOMEADO =
  /\b(?:entregamos|fazemos entrega|fazemos entregas|da para entregar)\s+(?:no|na|em|ao|a)\s+([a-z0-9][a-z0-9 ]{1,40}?)(?=\s*(?:,|\.|;|:|\btaxa\b|\be gratis\b|\bgratis\b|\bsem taxa\b|$))/;

function taxasDaMensagem(norm: string): number[] {
  const valores = new Set<number>();
  for (const re of TAXA) {
    for (const m of norm.matchAll(re)) valores.add(Number(m[1].replace(/\D/g, "")));
  }
  return [...valores];
}

/**
 * O que uma mensagem manual do dono ensina, se ensinar: confirmação de entrega + grátis ou uma
 * única taxa. `localConhecido` é o local do motivo (a mensagem pode dizer só «aí»); sem ele, a
 * mensagem tem de nomear o local («entregamos no X, taxa 500»).
 */
function aprenderDaMensagem(texto: string, localConhecido: string | null): LocalAprendido | null {
  const norm = normalizarTexto(texto);
  if (!CONFIRMA_ENTREGA.test(norm) || NEGA_ENTREGA.test(norm)) return null;
  const taxas = taxasDaMensagem(norm).filter((t) => t > 0);
  const gratis = GRATIS.test(norm);
  if (taxas.length > 1) return null; // duas taxas diferentes: ambíguo
  if (gratis && taxas.length === 1) return null; // grátis e com taxa ao mesmo tempo: ambíguo
  if (!gratis && taxas.length === 0) return null; // confirma mas não diz a taxa: não aprende
  const nomeado = LOCAL_NOMEADO.exec(norm)?.[1]?.trim();
  const nombre = (localConhecido ?? (nomeado ? titulo(nomeado) : "")).trim();
  if (!nombre || nombre.length > 80) return null;
  // Se a mensagem nomeia um local diferente do que fez a IA calar-se, não se sabe a qual dos
  // dois a taxa pertence: não aprende.
  if (localConhecido && nomeado && normalizarTexto(nomeado) !== normalizarTexto(localConhecido)) return null;
  return { nombre, taxa: gratis ? 0 : taxas[0] };
}

function titulo(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * O local aprendido desta conversa, ou null. Só mensagens manuais do dono contam; se duas
 * mensagens ensinarem taxas diferentes para o mesmo local, é ambíguo e não aprende.
 */
export function extrairLocalAprendido(
  lead: { motivoPersona?: string | null; mensajes: Mensaje[] },
  cat: CatalogoEntregas,
): LocalAprendido | null {
  const localConhecido = localDoMotivo(lead.motivoPersona);
  let aprendido: LocalAprendido | null = null;
  for (const m of lead.mensajes) {
    if (m.de !== "agente" || !m.manual) continue; // só o dono ensina: cliente e assistente nunca
    const daMensagem = aprenderDaMensagem(m.texto, localConhecido);
    if (!daMensagem) continue;
    if (aprendido && (normalizarTexto(aprendido.nombre) !== normalizarTexto(daMensagem.nombre) || aprendido.taxa !== daMensagem.taxa)) {
      return null;
    }
    aprendido = daMensagem;
  }
  if (!aprendido) return null;
  // Já conhecido (a IA já o reconhece, mesmo com grafia parecida): nada a aprender.
  if (buscarZona(aprendido.nombre, cat)) return null;
  return aprendido;
}

/** O catálogo com a zona aprendida, ou null se ela já lá estava. */
export function comZonaAprendida(cat: CatalogoEntregas, aprendido: LocalAprendido): CatalogoEntregas | null {
  if (buscarZona(aprendido.nombre, cat)) return null;
  const alias = normalizarTexto(aprendido.nombre);
  return {
    ...cat,
    zonas: [...cat.zonas, { nombre: aprendido.nombre, alias: alias && alias !== aprendido.nombre.toLowerCase() ? [alias] : [], taxa: aprendido.taxa }],
  };
}
