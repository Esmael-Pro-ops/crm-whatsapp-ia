import { leerAudioMensagemEntrega } from "@/lib/bd";
import { entregadorDePeticion, respuestaAudio, SIN_ENTREGADOR } from "@/lib/entregador-servidor";

export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ id: string; mid: string }> }) {
  if (!(await entregadorDePeticion(request))) return SIN_ENTREGADOR();
  const { id, mid } = await ctx.params;
  const audio = await leerAudioMensagemEntrega(id, mid);
  return audio ? respuestaAudio(audio) : new Response("Não há áudio", { status: 404 });
}
