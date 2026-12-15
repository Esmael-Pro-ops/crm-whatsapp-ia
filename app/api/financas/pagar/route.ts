import { leerConfigFinancas, leerEntregadores, registrarPagamentoEntregadorComDespesa } from "@/lib/bd";
import { fechaEn } from "@/lib/agenda";
import { configuracionActiva } from "@/lib/configuracion-servidor";
import { avisarPush } from "@/lib/push";
import { formatoImporte } from "@/lib/regional";

export const dynamic = "force-dynamic";

/** {entregador}: le has pagado todo lo que se le debía. Queda a cero en los dos lados y el valor cae en las despesas del mes (sin contar dos veces en lucro/caixa). */
export async function POST(request: Request) {
  const c = (await request.json().catch(() => null)) as { entregador?: unknown } | null;
  const nome = typeof c?.entregador === "string" ? c.entregador.trim() : "";
  if (!nome) return Response.json({ ok: false, error: "Falta o entregador" }, { status: 400 });
  const [config, quem, { config: cfg }] = await Promise.all([leerConfigFinancas(), leerEntregadores(), configuracionActiva()]);
  // Paga tudo o que se deve e lança a despesa do mês na mesma sentença (duplo clique não duplica).
  const valor = await registrarPagamentoEntregadorComDespesa(nome, config.pagamentoBaseEntregador, fechaEn(new Date(), cfg.calendario.zona).fecha);
  if (valor === null) return Response.json({ ok: false, error: "Não há nada a pagar a esse entregador" }, { status: 409 });
  const e = quem.find((x) => x.nombre === nome);
  if (e) {
    avisarPush({ a: "entregador", id: e.id }, { titulo: "Pagamento registado", cuerpo: `Recebeste ${formatoImporte(valor, cfg.regional.moneda)}. Obrigado!`, url: "/entregador", tag: "pagamento" });
  }
  return Response.json({ ok: true, pago: valor });
}
