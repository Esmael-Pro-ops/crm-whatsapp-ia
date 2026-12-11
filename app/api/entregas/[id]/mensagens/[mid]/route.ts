import { acaoMensagemEntrega, leerMensagensEntrega } from "@/lib/bd";
import { acaoDeCorpo } from "@/lib/entregador-servidor";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };

/** A loja edita, apaga ou reage a uma mensagem da conversa com o entregador. */
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string; mid: string }> }) {
  const { id, mid } = await ctx.params;
  const a = acaoDeCorpo(await request.json().catch(() => null));
  if (typeof a === "string") return Response.json({ ok: false, error: a }, { status: 400, ...SEM_CACHE });
  const erro = await acaoMensagemEntrega(id, mid, "equipa", a);
  if (erro) return Response.json({ ok: false, error: erro }, { status: 409, ...SEM_CACHE });
  return Response.json({ ok: true, mensagens: await leerMensagensEntrega(id) }, SEM_CACHE);
}
