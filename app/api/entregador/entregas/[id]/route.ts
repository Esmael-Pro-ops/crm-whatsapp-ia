import { definirTaxaExtra, editarEntregaDomicilio, leerEntregaDomicilio, remarcarEntregaDomicilio } from "@/lib/bd";
import { entregadorDePeticion, SIN_ENTREGADOR } from "@/lib/entregador-servidor";
import { type Pagamento, PAGAMENTOS } from "@/lib/entregas";
import { avisarDesfecho, avisarTaxaExtra } from "@/lib/push";

export const dynamic = "force-dynamic";

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const DESFECHOS = ["em_rota", "entregue", "cancelada", "imprevisto"] as const;

/** El entregador cierra una entrega: salió, entregada (con pago), cancelada, imprevisto o remarcada. */
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const entregador = await entregadorDePeticion(request);
  if (!entregador) return SIN_ENTREGADOR();
  const { id } = await ctx.params;
  const c = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!c) return Response.json({ ok: false, error: "Faltam os dados" }, { status: 400 });
  const actual = await leerEntregaDomicilio(id);
  if (!actual) return Response.json({ ok: false, error: "Essa entrega não existe" }, { status: 404 });
  const motivo = typeof c.motivo === "string" && c.motivo.trim() ? `${c.motivo.trim().slice(0, 500)} (${entregador.nombre})` : null;

  // Tasa adicional en el sitio (cliente lejos u otro sitio): se suma al total a cobrar.
  if (c.taxaExtra !== undefined) {
    const valor = typeof c.taxaExtra === "number" && Number.isInteger(c.taxaExtra) ? c.taxaExtra : NaN;
    if (!(valor >= 0 && valor <= 100_000)) return Response.json({ ok: false, error: "Escreve a taxa em Kz (de 0 a 100 000)" }, { status: 400 });
    const entrega = await definirTaxaExtra(id, valor, entregador.nombre, typeof c.motivo === "string" && c.motivo.trim() ? c.motivo.trim().slice(0, 200) : null);
    if (!entrega) return Response.json({ ok: false, error: "Só dá para mudar a taxa antes de entregar" }, { status: 409 });
    void avisarTaxaExtra(entrega, entregador.nombre).catch(() => {});
    return Response.json({ ok: true, entrega });
  }

  if (c.remarcarPara !== undefined) {
    if (typeof c.remarcarPara !== "string" || !DIA.test(c.remarcarPara)) return Response.json({ ok: false, error: "Escolhe o novo dia" }, { status: 400 });
    const nova = await remarcarEntregaDomicilio(id, c.remarcarPara, motivo, Date.now(), entregador.nombre);
    if (nova) void avisarDesfecho({ ...actual, motivo }, entregador.nombre, c.remarcarPara).catch(() => {});
    return Response.json({ ok: true, entrega: nova });
  }

  if (!DESFECHOS.includes(c.estado as (typeof DESFECHOS)[number])) return Response.json({ ok: false, error: "Estado não válido" }, { status: 400 });
  const estado = c.estado as (typeof DESFECHOS)[number];
  let pagamento: Pagamento | null | undefined;
  if (estado === "entregue") {
    if (!PAGAMENTOS.includes(c.pagamento as Pagamento)) return Response.json({ ok: false, error: "Diz como o cliente pagou" }, { status: 400 });
    pagamento = c.pagamento as Pagamento;
  }
  if ((estado === "cancelada" || estado === "imprevisto") && !motivo) {
    return Response.json({ ok: false, error: "Escreve o motivo (ou grava um áudio e escreve uma palavra)" }, { status: 400 });
  }
  const entrega = await editarEntregaDomicilio(id, { estado, entregador: entregador.nombre, ...(pagamento ? { pagamento } : {}), ...(motivo ? { motivo } : {}) });
  if (entrega) void avisarDesfecho(entrega, entregador.nombre).catch(() => {});
  return Response.json({ ok: true, entrega });
}
