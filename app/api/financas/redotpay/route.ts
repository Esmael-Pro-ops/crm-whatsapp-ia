import { fechaEn } from "@/lib/agenda";
import { apagarLancamento, guardarConfigFinancas, guardarLancamento, leerConfigFinancas, leerLancamentos } from "@/lib/bd";
import { configuracionActiva } from "@/lib/configuracion-servidor";
import { cambioDoDia, criarMovimentoRedotPay, erroAoApagarRedotPay, movimentosRedotPay, saldoRedotPayCentimos } from "@/lib/financas";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };
const erro = (texto: string, status = 400) => Response.json({ ok: false, error: texto }, { status, ...SEM_CACHE });

/**
 * {acao: "carregamento", dia, usd, cambio, chaveIdempotencia}: entram dólares no saldo
 * RedotPay e saem usd × câmbio Kz da caixa. {acao: "pagamento", dia, usd, chaveIdempotencia}:
 * saem dólares para a Meta, a caixa não mexe outra vez (e o custo dos anúncios fica registado
 * ao câmbio médio dos carregamentos). {acao: "ajuste", dia, saldoFinalUsd,
 * chaveIdempotencia}: acerta o saldo registado para o real da app, sem mexer na caixa.
 * O servidor relê os movimentos antes e depois: o painel mostra o saldo que ficou.
 */
export async function POST(request: Request) {
  const corpo = await request.json().catch(() => null);
  if (!corpo) return erro("Faltam os dados");
  const { config: cfg } = await configuracionActiva();
  const hoje = fechaEn(new Date(), cfg.calendario.zona).fecha;
  const [lancamentos, config] = await Promise.all([leerLancamentos(), leerConfigFinancas()]);
  const movimento = criarMovimentoRedotPay(lancamentos, corpo, hoje, Date.now(), cambioDoDia(config.cambio, hoje));
  if (typeof movimento === "string") return erro(movimento);
  if (movimento.lancamento && !movimento.jaRegistado) await guardarLancamento(movimento.lancamento);
  if (movimento.pagamentoMeta && !config.pagamentosMeta.some((p) => p.id === movimento.pagamentoMeta!.id)) {
    await guardarConfigFinancas({ pagamentosMeta: [...config.pagamentosMeta, movimento.pagamentoMeta].slice(-500) });
  }
  const relidos = await leerLancamentos();
  return Response.json(
    {
      ok: true,
      registado: !!movimento.lancamento && !movimento.jaRegistado,
      jaRegistado: movimento.jaRegistado,
      antesCentimos: movimento.antesCentimos,
      saldoCentimos: saldoRedotPayCentimos(relidos),
      movimentos: movimentosRedotPay(relidos),
    },
    SEM_CACHE,
  );
}

/** ?id=…: apaga um movimento RedotPay errado; os totais recalculam. Recusa saldo negativo. */
export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  const lancamentos = await leerLancamentos();
  const problema = erroAoApagarRedotPay(lancamentos, id);
  if (problema) return erro(problema, problema.includes("já não existe") ? 404 : 400);
  if (!(await apagarLancamento(id))) return erro("Esse movimento RedotPay já não existe", 404);
  // O pagamento à Meta ligado a este movimento sai com ele, senão o custo ficava órfão.
  const config = await leerConfigFinancas();
  if (config.pagamentosMeta.some((p) => p.id === `pm-${id}`)) {
    await guardarConfigFinancas({ pagamentosMeta: config.pagamentosMeta.filter((p) => p.id !== `pm-${id}`) });
  }
  const relidos = await leerLancamentos();
  return Response.json({ ok: true, saldoCentimos: saldoRedotPayCentimos(relidos), movimentos: movimentosRedotPay(relidos) }, SEM_CACHE);
}
