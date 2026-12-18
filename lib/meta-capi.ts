// Conversions API de Meta: enviar la compra cuando una entrega se marca «entregue».
//
// Solo en el servidor. El token vive en el entorno del servidor (META_CAPI_ACCESS_TOKEN) y
// nunca se escribe en el registro ni se devuelve al panel. Sin META_DATASET_ID o sin token,
// no se envía nada y se deja un aviso claro: el CRM sigue funcionando igual.
//
// El evento sigue la vía de mensajería comercial de Meta: action_source
// «business_messaging» y messaging_channel «whatsapp», con el ctwa_clid del clic al anuncio
// (sin hashear) y la cuenta de WhatsApp Business. Si el cliente no llegó por un anuncio
// (no hay ctwa_clid) pero hay META_PAGE_ID, se usa la vía alternativa de Meta: page_id más
// el teléfono hasheado. Sin ninguna de las dos, la compra se envía como «chat» con el
// teléfono hasheado, para que al menos quede registrada en el dataset.

import { createHash } from "node:crypto";
import { itensDaEntrega, resumoItens, type Entrega } from "./entregas";
import { log, logAviso } from "./log";
import type { FuenteLead } from "./tipos";

export interface ResultadoCompraMeta {
  estado: "enviado" | "fallido" | "omitido";
  /** Resumen corto y seguro para guardar: nunca lleva token, teléfono ni ctwa_clid. */
  detalle: string;
}

export interface OpcionesCompraMeta {
  /** Para las pruebas: el entorno a leer. Por defecto, process.env. */
  entorno?: Record<string, string | undefined>;
  /** Para las pruebas: el fetch a usar. Por defecto, el global. */
  pedir?: typeof fetch;
}

const TIEMPO_MS = 10_000;

function sha256(texto: string): string {
  return createHash("sha256").update(texto).digest("hex");
}

/**
 * Solo dígitos con prefijo de país, sin «+»: así lo pide Meta antes de hashear el teléfono.
 * Un móvil de Angola guardado a mano sin prefijo (9 dígitos empezando por 9) lleva el 244
 * delante: sin él, el hash no coincide con el número que Meta conoce y la compra no se atribuye.
 * Los números que ya llevan prefijo (o no son un móvil angoleño de 9 dígitos) quedan igual.
 */
export function telefonoParaMeta(telefono: string): string {
  const digitos = telefono.replace(/\D/g, "");
  return /^9\d{8}$/.test(digitos) ? `244${digitos}` : digitos;
}

function idSeguro(valor: string | undefined): string | undefined {
  const v = valor?.trim();
  return v && /^\d{1,40}$/.test(v) ? v : undefined;
}

/** El cuerpo que se manda a Meta para una entrega entregada. Puro: se prueba sin red. */
export function cuerpoCompraMeta(
  entrega: Entrega,
  fuente: FuenteLead | null | undefined,
  eventoEn: number,
  entorno: Record<string, string | undefined> = process.env,
): { data: Record<string, unknown>[]; test_event_code?: string } {
  const telefono = telefonoParaMeta(entrega.telefono);
  const ctwaClid = fuente?.ctwaClid?.trim() || undefined;
  const waba = idSeguro(entorno.WHATSAPP_BUSINESS_ACCOUNT_ID);
  const pagina = idSeguro(entorno.META_PAGE_ID);
  const deAnuncio = Boolean(ctwaClid || pagina);

  const userData: Record<string, unknown> = {};
  if (telefono) userData.ph = [sha256(telefono)];
  if (ctwaClid) userData.ctwa_clid = ctwaClid;
  if (waba) userData.whatsapp_business_account_id = waba;
  // page_id solo en la vía sin ctwa_clid: con clic, Meta identifica la conversación por él.
  if (!ctwaClid && pagina) userData.page_id = pagina;
  if (entrega.leadId) userData.external_id = [sha256(entrega.leadId)];

  const evento: Record<string, unknown> = {
    event_name: "Purchase",
    event_time: Math.floor(eventoEn / 1000),
    // Fijo por entrega: repetir el envío no duplica la compra en Meta.
    event_id: `compra-${entrega.id}`,
    action_source: deAnuncio ? "business_messaging" : "chat",
    ...(deAnuncio ? { messaging_channel: "whatsapp" } : {}),
    user_data: userData,
    custom_data: {
      currency: "AOA",
      value: entrega.total,
      content_name: itensDaEntrega(entrega).map((i) => i.producto).join(" + "),
      content_type: "product",
      contents: itensDaEntrega(entrega).map((i) => ({ id: i.producto, quantity: i.cantidad, item_price: i.precio })),
      num_items: itensDaEntrega(entrega).reduce((s, i) => s + i.cantidad, 0),
      order_id: entrega.id,
    },
  };

  const codigoPrueba = entorno.META_CAPI_TEST_EVENT_CODE?.trim();
  return { data: [evento], ...(codigoPrueba ? { test_event_code: codigoPrueba } : {}) };
}

