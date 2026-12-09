import { guardarMensagemEntrega, leerEntregaDomicilio, leerMensagensEntrega } from "@/lib/bd";
import { entregadorDePeticion, leerMensagemDeCuerpo, SIN_ENTREGADOR } from "@/lib/entregador-servidor";
import { avisarMensagemEntrega } from "@/lib/push";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };

/** La conversación con la loja sobre esta entrega. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await entregadorDePeticion(request))) return SIN_ENTREGADOR();
  return Response.json({ ok: true, mensagens: await leerMensagensEntrega((await ctx.params).id) }, SEM_CACHE);
}

/** El entregador escribe o manda un audio a la loja. */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const entregador = await entregadorDePeticion(request);
  if (!entregador) return SIN_ENTREGADOR();
  const { id } = await ctx.params;
  const m = leerMensagemDeCuerpo(await request.json().catch(() => null));
  if (typeof m === "string") return Response.json({ ok: false, error: m }, { status: 400, ...SEM_CACHE });
  const entrega = await leerEntregaDomicilio(id);
  if (!entrega) return Response.json({ ok: false, error: "Essa entrega não existe" }, { status: 404, ...SEM_CACHE });
  await guardarMensagemEntrega({ entregaId: id, de: "entregador", autor: entregador.nombre, texto: m.texto, audio: m.audio });
  void avisarMensagemEntrega(entrega, "entregador", entregador.nombre, m.texto, !!m.audio).catch(() => {});
  return Response.json({ ok: true, mensagens: await leerMensagensEntrega(id) }, SEM_CACHE);
}
