// Las plantillas de WhatsApp que la app crea y usa. Puro: los textos y lo que se manda a Meta.

import type { IdPlantillaApp } from "./api-tipos";
import type { Plantilla } from "./configuracion";

export interface PlantillaApp { id: IdPlantillaApp; nombre: string; idioma: "es_ES" | "pt_PT"; categoria: "UTILITY"; texto: string; ejemplos: string[] }
export const PLANTILLA_AVISO: PlantillaApp = { id: "aviso", nombre: "aviso_comercial", idioma: "es_ES", categoria: "UTILITY",
  texto: "Aviso del CRM: {{1}} necesita hablar contigo ({{2}}). Su teléfono es {{3}}. Tienes la conversación en el panel.",
  ejemplos: ["Laura", "Pide hablar con una persona", "+34 612 345 678"] };
// Retomar em português, com nome novo: a antiga «retomar_conversacion» (es_ES) pode estar aprovada
// na Meta e o envio usa o texto aprovado por nome+idioma; reutilizar o nome mandava o espanhol.
// Com nome novo, o painel sugere criá-la e a Meta aprova este texto antes de se poder usar.
export const PLANTILLA_RETOMAR: PlantillaApp = { id: "retomar", nombre: "retomar_conversa", idioma: "pt_PT", categoria: "UTILITY",
  texto: "Olá {{1}}, escrevemos da {{2}} sobre o teu pedido. Continuamos por aqui? Responde a esta mensagem e atendemos-te.",
  ejemplos: ["Maria", "E.I Store"] };

// Lembrete de entrega em português: fora da janela de 24 h só sai com esta template aprovada.
// Variáveis: {{1}} nome, {{2}} produto, {{3}} hora, {{4}} valor a pagar na entrega.
export const PLANTILLA_LEMBRETE: PlantillaApp = { id: "lembrete", nombre: "lembrete_entrega", idioma: "pt_PT", categoria: "UTILITY",
  texto: "Olá {{1}}, lembramos a tua entrega de {{2}} para hoje, {{3}}. Valor a pagar na entrega: {{4}}. Confirmas? Responde SIM para confirmar ou diz-nos se precisas de remarcar.",
  ejemplos: ["Maria", "Sabão Preto", "às 14:00", "6.000 Kz"] };

/** El mensaje de bienvenida del negocio como plantilla de la app (siempre en es_ES). */
export function plantillaDeBienvenida(p: Plantilla, negocio: string): PlantillaApp {
  return { id: "bienvenida", nombre: p.nombre, idioma: "es_ES", categoria: "UTILITY", texto: p.texto, ejemplos: ["Laura", negocio] };
}

/** Las plantillas que la app necesita aprobadas: la bienvenida, el aviso al comercial y la de retomar (con el negocio de ejemplo). */
export function plantillasDeLaApp(bienvenida: Plantilla, negocio: string): PlantillaApp[] {
  return [plantillaDeBienvenida(bienvenida, negocio), PLANTILLA_AVISO, { ...PLANTILLA_RETOMAR, ejemplos: ["Laura", negocio] }, PLANTILLA_LEMBRETE];
}

/** «{{1}} … {{3}}» → [1, 2, 3]: los números distintos, en orden. */
export function variablesDe(texto: string): number[] {
  const numeros = new Set<number>();
  for (const m of texto.matchAll(/\{\{(\d+)\}\}/g)) numeros.add(Number(m[1]));
  return [...numeros].sort((a, b) => a - b);
}

/** {{n}} → valores[n-1]; una variable sin valor se queda como está. */
export function rellenar(texto: string, valores: string[]): string {
  return texto.replace(/\{\{(\d+)\}\}/g, (marca: string, n: string) => valores[Number(n) - 1] ?? marca);
}

/** Los componentes de la plantilla para crearla en Meta. */
export function componentesParaMeta(p: PlantillaApp): unknown[] {
  return [{ type: "BODY", text: p.texto, ...(p.ejemplos.length ? { example: { body_text: [p.ejemplos] } } : {}) }];
}
