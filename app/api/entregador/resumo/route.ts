import { fechaEn } from "@/lib/agenda";
import { dinheiroDoEntregador, leerConfigFinancas, leerEntregasDomicilio, leerPagamentosEntregador } from "@/lib/bd";
import { ganhoDaEntrega, ganhosDosEntregadores } from "@/lib/financas";
import { configuracionActiva } from "@/lib/configuracion-servidor";
import { entregadorDePeticion, SIN_ENTREGADOR } from "@/lib/entregador-servidor";
import { PERIODOS_ENTREGADOR, rangoDoPeriodo, resumirDoEntregador, type PeriodoEntregador } from "@/lib/vendas";

export const dynamic = "force-dynamic";

/** El resumen del entregador que pregunta: lo del día, la semana o el mes, y lo que trae en mano. */
export async function GET(request: Request) {
  const entregador = await entregadorDePeticion(request);
  if (!entregador) return SIN_ENTREGADOR();
  const { config } = await configuracionActiva();
  const hoy = fechaEn(new Date(), config.calendario.zona).fecha;
  const pedido = new URL(request.url).searchParams.get("periodo");
  const periodo: PeriodoEntregador = (PERIODOS_ENTREGADOR as readonly string[]).includes(pedido ?? "") ? (pedido as PeriodoEntregador) : "dia";
  const [desde, hasta] = rangoDoPeriodo(periodo, hoy);
  const entregas = await leerEntregasDomicilio({ desde, hasta });
  const dinheiro = await dinheiroDoEntregador(entregador.nombre);
  // Lo que gana: el fijo por entrega, la tasa de la zona y la adicional; y lo que aún no le han pagado.
  const [fin, todas, pagamentos] = await Promise.all([leerConfigFinancas(), leerEntregasDomicilio(), leerPagamentosEntregador()]);
  const dele = entregas.filter((e) => e.estado === "entregue" && (e.entregador ?? "").trim() === entregador.nombre);
  const ganho = dele.reduce((s, e) => s + ganhoDaEntrega(e, fin.pagamentoBaseEntregador), 0);
  const conta = ganhosDosEntregadores(todas, pagamentos, [entregador.nombre], fin.pagamentoBaseEntregador, [desde, hasta]).find((g) => g.entregador === entregador.nombre);
  return Response.json(
    {
      ok: true,
      periodo,
      desde,
      hasta,
      entregador: entregador.nombre,
      moneda: config.regional.moneda,
      resumo: resumirDoEntregador(entregas, entregador.nombre, desde, hasta),
      emMao: dinheiro.emMao,
      ganho,
      aReceber: conta?.aReceber ?? 0,
      ultimoPagamento: conta?.ultimoPagamento ?? null,
      ultimoAcerto: dinheiro.ultimoAcerto,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
