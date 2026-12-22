import { guardarConfigFinancas, leerConfigFinancas, leerEntregasDomicilio, leerGastoAnuncios, leerLancamentos, leerPagamentosEntregador } from "@/lib/bd";
import { caixa } from "@/lib/financas";
import { ehDataCompleta, type DespesaFixa } from "@/lib/financas";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const MES = /^\d{4}-\d{2}$/;

const erro = (texto: string) => Response.json({ ok: false, error: texto }, { status: 400, ...SEM_CACHE });

/**
 * Cambia los ajustes de las finanzas: {pagamentoBaseEntregador}, {cambio: {desde, kz}} (añade o
 * sustituye el de ese día), {apagarCambio: desde}, {despesaFixa: {...}} (nueva o corregida),
 * {apagarDespesaFixa: id}, {contaAnuncios}.
 */
export async function POST(request: Request) {
  const c = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!c) return erro("Faltam os dados");
  const atual = await leerConfigFinancas();
  const cambios: Partial<typeof atual> = {};

  if (c.pagamentoBaseEntregador !== undefined) {
    const v = c.pagamentoBaseEntregador;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 100_000) return erro("O pagamento por entrega tem de ser em Kz (0 a 100 000)");
    cambios.pagamentoBaseEntregador = v;
  }
  if (c.cambio !== undefined) {
    const x = c.cambio as { desde?: unknown; kz?: unknown };
    if (typeof x?.desde !== "string" || !DIA.test(x.desde)) return erro("Escolhe a partir de que dia vale a taxa");
    if (typeof x.kz !== "number" || !(x.kz > 0 && x.kz < 100_000)) return erro("Escreve quantos Kz custa 1 dólar");
    cambios.cambio = [...atual.cambio.filter((y) => y.desde !== x.desde), { desde: x.desde, kz: Math.round(x.kz * 100) / 100 }].sort((a, b) => a.desde.localeCompare(b.desde));
  }
  if (typeof c.apagarCambio === "string") cambios.cambio = atual.cambio.filter((y) => y.desde !== c.apagarCambio);
  if (c.pagamentoMeta !== undefined) {
    // Um pagamento à Meta: os dólares comprados nesse dia e o que custaram em Kz.
    const x = c.pagamentoMeta as { dia?: unknown; usd?: unknown; kz?: unknown };
    if (typeof x?.dia !== "string" || !DIA.test(x.dia)) return erro("Escolhe o dia do pagamento");
    // Sem dólares: paga tudo o que estava por pagar até esse dia.
    if (x.usd !== undefined && x.usd !== null && (typeof x.usd !== "number" || !(x.usd >= 0 && x.usd <= 1_000_000))) return erro("Os dólares não são válidos");
    if (typeof x.kz !== "number" || !(x.kz > 0 && x.kz <= 10_000_000_000)) return erro("Escreve quantos Kz te custaram");
    const novo = { id: `pm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, dia: x.dia, usd: typeof x.usd === "number" ? Math.round(x.usd * 100) : 0, kz: Math.round(x.kz) };
    cambios.pagamentosMeta = [...atual.pagamentosMeta, novo].slice(-500);
  }
  if (c.saldoCaixaReal !== undefined) {
    // O dinheiro contado agora: a diferença para o calculado fica como acerto.
    const v = c.saldoCaixaReal;
    if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 100_000_000_000) return erro("Escreve o saldo de caixa em Kz");
    const real = Math.round(v * 100) / 100;
    const [lancamentos, entregas, gastoAnuncios, pagamentos] = await Promise.all([leerLancamentos(), leerEntregasDomicilio(), leerGastoAnuncios(), leerPagamentosEntregador()]);
    const calculado = caixa({ lancamentos, entregas, gastoAnuncios, pagamentos, config: { ...atual, acertoCaixa: null } });
    cambios.acertoCaixa = { valor: real, ajuste: Math.round((real - calculado) * 100) / 100, em: Date.now() };
  }
  if (c.metaDiaria !== undefined) {
    // A meta de um produto (unidades por dia); 0 tira-a.
    const x = c.metaDiaria as { produto?: unknown; meta?: unknown };
    const produto = typeof x?.produto === "string" ? x.produto.trim().slice(0, 80) : "";
    if (!produto) return erro("Escolhe o produto");
    if (typeof x.meta !== "number" || !Number.isInteger(x.meta) || x.meta < 0 || x.meta > 10_000) return erro("A meta é um número de unidades por dia");
    const outras = atual.metasDiarias.filter((m) => m.produto.toLowerCase() !== produto.toLowerCase());
    cambios.metasDiarias = x.meta > 0 ? [...outras, { produto, meta: x.meta }] : outras;
  }
  if (c.reporQuando !== undefined) {
    if (typeof c.reporQuando !== "number" || !Number.isInteger(c.reporQuando) || c.reporQuando < 0 || c.reporQuando > 1000) return erro("Escreve com quantas unidades se repõe");
    cambios.reporQuando = c.reporQuando;
  }
  if (c.cargaEntregador !== undefined) {
    // Produtos dados ao entregador (ou devolvidos, em negativo).
    const x = c.cargaEntregador as { dia?: unknown; produto?: unknown; quantidade?: unknown };
    if (typeof x?.dia !== "string" || !DIA.test(x.dia)) return erro("Escolhe o dia");
    const produto = typeof x.produto === "string" ? x.produto.trim().slice(0, 80) : "";
    if (!produto) return erro("Escolhe o produto");
    if (typeof x.quantidade !== "number" || !Number.isInteger(x.quantidade) || x.quantidade === 0 || Math.abs(x.quantidade) > 10_000) return erro("Escreve quantas unidades (negativo para devolução)");
    const nova = { id: `ce-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, dia: x.dia, produto, quantidade: x.quantidade };
    cambios.cargasEntregador = [...atual.cargasEntregador, nova].slice(-1000);
  }
  if (typeof c.apagarCarga === "string") cambios.cargasEntregador = atual.cargasEntregador.filter((x) => x.id !== c.apagarCarga);
  if (typeof c.apagarPagamentoMeta === "string") cambios.pagamentosMeta = atual.pagamentosMeta.filter((p) => p.id !== c.apagarPagamentoMeta);
  if (c.despesaFixa !== undefined) {
    const f = c.despesaFixa as Partial<DespesaFixa> & { valorUsd?: unknown };
    const descricao = typeof f?.descricao === "string" ? f.descricao.trim().slice(0, 120) : "";
    if (!descricao) return erro("Escreve o nome da despesa fixa");
    const moeda = f.moeda === "USD" ? "USD" : "KZ";
    // Em USD guarda-se o valor em dólares (cêntimos); o Kz só se sabe ao pagar, com o câmbio.
    const usdCentimos =
      typeof f.valorUsdCentimos === "number"
        ? Math.round(f.valorUsdCentimos)
        : typeof f.valorUsd === "number"
          ? Math.round(f.valorUsd * 100)
          : 0;
    if (moeda === "USD" && !(usdCentimos > 0 && usdCentimos <= 100_000_000)) return erro("Escreve o valor em dólares");
    if (moeda === "KZ" && (typeof f.valor !== "number" || !(f.valor > 0 && f.valor <= 1_000_000_000))) return erro("Escreve o valor em Kz");
    // Data completa (dia, mês e ano) em que fica a pagar; sem ela, o dia/mês antigos.
    const data = typeof (f as { data?: unknown }).data === "string" && (f as { data?: string }).data ? (f as { data: string }).data : undefined;
    if (data !== undefined && !ehDataCompleta(data)) return erro("Escolhe a data completa em que fica a pagar (dia, mês e ano)");
    const dia = data ? Number(data.slice(8, 10)) : f.dia;
    const desde = data ? data.slice(0, 7) : f.desde;
    if (typeof dia !== "number" || !Number.isInteger(dia) || dia < 1 || dia > 31) return erro("Escolhe a data completa em que fica a pagar (dia, mês e ano)");
    if (typeof desde !== "string" || !MES.test(desde)) return erro("Escolhe a partir de que mês");
    const id = typeof f.id === "string" && /^[a-z0-9]{1,20}$/.test(f.id) ? f.id : Math.random().toString(36).slice(2, 10);
    const existente = atual.despesasFixas.find((x) => x.id === id);
    const nova: DespesaFixa = {
      id,
      descricao,
      categoria: typeof f.categoria === "string" ? f.categoria.slice(0, 60) : "Outras",
      valor: moeda === "KZ" ? Math.round(f.valor as number) : (existente?.valor ?? 0),
      dia,
      desde,
      moeda,
      ...(moeda === "USD" ? { valorUsdCentimos: usdCentimos } : {}),
      // Com data completa escolhida, é ela que manda no próximo ciclo. Sem ela, editar não
      // apaga o histórico nem o próximo ciclo; uma nova fica a pagar no seu dia.
      proximaData: data ?? existente?.proximaData ?? `${desde}-${String(Math.min(dia, 28)).padStart(2, "0")}`,
      ...(existente?.pagamentos ? { pagamentos: existente.pagamentos } : {}),
    };
    cambios.despesasFixas = [...atual.despesasFixas.filter((x) => x.id !== nova.id), nova];
  }
  if (typeof c.apagarDespesaFixa === "string") cambios.despesasFixas = atual.despesasFixas.filter((x) => x.id !== c.apagarDespesaFixa);
  if (c.contaAnuncios !== undefined) {
    if (typeof c.contaAnuncios !== "string" || !/^act_\d{1,30}$/.test(c.contaAnuncios)) return erro("Essa conta de anúncios não é válida");
    cambios.contaAnuncios = c.contaAnuncios;
  }
  return Response.json({ ok: true, config: await guardarConfigFinancas(cambios) }, SEM_CACHE);
}
