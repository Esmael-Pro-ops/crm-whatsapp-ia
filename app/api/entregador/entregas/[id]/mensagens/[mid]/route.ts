import { acaoMensagemEntrega, leerMensagensEntrega } from "@/lib/bd";
import { acaoDeCorpo, entregadorDePeticion, SIN_ENTREGADOR } from "@/lib/entregador-servidor";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };

/** O entregador edita, apaga ou reage a uma mensagem da conversa com a loja. */
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string; mid: string }> }) {
  if (!(await entregadorDePeticion(request))) return SIN_ENTREGADOR();
  const { id, mid } = await ctx.params;
  const a = acaoDeCorpo(await request.json().catch(() => null));
  if (typeof a === "string") return Response.json({ ok: false, error: a }, { status: 400, ...SEM_CACHE });
  const erro = await acaoMensagemEntrega(id, mid, "entregador", a);
  if (erro) return Response.json({ ok: false, error: erro }, { status: 409, ...SEM_CACHE });
  return Response.json({ ok: true, mensagens: await leerMensagensEntrega(id) }, SEM_CACHE);
}