function resumenSeguro(texto: string): string {
  return texto.replace(/\s+/g, " ").trim().slice(0, 300);
}

/**
 * Envía la compra de una entrega a Meta. Nunca lanza: un fallo de Meta no puede tumbar el
 * marcado de la entrega; se devuelve el resultado para guardarlo y poder reintentarlo.
 */
export async function enviarCompraMeta(
  entrega: Entrega,
  fuente: FuenteLead | null | undefined,
  eventoEn: number,
  opciones: OpcionesCompraMeta = {},
): Promise<ResultadoCompraMeta> {
  const entorno = opciones.entorno ?? process.env;
  const dataset = idSeguro(entorno.META_DATASET_ID);
  const token = entorno.META_CAPI_ACCESS_TOKEN?.trim();
  if (!dataset || !token) {
    const faltan = [!dataset && "META_DATASET_ID", !token && "META_CAPI_ACCESS_TOKEN"].filter(Boolean).join(" y ");
    logAviso(`Compra de Meta no enviada: falta ${faltan} en el servidor`);
    return { estado: "omitido", detalle: `Falta ${faltan} en el servidor` };
  }
  if (!(entrega.total > 0)) {
    return { estado: "omitido", detalle: "La entrega no tiene importe" };
  }

  const base = (entorno.GRAPH_BASE_URL || "https://graph.facebook.com/v26.0").replace(/\/+$/, "");
  const pedir = opciones.pedir ?? fetch;
  try {
    const respuesta = await pedir(`${base}/${dataset}/events`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(cuerpoCompraMeta(entrega, fuente, eventoEn, entorno)),
      signal: AbortSignal.timeout(TIEMPO_MS),
    });
    const texto = await respuesta.text();
    let datos: { events_received?: number; fbtrace_id?: string; error?: { message?: string; code?: number } } = {};
    try {
      datos = JSON.parse(texto) as typeof datos;
    } catch {
      // Sin JSON: se resume el texto tal cual, recortado.
    }
    if (respuesta.ok && !datos.error) {
      const detalle = `events_received=${datos.events_received ?? "?"}${datos.fbtrace_id ? ` fbtrace=${datos.fbtrace_id}` : ""}`;
      log(`Compra enviada a Meta (${resumoItens(entrega)}): ${detalle}`);
      return { estado: "enviado", detalle };
    }
    const detalle = resumenSeguro(
      `HTTP ${respuesta.status}${datos.error?.code ? ` código ${datos.error.code}` : ""}: ${datos.error?.message ?? texto}`,
    );
    logAviso(`Meta rechazó la compra de la entrega ${entrega.id}: ${detalle}`);
    return { estado: "fallido", detalle };
  } catch (error) {
    const detalle = resumenSeguro(error instanceof Error ? error.message : String(error));
    logAviso(`No se pudo enviar la compra de la entrega ${entrega.id} a Meta: ${detalle}`);
    return { estado: "fallido", detalle };
  }
}
