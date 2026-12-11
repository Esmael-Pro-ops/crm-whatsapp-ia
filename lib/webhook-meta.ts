import { actualizarEntregas, definirReacao, editarTextoMensagem, esContactoTelemovel, leerCoexistencia, leerLead } from "./bd";
import { baixarMidia, tipoDeMidia } from "./midias";
import { descreverImagem, podeVer } from "./visao";
import { type ContactoSync, type EcoMeta, procesarContactos, procesarEco, recordarNumeroNegocio } from "./coexistencia";
import { configuracionActiva } from "./configuracion-servidor";
import { idDeLead } from "./negocio";
import { buzon } from "./buzon";
import { explicarMeta } from "./errores";
import { registrarWebhook } from "./eventos";
import { log, logAviso, logError, recortar } from "./log";
import { leerModoPrueba } from "./modo-prueba";
import { estaPermitido } from "./modo-prueba-reglas";
import { unificarTelefono } from "./negocio";
import { procesarLote } from "./proceso";
import type { CambioEntrega, Entrante, EstadoEntrega, ReferidoMeta } from "./tipos";
import { proveedorTranscripcion, transcribir } from "./transcripcion";

// Lo que llega de Meta por el webhook: mensajes, estados, ecos del móvil y contactos. Lo usan
// /webhook (firmado con la clave de tu app) y /webhook/<secreto> (coexistencia con Dualhook).

const ETIQUETAS: Record<string, string> = {
  audio: "(audio)",
  image: "(foto)",
  video: "(vídeo)",
  document: "(documento)",
  location: "(ubicación)",
  sticker: "(sticker)",
  contacts: "(contacto)",
};

interface MensajeMeta {
  id: string;
  from: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  audio?: { id: string; mime_type?: string; voice?: boolean };
  image?: { id?: string; caption?: string };
  video?: { id?: string; caption?: string };
  document?: { id?: string; caption?: string; filename?: string };
  sticker?: { id?: string };
  reaction?: { message_id?: string; emoji?: string };
  context?: { id?: string };
  edit?: { original_message_id?: string; message?: { type?: string; text?: { body?: string }; image?: { caption?: string }; video?: { caption?: string }; document?: { caption?: string } } };
  /** Solo en el primer mensaje que llega desde un anuncio de clic a WhatsApp. */
  referral?: ReferidoMeta;
}

interface EstadoMeta {
  id: string;
  status: "sent" | "delivered" | "read" | "failed";
  timestamp?: string;
  errors?: { code?: number; title?: string }[];
}

interface ValorMeta {
  metadata?: { display_phone_number?: string; phone_number_id?: string };
  messages?: MensajeMeta[];
  /** Coexistencia: lo que el dueño escribe desde la app del móvil (smb_message_echoes). */
  message_echoes?: EcoMeta[];
  /** Coexistencia: los contactos del móvil (smb_app_state_sync). */
  state_sync?: ContactoSync[];
  contacts?: { wa_id: string; profile?: { name?: string } }[];
  statuses?: EstadoMeta[];
}

const ESTADOS: Record<EstadoMeta["status"], EstadoEntrega> = {
  sent: "enviado",
  delivered: "entregado",
  read: "leido",
  failed: "fallido",
};

const texto = (v: unknown, max = 500): string | undefined => (typeof v === "string" && v ? v.slice(0, max) : undefined);

/** Solo los campos conocidos del anuncio, como texto: lo demás que mande Meta no se guarda. */
function referidoDe(r: unknown): ReferidoMeta | undefined {
  if (typeof r !== "object" || r === null) return undefined;
  const o = r as Record<string, unknown>;
  const referido: ReferidoMeta = {};
  for (const clave of ["source_type", "source_id", "source_url", "headline", "body", "ctwa_clid"] as const) {
    const valor = texto(o[clave]);
    if (valor !== undefined) referido[clave] = valor;
  }
  return Object.keys(referido).length ? referido : undefined;
}

