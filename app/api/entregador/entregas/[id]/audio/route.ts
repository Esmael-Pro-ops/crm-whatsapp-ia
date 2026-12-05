import { guardarAudioEntrega, leerAudioEntrega } from "@/lib/bd";
import { entregadorDePeticion, leerAudioDeCuerpo, respuestaAudio, SIN_ENTREGADOR } from "@/lib/entregador-servidor";

export const dynamic = "force-dynamic";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await entregadorDePeticion(request))) return SIN_ENTREGADOR();
  const { id } = await ctx.params;
  const audio = leerAudioDeCuerpo(await request.json().catch(() => null));
  if (typeof audio === "string") return Response.json({ ok: false, error: audio }, { status: 400 });
  if (!(await guardarAudioEntrega(id, audio.mime, audio.datos))) return Response.json({ ok: false, error: "Essa entrega não existe" }, { status: 404 });
  return Response.json({ ok: true });
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await entregadorDePeticion(request))) return SIN_ENTREGADOR();
  const audio = await leerAudioEntrega((await ctx.params).id);
  return audio ? respuestaAudio(audio) : new Response("Não há áudio", { status: 404 });
}
