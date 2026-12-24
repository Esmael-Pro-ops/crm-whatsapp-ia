import {
  ajustarFechoPendente,
  dinheiroDaEmpresa,
  dinheiroDosEntregadores,
  fechoPendenteTpa,
  leerConfigFinancas,
  leerEntregasDomicilio,
  leerGastoAnuncios,
  leerLancamentos,
  leerPagamentosEntregador,
  registarFechoTpa,
} from "@/lib/bd";
import { caixa, contaCronologica, repartirSaldo } from "@/lib/financas";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };

/**
 * Fecho pendente do TPA, dois gestos do dono:
 * - { valor, chaveIdempotencia }: «Fecho realizado» — fez o fecho do terminal e este valor
 *   caiu na conta; sai do pendente para «Na conta bancária». Positivo, sem passar do pendente,
 *   e idempotente em duplo clique/retry com a mesma chave.
 * - { ajustePendente }: diz quanto do caixa está pendente agora (acerto manual, ex.: TPA de
 *   antes desta função). Só reclassifica entre conta e pendente, sem inventar dinheiro: o
 *   máximo é o pendente atual mais o que está na conta.
 */
export async function POST(request: Request) {
  const corpo = (await request.json().catch(() => null)) as
    | { valor?: unknown; ajustePendente?: unknown; chaveIdempotencia?: unknown }
    | null;

  if (corpo && "ajustePendente" in corpo) {
    const valor = Number(corpo.ajustePendente);
    if (!Number.isFinite(valor) || valor < 0) {
      return Response.json({ ok: false, error: "Põe um valor de pendente válido (zero ou mais)" }, { status: 400, ...SEM_CACHE });
    }
    const [config, lancamentos, entregas, dinheiro, empresa, fechoTpa, gastoAnuncios, pagamentos] = await Promise.all([
      leerConfigFinancas(),
      leerLancamentos(),
      leerEntregasDomicilio(),
      dinheiroDosEntregadores(),
      dinheiroDaEmpresa(),
      fechoPendenteTpa(),
      leerGastoAnuncios(),
      leerPagamentosEntregador(),
    ]);
    const reparticao = repartirSaldo({
      saldoCaixa: caixa({ lancamentos, entregas, gastoAnuncios, config, pagamentos }),
      comEntregadores: dinheiro.reduce((s, d) => s + Math.max(0, d.emMao), 0),
      recebidoDosEntregadores: empresa.recebidoDosEntregadores,
      dinheiroSemEntregador: empresa.dinheiroSemEntregador,
      depositos: empresa.depositos,
      fechoPendente: fechoTpa.pendente,
      fechosTpa: fechoTpa.fechos,
      contaCronologica: contaCronologica({ entregas, lancamentos, pagamentos, gastoAnuncios, config, depositos: empresa.movimentosDepositos }),
    });
    // Pendente negativo pós-fecho com a conta a zero: ajustar para 0 tem de ser possível.
    const maximo = Math.max(0, fechoTpa.pendente + Math.max(0, reparticao.naConta));
    const pendente = await ajustarFechoPendente(valor, maximo);
    if (pendente === null) {
      return Response.json(
        { ok: false, error: `O pendente não pode passar do que há na conta mais o pendente atual (${maximo})` },
        { status: 400, ...SEM_CACHE },
      );
    }
    return Response.json({ ok: true, pendente, fechoTpa: await fechoPendenteTpa() }, SEM_CACHE);
  }

  const valor = Number(corpo?.valor);
  if (!Number.isFinite(valor) || valor <= 0) {
    return Response.json({ ok: false, error: "Põe quanto caiu na conta no fecho do TPA" }, { status: 400, ...SEM_CACHE });
  }
  const chave = typeof corpo?.chaveIdempotencia === "string" ? corpo.chaveIdempotencia : undefined;
  const registado = await registarFechoTpa(valor, Date.now(), chave);
  if (registado === null) {
    const { pendente } = await fechoPendenteTpa();
    return Response.json(
      { ok: false, error: `O fecho não pode passar do pendente atual (${pendente})` },
      { status: 400, ...SEM_CACHE },
    );
  }
  return Response.json({ ok: true, registado, fechoTpa: await fechoPendenteTpa() }, SEM_CACHE);
}
