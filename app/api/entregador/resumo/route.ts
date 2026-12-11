import { fechaEn, sumarDias } from "@/lib/agenda";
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
  // Para motivar: os últimos 7 dias, o melhor dia de sempre e esta semana contra a passada.
  const minhas = todas.filter((e) => e.estado === "entregue" && (e.entregador ?? "").trim() === entregador.nombre);
  const porDiaMap = new Map<string, { entregas: number; ganho: number }>();
  for (const e of minhas) {
    const x = porDiaMap.get(e.dia) ?? { entregas: 0, ganho: 0 };
    x.entregas += 1;
    x.ganho += ganhoDaEntrega(e, fin.pagamentoBaseEntregador);
    porDiaMap.set(e.dia, x);
  }
  const ultimos7 = Array.from({ length: 7 }, (_, i) => sumarDias(hoy, i - 6)).map((dia) => ({ dia, ...(porDiaMap.get(dia) ?? { entregas: 0, ganho: 0 }) }));
  let recorde = { dia: "", entregas: 0 };
  for (const [dia, x] of porDiaMap) if (x.entregas > recorde.entregas) recorde = { dia, entregas: x.entregas };
  const [semIni, semFim] = rangoDoPeriodo("semana", hoy);
  const somar = (de: string, ate: string) => minhas.filter((e) => e.dia >= de && e.dia <= ate).reduce((s, e) => s + ganhoDaEntrega(e, fin.pagamentoBaseEntregador), 0);
  const estaSemana = somar(semIni, semFim);
  const semanaPassada = somar(sumarDias(semIni, -7), sumarDias(semIni, -1));
  const r = resumirDoEntregador(entregas, entregador.nombre, desde, hasta);
  const tentativas = r.entregues + r.falhadas;
  return Response.json(
    {
      ok: true,
      periodo,
      ultimos7,
      recorde,
      hojeEntregas: porDiaMap.get(hoy)?.entregas ?? 0,
      estaSemana,
      semanaPassada,
      taxaSucesso: tentativas ? Math.round((r.entregues / tentativas) * 100) : null,
      desde,
      hasta,
      entregador: entregador.nombre,
      moneda: config.regional.moneda,
      resumo: r,
      emMao: dinheiro.emMao,
      ganho,
      aReceber: conta?.aReceber ?? 0,
      ultimoPagamento: conta?.ultimoPagamento ?? null,
      ultimoAcerto: dinheiro.ultimoAcerto,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
