import { randomUUID } from "node:crypto";
import { guardarMidia, guardarMutaciones, leerLead } from "@/lib/bd";
import { configuracionParaPintar } from "@/lib/configuracion-servidor";
import { log, logError } from "@/lib/log";
import { esEjemplo } from "@/lib/negocio";
import { ventana24h } from "@/lib/hilo";
import { ErrorWhatsApp, enviarArquivo } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

// Mandar uma foto ou um documento ao cliente pelo WhatsApp, a partir da conversa (como anexar no
// WhatsApp Business). Vai em JSON com o ficheiro em base64.

const MAXIMO_FOTO = 5 * 1024 * 1024; // o limite da Meta para fotos
const MAXIMO_DOCUMENTO = 16 * 1024 * 1024;
const FOTOS = /^image\/(jpeg|png)$/;
const DOCUMENTOS = /^(application\/pdf|image\/webp|application\/(msword|vnd\.openxmlformats-officedocument\.[a-z.]+)|text\/plain)$/;

const erro = (status: number, mensagem: string) => Response.json({ ok: false, error: mensagem }, { status });

export async function POST(request: Request) {
  const c = (await request.json().catch(() => null)) as { leadId?: unknown; mime?: unknown; nome?: unknown; datos?: unknown; legenda?: unknown; respondeA?: unknown } | null;
  const lead = await leerLead(typeof c?.leadId === "string" ? c.leadId : "");
  if (!lead) return erro(404, "Esse cliente já não existe");
  if (lead.estado === "spam" || esEjemplo(lead) || lead.silenciadoEn) return erro(409, "Não se pode escrever a este cliente");
  const cfg = await configuracionParaPintar();
  if (cfg.sistema.asistente.activo && lead.estado !== "persona") return erro(409, "Enquanto o assistente lhe responde, carrega primeiro em «Fico eu com ele»");
  if (!ventana24h(lead, Date.now()).abierta) return erro(409, "Passaram 24 h desde a última mensagem dele: o WhatsApp não deixa mandar ficheiros");

  const mime = typeof c?.mime === "string" ? c.mime.toLowerCase().split(";")[0].trim() : "";
  const foto = FOTOS.test(mime);
  if (!foto && !DOCUMENTOS.test(mime)) return erro(400, "Esse tipo de ficheiro não se pode enviar (usa uma foto JPG/PNG ou um PDF)");
  let datos: Uint8Array;
  try {
    datos = new Uint8Array(Buffer.from(typeof c?.datos === "string" ? c.datos : "", "base64"));
  } catch {
    return erro(400, "O ficheiro está estragado");
  }
  if (datos.byteLength === 0) return erro(400, "O ficheiro está vazio");
  if (datos.byteLength > (foto ? MAXIMO_FOTO : MAXIMO_DOCUMENTO)) return erro(400, foto ? "A foto passa de 5 MB" : "O ficheiro passa de 16 MB");
  const nome = (typeof c?.nome === "string" ? c.nome : "ficheiro").replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "ficheiro";
  const legenda = typeof c?.legenda === "string" ? c.legenda.trim().slice(0, 1000) : "";
  const citada = typeof c?.respondeA === "string" ? lead.mensajes.find((m) => m.id === c.respondeA && m.id.startsWith("wamid.")) : undefined;

  try {
    const wamid = await enviarArquivo(lead.telefono, { tipo: foto ? "image" : "document", mime, nome, datos, legenda, respondeA: citada?.id });
    const id = wamid || `manual-${randomUUID()}`;
    const ts = Date.now();
    await guardarMutaciones([
      {
        t: "mensaje",
        leadId: lead.id,
        mensaje: {
          id,
          de: "agente",
          texto: `${foto ? "(foto)" : "(documento)"}${legenda ? ` ${legenda}` : ""}`,
          ts,
          manual: true,
          midia: foto ? "imagem" : "documento",
          entrega: wamid ? "enviado" : undefined,
          ...(citada ? { respondeA: citada.id } : {}),
        },
      },
    ]);
    await guardarMidia(id, { tipo: foto ? "imagem" : "documento", mime, nome, datos });
    log(`Ficheiro enviado a ${lead.nombre}`);
    return Response.json({ ok: true });
  } catch (e) {
    logError(`ao enviar um ficheiro a ${lead.nombre}`, e);
    return erro(502, e instanceof ErrorWhatsApp ? `Não foi enviado: ${e.message}` : "Não foi enviado");
  }
}
