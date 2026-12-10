import { leerMidia } from "@/lib/bd";
import { cabecerasMidia } from "@/lib/midias";

export const dynamic = "force-dynamic";

/** La foto, el áudio, el vídeo o el documento de un mensaje, para verlo en la conversación. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const midia = await leerMidia((await ctx.params).id);
  if (!midia) return new Response("Este ficheiro já não está guardado", { status: 404 });
  return new Response(Buffer.from(midia.datos), { headers: cabecerasMidia(midia.mime, midia.nome) });
}
