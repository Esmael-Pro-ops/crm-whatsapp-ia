import { apagarMensagem, contatosParaReencaminhar, definirReacao, leerLead } from "@/lib/bd";
import { log, logError } from "@/lib/log";
import { emojiValido } from "@/lib/midias";
import { esEjemplo } from "@/lib/negocio";
import { ErrorWhatsApp, enviarReacao } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

// Lo que se hace con un mensaje de la conversación, como en el WhatsApp Business:
//  - reagir: un emoji que también le llega al cliente por WhatsApp (emoji vacío lo quita);
//  - apagar: se quita del CRM. WhatsApp no deja borrar un mensaje en el móvil del cliente.

const error = (status: number, mensaje: string) => Response.json({ ok: false, error: mensaje }, { status });

/** Para reencaminhar: a quem se pode mandar a mensagem. */
export async function GET() {
  return Response.json({ ok: true, contatos: await contatosParaReencaminhar() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const c = (await request.json().catch(() => null)) as { leadId?: unknown; mensagemId?: unknown; acao?: unknown; emoji?: unknown } | null;
  const lead = await leerLead(typeof c?.leadId === "string" ? c.leadId : "");
  if (!lead) return error(404, "Esse cliente já não existe");
  const mensagemId = typeof c?.mensagemId === "string" ? c.mensagemId : "";
  const mensagem = lead.mensajes.find((m) => m.id === mensagemId);
  if (!mensagem) return error(404, "Essa mensagem já não existe");

  if (c?.acao === "apagar") {
    await apagarMensagem(lead.id, mensagem.id);
    log(`Mensagem apagada da conversa com ${lead.nombre} (só no CRM)`);
    return Response.json({ ok: true });
  }

  if (c?.acao === "reagir") {
    const emoji = typeof c.emoji === "string" ? c.emoji.trim() : "";
    if (emoji && !emojiValido(emoji)) return error(400, "Escolhe um emoji");
    // Só se reage no WhatsApp a mensagens que saíram ou entraram por lá (têm o id de Meta).
    const doWhatsapp = mensagem.id.startsWith("wamid.");
    if (doWhatsapp && !esEjemplo(lead)) {
      try {
        await enviarReacao(lead.telefono, mensagem.id, emoji);
      } catch (e) {
        logError("ao enviar uma reação", e);
        return error(502, e instanceof ErrorWhatsApp ? `O WhatsApp não aceitou a reação: ${e.message}` : "O WhatsApp não aceitou a reação");
      }
    }
    await definirReacao(mensagem.id, emoji || null, "loja", lead.id);
    return Response.json({ ok: true });
  }

  return error(400, "Ação desconhecida");
}
