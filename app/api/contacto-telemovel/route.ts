import { randomUUID } from "node:crypto";
import type { ErrorApi } from "@/lib/api-tipos";
import { contactoRespondesTu, guardarMutaciones, leerLead } from "@/lib/bd";
import { buzon } from "@/lib/buzon";
import { esperaDecisaoContacto, MOTIVO_CONTACTO, MOTIVO_CONTACTO_TU } from "@/lib/contacto-telemovel";
import { log } from "@/lib/log";
import { procesarLote } from "@/lib/proceso";
import type { Entrante } from "@/lib/tipos";

// Un contacto del móvil del dueño ha escrito: {leadId, responder}. Con «sí», vuelve al asistente y este
// contesta ahora a lo que había escrito; con «no», sigue con el dueño y el asistente no le contesta.

export const dynamic = "force-dynamic";

function error(status: number, mensaje: string): Response {
  return Response.json({ ok: false, error: mensaje } satisfies ErrorApi, { status });
}

export async function POST(request: Request) {
  const cuerpo = (await request.json().catch(() => null)) as { leadId?: unknown; responder?: unknown } | null;
  const lead = await leerLead(typeof cuerpo?.leadId === "string" ? cuerpo.leadId : "");
  if (!lead) return error(404, "Esse cliente já não existe");
  if (typeof cuerpo?.responder !== "boolean") return error(400, "Falta dizer se o assistente responde");
  if (!esperaDecisaoContacto(lead)) return error(409, "Já decidiste sobre esta conversa");

  if (!cuerpo.responder) {
    await contactoRespondesTu(lead.id, MOTIVO_CONTACTO, MOTIVO_CONTACTO_TU);
    log(`${lead.nombre}: contacto do telemóvel, respondes tu`);
    return Response.json({ ok: true });
  }

  await guardarMutaciones([{ t: "etapa", leadId: lead.id, ts: Date.now(), a: "asistente" }]);
  // Lo que escribió desde la última respuesta (suya o del equipo): eso es lo que contesta ahora.
  const ultimaRespuesta = lead.mensajes.findLastIndex((m) => m.de !== "cliente");
  const pendientes = lead.mensajes.slice(ultimaRespuesta + 1).filter((m) => m.de === "cliente");
  if (pendientes.length > 0) {
    const mensajes: Entrante[] = pendientes.map((m) => ({ wamid: m.id, telefono: lead.telefono, nombrePerfil: "", tipo: "texto", texto: m.texto, ts: m.ts }));
    buzon.procesarAhora({ loteId: randomUUID(), telefono: lead.telefono, mensajes }, procesarLote);
  }
  log(`${lead.nombre}: contacto do telemóvel, o assistente responde`);
  return Response.json({ ok: true });
}
