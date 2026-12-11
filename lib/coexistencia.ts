// Coexistencia: el mismo número en la app WhatsApp Business del móvil y en la API oficial.
// Lo que hace el CRM para que las dos cosas convivan sin pisarse:
//  - Lo que el dueño escribe desde el móvil llega como «eco» (smb_message_echoes). Si es de un
//    cliente del CRM, se guarda en su conversación y el asistente deja de contestarle: lo lleva él.
//  - Los contactos guardados en el móvil (smb_app_state_sync) son gente que el dueño ya conoce
//    (familia, proveedores…): si escriben y no son clientes del CRM, el CRM no los guarda ni les
//    contesta. Se puede apagar en Ajustes → Conexiones.
//  - El historial (history) no se trata como mensajes nuevos: nunca provoca una respuesta.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { aplicarContactosTelemovel, editarTextoMensagem, guardarMutaciones, guardarNumeroNegocio, leerLead, renovarSecretoWebhook, secretoWebhook } from "./bd";
import { programarAnalise } from "./analise-entregas";
import { buzon } from "./buzon";
import { configuracionActiva } from "./configuracion-servidor";
import { log, logError } from "./log";
import { idDeLead } from "./negocio";
import { procesarLote } from "./proceso";
import { unificarTelefono } from "./regional";
import type { Mensaje, Mutacion } from "./tipos";

export const MOTIVO_TELEMOVEL = "Respondeste pelo telemóvel";

const ETIQUETAS_ECO: Record<string, string> = {
  image: "(foto)",
  video: "(vídeo)",
  document: "(documento)",
  audio: "(áudio)",
  sticker: "(sticker)",
  location: "(localização)",
};

export interface EcoMeta {
  from?: string;
  to?: string;
  id?: string;
  timestamp?: string | number;
  type?: string;
  text?: { body?: string };
  edit?: { original_message_id?: string; message?: { text?: { body?: string } } };
  context?: { id?: string };
  image?: { caption?: string };
  video?: { caption?: string };
  document?: { caption?: string; filename?: string };
}

export interface ContactoSync {
  type?: string;
  action?: string;
  contact?: { full_name?: string; first_name?: string; phone_number?: string };
}

const digitos = (s: unknown) => (typeof s === "string" || typeof s === "number" ? String(s).replace(/\D/g, "") : "");

/** El texto que se guarda de un eco. null si no es un mensaje (editar, borrar…). */
export function textoDeEco(e: EcoMeta): string | null {
  if (e.type === "text") return e.text?.body?.slice(0, 4096) ?? "";
  if (e.type === "revoke" || e.type === "edit" || !e.type) return null;
  const leyenda = (e.image ?? e.video ?? e.document)?.caption;
  const etiqueta = ETIQUETAS_ECO[e.type] ?? "(mensagem)";
  return leyenda ? `${etiqueta} ${leyenda.slice(0, 1000)}` : etiqueta;
}

/**
 * Un mensaje que el dueño ha mandado desde el móvil. Solo cuenta si es de un cliente que ya está en
 * el CRM: los demás chats del móvil (familia, amigos) no se guardan.
 */
export async function procesarEco(e: EcoMeta): Promise<"guardado" | "ignorado"> {
  // Editaste uma mensagem no telemóvel: no CRM fica o texto novo.
  if (e.type === "edit") {
    const original = e.edit?.original_message_id;
    const novo = e.edit?.message?.text?.body;
    if (original && typeof novo === "string" && (await editarTextoMensagem(original, novo))) return "guardado";
    return "ignorado";
  }
  const telefono = unificarTelefono(digitos(e.to));
  const texto = textoDeEco(e);
  if (!telefono || !e.id || texto === null) return "ignorado";
  const { perfil } = await configuracionActiva();
  const lead = await leerLead(idDeLead(telefono, perfil.id));
  if (!lead) return "ignorado";
  if (lead.mensajes.some((m) => m.id === e.id)) return "ignorado"; // ya lo había mandado el propio CRM
  const ts = Number(e.timestamp) * 1000 || Date.now();
  const mensaje: Mensaje = { id: e.id, de: "agente", texto, ts, manual: true, ...(e.context?.id ? { respondeA: e.context.id } : {}) };
  const mutaciones: Mutacion[] = [{ t: "mensaje", leadId: lead.id, mensaje }];
  const tomar = lead.estado !== "persona" && lead.estado !== "spam";
  if (tomar) mutaciones.push({ t: "estado", leadId: lead.id, estado: "persona", ts, motivo: MOTIVO_TELEMOVEL });
  await guardarMutaciones(mutaciones);
  // Lo que escribes desde el móvil puede ser una entrega acordada: se mira la conversación en unos minutos.
  programarAnalise(lead.id);
  // Después de guardar: si el asistente iba a contestarle, ya no lo hace.
  if (tomar) {
    buzon.tomarControl(lead.telefono, procesarLote);
    log(`Respondeste pelo telemóvel a ${lead.nombre}: o assistente deixa de lhe responder`);
  }
  return "guardado";
}

/** Los contactos del móvil que manda Meta, listos para guardar. */
export function cambiosDeContactos(lista: ContactoSync[]): { telefono: string; nombre: string | null; quitar: boolean }[] {
  const out: { telefono: string; nombre: string | null; quitar: boolean }[] = [];
  for (const x of lista ?? []) {
    if (x?.type && x.type !== "contact") continue;
    const telefono = unificarTelefono(digitos(x?.contact?.phone_number));
    if (telefono.length < 8) continue;
    const nombre = (x.contact?.full_name || x.contact?.first_name || "").slice(0, 120) || null;
    out.push({ telefono, nombre, quitar: x.action === "remove" });
  }
  return out;
}

export async function procesarContactos(lista: ContactoSync[]): Promise<number> {
  const cambios = cambiosDeContactos(lista);
  await aplicarContactosTelemovel(cambios);
  return cambios.length;
}

/** El número del negocio que viene en metadata: sirve para no mandarse avisos a sí mismo. */
export function recordarNumeroNegocio(numero: unknown): void {
  const n = digitos(numero);
  if (n.length >= 8) void guardarNumeroNegocio(n).catch((error) => logError("al guardar el número do negócio", error));
}

// ---- /webhook/<secreto>: los avisos de Meta que llegan por un socio (Dualhook) ----
// Vienen firmados con la clave del socio, no con la tuya: la prueba es el secreto de la dirección,
// largo y aleatorio, y que cada aviso sea de tu phone_number_id.

export const FORMATO_SECRETO = /^[A-Za-z0-9_-]{40,128}$/;

const nuevoSecreto = () => randomBytes(32).toString("base64url");

export function secretoDelWebhook(): Promise<string> {
  return secretoWebhook(nuevoSecreto);
}

export async function renovarSecreto(): Promise<string> {
  const valor = nuevoSecreto();
  await renovarSecretoWebhook(valor);
  return valor;
}

/** Comparación en tiempo constante. */
export async function secretoValido(recibido: string): Promise<boolean> {
  if (!FORMATO_SECRETO.test(recibido)) return false;
  const bueno = Buffer.from(await secretoDelWebhook());
  const dado = Buffer.from(recibido);
  return bueno.length === dado.length && timingSafeEqual(bueno, dado);
}
