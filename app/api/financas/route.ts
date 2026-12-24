import { fechaEn } from "@/lib/agenda";
import { sincronizarSeFaltar } from "@/lib/anuncios";
import {
  apagarLancamento,
  guardarConfigFinancas,
  dinheiroDaEmpresa,
  fechoPendenteTpa,
  dinheiroDosEntregadores,
  guardarLancamento,
  leerCatalogoEntregas,
  leerConfigFinancas,
  leerEntregadores,
  leerEntregasDomicilio,
  leerGastoAnuncios,
  leerLancamentos,
  leerPagamentosEntregador,
} from "@/lib/bd";
import { configuracionActiva } from "@/lib/configuracion-servidor";
import {
  caixa,
  calcularDashboard,
  contaCronologica,
  calcularDinheiroLivre,
  calcularStock,
  cambioDoDia,
  cambioDoPagamento,
  custoDosAnuncios,
  cambioMedioRedotPay,
  despesasFixasPendentes,
  despesasLancadasRecentes,
  erroAoApagarRedotPay,
  estadosDespesasFixas,
  faturamentoPorDia,
  faturamentoPorProduto,
  ganhosDosEntregadores,
  lancamentoDeCorpo,
  metaDoDia,
  movimentosRedotPay,
  saldoRedotPayCentimos,
  repartirSaldo,
  stockComEntregador,
  taxaAdicionalDaSemana,
} from "@/lib/financas";
import { normalizarTexto } from "@/lib/entregas";
import { rangoDoPeriodo } from "@/lib/vendas";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };
const MES = /^\d{4}-\d{2}$/;