/** Lo que Meta dice de un mensaje enviado: enviado, entregado, leído o fallido (con el motivo en español). */
function cambioDe(e: EstadoMeta): CambioEntrega | null {
  const estado = ESTADOS[e?.status];
  if (!estado || typeof e.id !== "string" || !e.id) return null;
  const cambio: CambioEntrega = { wamid: e.id, estado, ts: Number(e.timestamp) * 1000 || Date.now() };
  if (estado === "fallido") {
    const error = e.errors?.[0];
    cambio.fallo = explicarMeta(typeof error?.code === "number" ? error.code : undefined, error?.title).titulo;
  }
  return cambio;
}

export interface OpcionesWebhook {
  /** Modo prueba (WhatsApp por QR): solo los números permitidos. */
  prueba: boolean;
  /** Si viene, se descarta lo que no sea de este phone_number_id. */
  numeroEsperado?: string;
}

/** Procesa el cuerpo ya autenticado. Contesta 200 al momento; los mensajes se contestan en segundo plano. */
export async function procesarWebhookMeta(cuerpo: string, opciones: OpcionesWebhook): Promise<Response> {
  const prueba = opciones.prueba;
  let datos: { entry?: { changes?: { value?: ValorMeta }[] }[] };
  try {
    datos = JSON.parse(cuerpo);
  } catch {
    return new Response("JSON no válido", { status: 400 });
  }

  const recibidoEn = Date.now();
  let valores = (datos.entry ?? []).flatMap((entrada) => (entrada?.changes ?? []).map((cambio) => cambio?.value));
  // Sin firma de tu app (coexistencia): solo cuenta lo que es de tu número.
  if (opciones.numeroEsperado) valores = valores.filter((v) => v?.metadata?.phone_number_id === opciones.numeroEsperado);
  // La prueba de la firma (Ajustes → Conexiones) manda un cuerpo vacío: contesta 200, pero no cuenta como aviso de Meta.
  if (valores.some((v) => (v?.messages?.length ?? 0) > 0 || (v?.statuses?.length ?? 0) > 0 || (v?.message_echoes?.length ?? 0) > 0)) registrarWebhook("valido");

  // Los avisos de estado: nunca provocan una respuesta.
  const cambios = valores.flatMap((v) => v?.statuses ?? []).map(cambioDe).filter((c): c is CambioEntrega => c !== null);
  if (cambios.length) {
    try {
      await actualizarEntregas(cambios);
    } catch (error) {
      logError("al guardar el estado de los mensajes enviados", error);
    }
  }

  // Coexistencia: los ecos del móvil y los contactos. Nunca provocan una respuesta del asistente.
  for (const valor of valores) {
    if (!prueba && valor?.metadata?.display_phone_number) recordarNumeroNegocio(valor.metadata.display_phone_number);
    for (const eco of valor?.message_echoes ?? []) {
      try {
        await procesarEco(eco);
      } catch (error) {
        logError("al guardar um mensagem enviada pelo telemóvel", error);
      }
    }
    if (valor?.state_sync?.length) {
      try {
        const n = await procesarContactos(valor.state_sync);
        if (n) log(`Contactos do telemóvel sincronizados: ${n}`);
      } catch (error) {
        logError("al guardar os contactos do telemóvel", error);
      }
    }
  }

  // Los contactos guardados en el móvil que no son clientes del CRM: se guardan, pero el asistente no les
  // contesta hasta que el dueño lo decide (lib/proceso.ts).
  const coexistencia = prueba ? null : await leerCoexistencia().catch(() => null);
  const perfilId = coexistencia?.ignorarContactos && coexistencia.contactos > 0 ? (await configuracionActiva()).perfil.id : null;

  for (const valor of valores) {
    for (const mensaje of valor?.messages ?? []) {
      if (mensaje.type === "edit") {
        // O cliente editou uma mensagem no WhatsApp: no CRM fica o texto novo, marcado «editada».
        const original = mensaje.edit?.original_message_id;
        const m = mensaje.edit?.message;
        const novo = m?.text?.body ?? m?.image?.caption ?? m?.video?.caption ?? m?.document?.caption;
        if (original && typeof novo === "string" && !prueba) await editarTextoMensagem(original, novo).catch((e) => logError("ao guardar uma edição", e));
        continue;
      }
      if (mensaje.type === "reaction") {
        // El cliente reacciona con un emoji a un mensaje: se pinta debajo; un emoji vacío la quita.
        const id = mensaje.reaction?.message_id;
        if (id && !prueba) await definirReacao(id, mensaje.reaction?.emoji || null, "cliente").catch((e) => logError("ao guardar uma reação", e));
        continue;
      }
      let contactoTelemovel = false;
      if (perfilId) {
        const tel = unificarTelefono(String(mensaje.from ?? ""));
        contactoTelemovel = (await esContactoTelemovel(tel)) && !(await leerLead(idDeLead(tel, perfilId)));
      }
      // Modo prueba: quien no está en la lista de números permitidos no existe (ni se guarda ni se contesta).
      if (prueba && !estaPermitido(String(mensaje.from ?? ""), leerModoPrueba()?.permitidos ?? [])) continue;
      const contacto = valor?.contacts?.find((c) => c.wa_id === mensaje.from);
      const esAudio = mensaje.type === "audio" && !!mensaje.audio?.id;
      const tipoMidia = tipoDeMidia(mensaje.type);
      const archivo = tipoMidia ? (mensaje[mensaje.type as "image" | "video" | "document" | "sticker" | "audio"] as { id?: string; caption?: string; filename?: string } | undefined) : undefined;
      const midia = tipoMidia && archivo?.id ? { tipo: tipoMidia, id: archivo.id, ...(archivo.filename ? { nome: archivo.filename.slice(0, 200) } : {}) } : undefined;
      const legenda = texto(archivo?.caption, 1000);
      const referido = referidoDe(mensaje.referral);
      const entrante: Entrante = {
        wamid: mensaje.id,
        telefono: unificarTelefono(mensaje.from),
        nombrePerfil: contacto?.profile?.name ?? "",
        tipo: mensaje.type === "text" ? "texto" : esAudio ? "audio" : "otro",
        texto:
          mensaje.type === "text"
            ? (mensaje.text?.body ?? "")
            : legenda
              ? `${ETIQUETAS[mensaje.type] ?? "(mensaje)"} ${legenda}`
              : (ETIQUETAS[mensaje.type] ?? "(mensaje)"),
        ts: Number(mensaje.timestamp) * 1000,
        recibidoEn,
        ...(esAudio ? { mediaId: mensaje.audio?.id } : {}),
        ...(midia ? { midia } : {}),
        ...(mensaje.context?.id ? { respondeA: mensaje.context.id } : {}),
        ...(referido ? { referido } : {}),
        ...(contactoTelemovel ? { contactoTelemovel: true } : {}),
      };
      if (await buzon.recibir(entrante, procesarLote)) {
        log(`Mensaje de ${entrante.nombrePerfil || "cliente"}: ${recortar(entrante.texto)}`);
        // Se empieza a transcribir ya, mientras el buzón espera por si llegan más mensajes.
        if (entrante.mediaId && proveedorTranscripcion()) void transcribir(entrante.wamid, entrante.mediaId).catch(() => undefined);
        // La foto, el vídeo o el documento se guardan ya: Meta solo los da durante un tiempo.
        // La nota de voz la guarda la transcripción, que ya la descarga.
        // Una foto la descarga la IA que la mira (y la guarda); lo demás se guarda tal cual.
        else if (midia && !prueba && podeVer(midia.tipo) && !contactoTelemovel) void descreverImagem(entrante.wamid, midia, legenda ?? "");
        else if (midia && !prueba) void baixarMidia(entrante.wamid, midia);
      }
    }
  }
  return new Response("OK", { status: 200 });
}
