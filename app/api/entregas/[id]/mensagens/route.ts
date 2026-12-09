import { guardarMensagemEntrega, leerEntregaDomicilio, leerMensagensEntrega } from "@/lib/bd";
import { leerMensagemDeCuerpo } from "@/lib/entregador-servidor";
import { avisarMensagemEntrega } from "@/lib/push";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };

/** La conversación con el entregador sobre esta entrega. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  return Response.json({ ok: true, mensagens: await leerMensagensEntrega((await ctx.params).id) }, SEM_CACHE);
}

/** El equipo contesta al entregador: texto, audio o los dos. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const m = leerMensagemDeCuerpo(await request.json().catch(() => null));
  if (typeof m === "string") return Response.json({ ok: false, error: m }, { status: 400, ...SEM_CACHE });
  const entrega = await leerEntregaDomicilio(id);
  if (!entrega) return Response.json({ ok: false, error: "Essa entrega não existe" }, { status: 404, ...SEM_CACHE });
  await guardarMensagemEntrega({ entregaId: id, de: "equipa", autor: "Loja", texto: m.texto, audio: m.audio });
  void avisarMensagemEntrega(entrega, "equipa", "Loja", m.texto, !!m.audio).catch(() => {});
  return Response.json({ ok: true, mensagens: await leerMensagensEntrega(id) }, SEM_CACHE);
}
