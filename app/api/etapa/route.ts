import { randomUUID } from "node:crypto";
import type { ErrorApi } from "@/lib/api-tipos";
import { estadosEntregasDoLead, guardarMutaciones, leerLead, reclamarRespostaAoDevolver } from "@/lib/bd";
import { buzon } from "@/lib/buzon";
import { configuracionParaPintar } from "@/lib/configuracion-servidor";
import { decidirRespostaAoDevolver } from "@/lib/devolver-assistente";
import { log } from "@/lib/log";
import { momentoDeHueco } from "@/lib/negocio";
import { procesarLote } from "@/lib/proceso";
import type { Entrante, EstadoLead, Lead } from "@/lib/tipos";

// La etapa que cambia el dueño desde la pastilla de la ficha: «Lo llevo yo», «Devolver a tu
// asistente», «Es publicidad» y «No es publicidad». A un cliente de ejemplo también: no se le envía
// nada. El historial y el aviso en tiempo real los pone la mutación.

export const dynamic = "force-dynamic";

const DESTINOS = ["asistente", "persona", "spam", "no-spam"] as const;
type Destino = (typeof DESTINOS)[number];

const CON_EL_ASISTENTE: EstadoLead[] = ["nuevo", "conversacion", "visita"];

/** Desde dónde se puede ir a cada etapa. Con un cierre, solo se reabre. */
const PERMITIDO: Record<Destino, (l: Lead) => boolean> = {
  persona: (l) => CON_EL_ASISTENTE.includes(l.estado) && !l.cierre,
  asistente: (l) => l.estado === "persona" && !l.cierre,
  spam: (l) => l.estado !== "spam" && !l.cierre,
  "no-spam": (l) => l.estado === "spam",
};

const LINEA_LOG: Record<Destino, string> = {
  persona: "Lo llevas tú",
  asistente: "Devuelto a tu asistente",
  spam: "Es publicidad",
  "no-spam": "No es publicidad",
};

function error(status: number, mensaje: string): Response {
  return Response.json({ ok: false, error: mensaje } satisfies ErrorApi, { status });
}

export async function POST(request: Request) {
  const leido = (await request.json().catch(() => null)) as unknown;
  const cuerpo = (typeof leido === "object" && leido !== null && !Array.isArray(leido) ? leido : {}) as Record<string, unknown>;

  const lead = await leerLead(typeof cuerpo.leadId === "string" ? cuerpo.leadId : "");
  if (!lead) return error(404, "Ese cliente ya no existe");
  if (!DESTINOS.includes(cuerpo.a as Destino)) return error(400, "No sé a qué etapa pasarlo");
  const a = cuerpo.a as Destino;
  if (!PERMITIDO[a](lead)) return error(409, "Ese cambio no se puede hacer desde aquí");

  const ts = Date.now();
  if (a === "persona") {
    await guardarMutaciones([{ t: "etapa", leadId: lead.id, ts, a: "persona", motivo: "Lo llevas tú desde el panel" }]);
    // Después de guardar: si el asistente le estaba preparando una respuesta, se cancela antes de enviarla.
    buzon.tomarControl(lead.telefono, procesarLote);
  } else if (a === "spam") {
    const cfg = await configuracionParaPintar();
    const anularCita = !!lead.visita && momentoDeHueco(lead.visita.id, cfg.calendario.zona) > ts;
    await guardarMutaciones([{ t: "etapa", leadId: lead.id, ts, a: "spam", anularCita }]);
  } else if (a === "asistente") {
    await guardarMutaciones([{ t: "etapa", leadId: lead.id, ts, a }]);
    // Devolver responde já ao pedido que ficou pendente (o que fez passar a conversa à equipa,
    // mesmo antes da frase de passagem), sem esperar que o cliente escreva outra vez. Só dentro
    // da janela de 24 h, assistente ligado e sem entrega registada; fora disso fica só religada.
    // Uma única tentativa por devolução: a chave reclamada trava cliques repetidos.
    const cfg = await configuracionParaPintar();
    const decisao = decidirRespostaAoDevolver(lead, {
      agora: ts,
      assistenteActivo: cfg.sistema.asistente.activo,
      frasePase: cfg.agente.frases.pase,
      // Se não der para ler as entregas, não se responde já: religar chega, inventar não.
      estadosEntregas: await estadosEntregasDoLead(lead.id).catch(() => ["agendada"]),
    });
    if (decisao.responder) {
      const ultimoPendente = decisao.pendentes[decisao.pendentes.length - 1];
      const chave = `devolver-responder-${lead.id}-${lead.cambioEstadoEn}-${ultimoPendente.id}`;
      if (await reclamarRespostaAoDevolver(lead.id, chave, ts)) {
        const mensajes: Entrante[] = decisao.pendentes.map((m) => ({
          wamid: m.id,
          telefono: lead.telefono,
          nombrePerfil: "",
          tipo: "texto",
          texto: m.texto,
          ts: m.ts,
        }));
        buzon.procesarAhora(
          { loteId: randomUUID(), telefono: lead.telefono, mensajes, reprocesso: { pendenteIds: decisao.pendentes.map((m) => m.id) } },
          procesarLote,
        );
        log(`${lead.nombre}: devolvido ao assistente, a responder ao pendente`);
      }
    } else if (decisao.pendentes.length > 0) {
      log(`${lead.nombre}: devolvido ao assistente sem responder já (${decisao.motivo})`);
    }
  } else {
    await guardarMutaciones([{ t: "etapa", leadId: lead.id, ts, a }]);
  }
  log(`${lead.nombre}: ${LINEA_LOG[a]} (desde el panel)`);
  return Response.json({ ok: true });
}