function ultimoDia(mes: string): string {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * ?mes=AAAA-MM (por defecto, el de hoy) o ?dia=AAAA-MM-DD (solo ese día): el dashboard, la caja,
 * los entregadores, el stock y los gráficos.
 */
export async function GET(request: Request) {
  const { config: cfg } = await configuracionActiva();
  const hoy = fechaEn(new Date(), cfg.calendario.zona).fecha;
  const params = new URL(request.url).searchParams;
  const pedido = params.get("mes") ?? "";
  const diaPedido = params.get("dia") ?? "";
  const dia = DIA.test(diaPedido) ? diaPedido : null;
  const mes = dia ? dia.slice(0, 7) : MES.test(pedido) ? pedido : hoy.slice(0, 7);
  const desde = dia ?? `${mes}-01`;
  const hasta = dia ?? ultimoDia(mes);

  const config = await leerConfigFinancas();
  // As despesas fixas já não se lançam sozinhas: ficam a pagar até o dono clicar «Paguei»
  // (os lançamentos antigos ficam como despesa paga). O gasto em anúncios copia-se da Meta.
  await sincronizarSeFaltar(hoy);

  const [lancamentos, entregas, catalogo, dinheiro, empresa, fechoTpa, gastoAnuncios, pagamentos, entregadores] = await Promise.all([
    leerLancamentos(),
    leerEntregasDomicilio(),
    leerCatalogoEntregas(),
    dinheiroDosEntregadores(),
    dinheiroDaEmpresa(),
    fechoPendenteTpa(),
    leerGastoAnuncios(),
    leerPagamentosEntregador(),
    leerEntregadores(),
  ]);
  const base = { lancamentos, entregas, gastoAnuncios, config };
  const saldoCaixa = caixa({ ...base, pagamentos });
  const comEntregadores = dinheiro.reduce((s, d) => s + Math.max(0, d.emMao), 0);
  const custo = custoDosAnuncios(gastoAnuncios, config, hoy);
  const semana = rangoDoPeriodo("semana", hoy);
  const ganhos = ganhosDosEntregadores(entregas, pagamentos, entregadores.map((e) => e.nombre), config.pagamentoBaseEntregador, semana);
  // «Dinheiro livre» é sempre de agora, mesmo a ver outro mês: custo do vendido do mês corrente,
  // devido aos entregadores, anúncios ainda por pagar e despesas fixas a pagar.
  const mesAtual = hoy.slice(0, 7);
  const custoProdutosMes = calcularDashboard(base, `${mesAtual}-01`, ultimoDia(mesAtual), hoy).custoProdutos;
  const pendentesFixas = despesasFixasPendentes(config.despesasFixas, lancamentos, hoy, custo.cambioAtual || cambioDoDia(config.cambio, hoy), new Set(config.fixasApagadas));
  const dinheiroLivre = calcularDinheiroLivre({
    saldoCaixa,
    devidoEntregadores: ganhos.reduce((s, g) => s + Math.max(0, g.aReceber), 0),
    custoProdutosMes,
    anunciosPorPagar: custo.porPagar?.kz ?? 0,
    despesasFixasPorPagar: pendentesFixas.reduce((s, p) => s + p.valorKzEstimado, 0),
  });
  return Response.json(
    {
      ok: true,
      mes,
      dia,
      hoy,
      moeda: cfg.regional.moneda,
      dashboard: calcularDashboard(base, desde, hasta, hoy),
      saldoCaixa,
      comEntregadores,
      // Onde está o saldo: entregadores, em mão com a empresa, fecho pendente do TPA e conta.
      reparticao: repartirSaldo({
        saldoCaixa,
        comEntregadores,
        recebidoDosEntregadores: empresa.recebidoDosEntregadores,
        dinheiroSemEntregador: empresa.dinheiroSemEntregador,
        depositos: empresa.depositos,
        fechoPendente: fechoTpa.pendente,
        fechosTpa: fechoTpa.fechos,
        contaCronologica: contaCronologica({ entregas, lancamentos, pagamentos, gastoAnuncios, config, depositos: empresa.movimentosDepositos }),
      }),
      ultimosDepositos: empresa.ultimosDepositos,
      ultimosFechosTpa: fechoTpa.ultimosFechos,
      dinheiroLivre,
      // Saldo RedotPay em dólares, à parte do Saldo de caixa: carregamentos tiram Kz da caixa,
      // pagamentos e ajustes só mexem nos dólares. Histórico recente para apagar erros.
      redotpay: {
        saldoCentimos: saldoRedotPayCentimos(lancamentos),
        cambioMedio: Math.round(cambioMedioRedotPay(lancamentos) * 100) / 100,
        movimentos: movimentosRedotPay(lancamentos),
      },
      // Só informativa, dentro do Saldo de caixa: a taxa adicional já está nos ganhos do
      // entregador, não muda caixa, lucro nem «Dinheiro livre».
      taxaAdicionalSemana: taxaAdicionalDaSemana(entregas, semana),
      despesasFixasPendentes: pendentesFixas,
      // Todas as fixas com as datas para mostrar: a pagar desde, paga em e quando volta.
      despesasFixas: estadosDespesasFixas(config.despesasFixas, lancamentos, hoy, custo.cambioAtual || cambioDoDia(config.cambio, hoy), new Set(config.fixasApagadas)),
      entregadores: ganhos,
      lancamentos: lancamentos.filter((l) => l.data >= desde && l.data <= hasta),
      // As despesas lançadas à mão, recentes primeiro e sem depender do mês a ver: a lista
      // com «Apagar» abaixo do formulário, como os produtos dados ao entregador.
      despesasLancadas: despesasLancadasRecentes(lancamentos),
      // Um produto que já não se vende (fora do catálogo) e sem stock não aparece.
      stock: calcularStock(lancamentos, entregas, catalogo.productos.map((p) => p.nombre)).filter(
        (s) => s.stock !== 0 || catalogo.productos.some((p) => normalizarTexto(p.nombre) === normalizarTexto(s.produto)),
      ),
      produtos: catalogo.productos.map((p) => p.nombre),
      fornecedores: [...new Set(lancamentos.map((l) => l.fornecedor).filter(Boolean))].slice(0, 50),
      config,
      cambioHoje: custo.cambioAtual,
      graficos: {
        metaHoje: metaDoDia(entregas, config.metasDiarias, dia ?? hoy),
        // O faturamento de cada dia do mês (para o gráfico; com um dia escolhido, o mês dele).
        porDia: faturamentoPorDia(entregas, `${mes}-01`, ultimoDia(mes)),
        comEntregador: stockComEntregador(entregas, config.cargasEntregador, config.reporQuando),
        porProduto: faturamentoPorProduto(entregas, desde, hasta),
        cargas: [...config.cargasEntregador].sort((a, b) => b.dia.localeCompare(a.dia) || b.id.localeCompare(a.id)).slice(0, 30),
      },
      meta: {
        porPagar: custo.porPagar,
        cambioAtual: Math.round(custo.cambioAtual * 100) / 100,
        pagamentos: [...config.pagamentosMeta]
          .sort((a, b) => b.dia.localeCompare(a.dia) || b.id.localeCompare(a.id))
          .slice(0, 30)
          .map((p) => ({ ...p, cambio: Math.round((custo.taxas.get(p.id) ?? cambioDoPagamento(p)) * 100) / 100 })),
      },
      anunciosAtualizado: gastoAnuncios.reduce((m, g) => Math.max(m, g.atualizadoEm), 0) || null,
    },
    SEM_CACHE,
  );
}

/** Un lanzamiento nuevo o corregido. */
export async function POST(request: Request) {
  const l = lancamentoDeCorpo(await request.json().catch(() => null), Date.now());
  if (typeof l === "string") return Response.json({ ok: false, error: l }, { status: 400, ...SEM_CACHE });
  await guardarLancamento(l);
  return Response.json({ ok: true, lancamento: l }, SEM_CACHE);
}

/** ?id=…: borra un lanzamiento. */
export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  // Movimento RedotPay: mesma proteção do cartão (nunca saldo negativo) e o pagamento à Meta
  // ligado sai com ele, mesmo apagando pela lista geral de lançamentos.
  const lancamentos = await leerLancamentos();
  if (lancamentos.some((l) => l.id === id && l.tipo === "redotpay")) {
    const problema = erroAoApagarRedotPay(lancamentos, id);
    if (problema) return Response.json({ ok: false, error: problema }, { status: 400, ...SEM_CACHE });
    if (!(await apagarLancamento(id))) return Response.json({ ok: false, error: "Esse lançamento já não existe" }, { status: 404, ...SEM_CACHE });
    const config = await leerConfigFinancas();
    if (config.pagamentosMeta.some((p) => p.id === `pm-${id}`)) {
      await guardarConfigFinancas({ pagamentosMeta: config.pagamentosMeta.filter((p) => p.id !== `pm-${id}`) });
    }
    return Response.json({ ok: true }, SEM_CACHE);
  }
  if (!(await apagarLancamento(id))) return Response.json({ ok: false, error: "Esse lançamento já não existe" }, { status: 404, ...SEM_CACHE });
  // Un gasto fijo borrado a mano no vuelve a aparecer ese mes.
  if (id.startsWith("fixa-")) {
    const { fixasApagadas } = await leerConfigFinancas();
    await guardarConfigFinancas({ fixasApagadas: [...fixasApagadas.filter((x) => x !== id), id].slice(-500) });
  }
  return Response.json({ ok: true }, SEM_CACHE);
}
