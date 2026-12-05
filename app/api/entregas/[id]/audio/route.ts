import { leerAudioEntrega } from "@/lib/bd";
import { respuestaAudio } from "@/lib/entregador-servidor";

export const dynamic = "force-dynamic";

/** El audio del entregador, para escucharlo desde el panel. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const audio = await leerAudioEntrega((await ctx.params).id);
  return audio ? respuestaAudio(audio) : new Response("Não há áudio", { status: 404 });
}
