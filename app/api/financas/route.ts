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
  calcularStock,
  cambioDoPagamento,
  custoDosAnuncios,
  despesasFixasEmFalta,
  faturamentoPorDia,
  faturamentoPorProduto,
  ganhosDosEntregadores,
  lancamentoDeCorpo,
  metaDoDia,
  repartirSaldo,
  stockComEntregador,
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
  // Los gastos fijos que ya tocan se apuntan solos; el gasto en anuncios se copia de Meta cada media hora.
  const ja = await leerLancamentos();
  for (const l of despesasFixasEmFalta(config.despesasFixas, new Set([...ja.map((x) => x.id), ...config.fixasApagadas]), hoy, Date.now())) await guardarLancamento(l);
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
      }),
      ultimosDepositos: empresa.ultimosDepositos,
      ultimosFechosTpa: fechoTpa.ultimosFechos,
      entregadores: ganhosDosEntregadores(entregas, pagamentos, entregadores.map((e) => e.nombre), config.pagamentoBaseEntregador, rangoDoPeriodo("semana", hoy)),
      lancamentos: lancamentos.filter((l) => l.data >= desde && l.data <= hasta),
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
  if (!(await apagarLancamento(id))) return Response.json({ ok: false, error: "Esse lançamento já não existe" }, { status: 404, ...SEM_CACHE });
  // Un gasto fijo borrado a mano no vuelve a aparecer ese mes.
  if (id.startsWith("fixa-")) {
    const { fixasApagadas } = await leerConfigFinancas();
    await guardarConfigFinancas({ fixasApagadas: [...fixasApagadas.filter((x) => x !== id), id].slice(-500) });
  }
  return Response.json({ ok: true }, SEM_CACHE);
}
