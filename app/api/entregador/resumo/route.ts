import { fechaEn } from "@/lib/agenda";
import { dinheiroDoEntregador, leerEntregasDomicilio } from "@/lib/bd";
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
      ultimoAcerto: dinheiro.ultimoAcerto,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
