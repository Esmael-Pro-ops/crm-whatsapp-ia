import { leerAudioMensagemEntrega } from "@/lib/bd";
import { respuestaAudio } from "@/lib/entregador-servidor";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string; mid: string }> }) {
  const { id, mid } = await ctx.params;
  const audio = await leerAudioMensagemEntrega(id, mid);
  return audio ? respuestaAudio(audio) : new Response("Não há áudio", { status: 404 });
}
