import { leerConfigFinancas, leerEntregadores, leerEntregasDomicilio, leerPagamentosEntregador, registrarPagamentoEntregador } from "@/lib/bd";
import { configuracionActiva } from "@/lib/configuracion-servidor";
import { ganhosDosEntregadores } from "@/lib/financas";
import { avisarPush } from "@/lib/push";
import { formatoImporte } from "@/lib/regional";

export const dynamic = "force-dynamic";

/** {entregador}: le has pagado todo lo que se le debía. Queda a cero en los dos lados. */
export async function POST(request: Request) {
  const c = (await request.json().catch(() => null)) as { entregador?: unknown } | null;
  const nome = typeof c?.entregador === "string" ? c.entregador.trim() : "";
  if (!nome) return Response.json({ ok: false, error: "Falta o entregador" }, { status: 400 });
  const [config, entregas, pagamentos, quem] = await Promise.all([leerConfigFinancas(), leerEntregasDomicilio(), leerPagamentosEntregador(), leerEntregadores()]);
  const g = ganhosDosEntregadores(entregas, pagamentos, [nome], config.pagamentoBaseEntregador, ["0000-00-00", "0000-00-00"]).find((x) => x.entregador === nome);
  const valor = g?.aReceber ?? 0;
  if (valor <= 0) return Response.json({ ok: false, error: "Não há nada a pagar a esse entregador" }, { status: 409 });
  await registrarPagamentoEntregador(nome, valor);
  const e = quem.find((x) => x.nombre === nome);
  if (e) {
    const { config: cfg } = await configuracionActiva();
    avisarPush({ a: "entregador", id: e.id }, { titulo: "Pagamento registado", cuerpo: `Recebeste ${formatoImporte(valor, cfg.regional.moneda)}. Obrigado!`, url: "/entregador", tag: "pagamento" });
  }
  return Response.json({ ok: true, pago: valor });
}
