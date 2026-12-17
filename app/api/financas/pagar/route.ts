import { leerConfigFinancas, leerEntregadores, registrarPagamentoEntregadorComDespesa } from "@/lib/bd";
import { fechaEn } from "@/lib/agenda";
import { configuracionActiva } from "@/lib/configuracion-servidor";
import { avisarPush } from "@/lib/push";
import { formatoImporte } from "@/lib/regional";

export const dynamic = "force-dynamic";

/** {entregador, valorEsperado}: paga exatamente o valor confirmado no ecrã e lança a despesa do mês (sem contar duas vezes em lucro/caixa). Se o devido baixou entretanto, recusa. */
export async function POST(request: Request) {
  const c = (await request.json().catch(() => null)) as { entregador?: unknown; valorEsperado?: unknown } | null;
  const nome = typeof c?.entregador === "string" ? c.entregador.trim() : "";
  if (!nome) return Response.json({ ok: false, error: "Falta o entregador" }, { status: 400 });
  const esperado = Number(c?.valorEsperado);
  if (!Number.isFinite(esperado) || esperado <= 0) {
    return Response.json({ ok: false, error: "Confirma o valor do pagamento no ecrã" }, { status: 400 });
  }
  const [config, quem, { config: cfg }] = await Promise.all([leerConfigFinancas(), leerEntregadores(), configuracionActiva()]);
  const valor = await registrarPagamentoEntregadorComDespesa(
    nome,
    config.pagamentoBaseEntregador,
    fechaEn(new Date(), cfg.calendario.zona).fecha,
    Date.now(),
    esperado,
  );
  if (valor === null) {
    return Response.json(
      { ok: false, error: "O valor a pagar mudou entretanto. Atualiza o ecrã e confirma outra vez." },
      { status: 409 },
    );
  }
  const e = quem.find((x) => x.nombre === nome);
  if (e) {
    avisarPush({ a: "entregador", id: e.id }, { titulo: "Pagamento registado", cuerpo: `Recebeste ${formatoImporte(valor, cfg.regional.moneda)}. Obrigado!`, url: "/entregador", tag: "pagamento" });
  }
  return Response.json({ ok: true, pago: valor });
}
