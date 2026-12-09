import { type Entrega, normalizarTexto } from "./entregas";

// Las finanzas de la loja: las ventas salen solas de las entregas entregadas; a mano se apuntan las
// compras de producto (con proveedor y cantidad, que suman stock), los gastos y otras entradas.
// Sin imports del servidor: lo usan el panel y las rutas.

export const TIPOS_LANCAMENTO = ["compra", "despesa", "entrada"] as const;
export type TipoLancamento = (typeof TIPOS_LANCAMENTO)[number];

export const CATEGORIAS_DESPESA = ["Transporte e entregas", "Publicidade", "Salários", "Internet e telefone", "Embalagens", "Renda", "Outras"] as const;

export interface Lancamento {
  id: string;
  tipo: TipoLancamento;
  /** AAAA-MM-DD */
  data: string;
  descricao: string;
  categoria: string;
  /** Solo compras: a quien se compró. */
  fornecedor: string;
  /** Solo compras: qué producto y cuántas unidades (suman al stock). */
  produto: string;
  quantidade: number;
  /** Total en Kz (entero). */
  valor: number;
  criadoEm: number;
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;

/** Lo que llega del panel, revisado: el lanzamiento, o el texto del error. */
export function lancamentoDeCorpo(c: unknown, agora: number): Lancamento | string {
  const x = c as Record<string, unknown> | null;
  if (!x) return "Faltam os dados";
  const tipo = x.tipo as TipoLancamento;
  if (!TIPOS_LANCAMENTO.includes(tipo)) return "Escolhe o tipo: compra, despesa ou entrada";
  const data = typeof x.data === "string" ? x.data : "";
  if (!DIA.test(data)) return "Escolhe a data";
  const valor = typeof x.valor === "number" ? Math.round(x.valor) : NaN;
  if (!(valor >= 0 && valor <= 1_000_000_000)) return "Escreve o valor em Kz";
  const texto = (k: string, max = 200) => (typeof x[k] === "string" ? (x[k] as string).trim().slice(0, max) : "");
  const quantidade = typeof x.quantidade === "number" && Number.isInteger(x.quantidade) ? x.quantidade : 0;
  if (quantidade < 0 || quantidade > 1_000_000) return "A quantidade não é válida";
  const l: Lancamento = {
    id: typeof x.id === "string" && /^[a-z0-9-]{1,60}$/.test(x.id) ? x.id : `l-${agora}-${Math.random().toString(36).slice(2, 8)}`,
    tipo,
    data,
    descricao: texto("descricao", 300),
    categoria: tipo === "despesa" ? texto("categoria", 60) || "Outras" : texto("categoria", 60),
    fornecedor: tipo === "compra" ? texto("fornecedor", 120) : "",
    produto: tipo === "compra" ? texto("produto", 120) : "",
    quantidade: tipo === "compra" ? quantidade : 0,
    valor,
    criadoEm: agora,
  };
  if (tipo === "compra" && !l.produto && !l.descricao) return "Diz o que compraste (produto ou descrição)";
  if (tipo !== "compra" && !l.descricao) return "Escreve uma descrição";
  return l;
}

export interface ResumoFinancas {
  /** Lo cobrado en entregas entregadas (con sus tasas). */
  vendas: number;
  entregasEntregues: number;
  outrasEntradas: number;
  compras: number;
  despesas: number;
  /** Ventas y entradas, menos compras y gastos. */
  lucro: number;
  porCategoria: { categoria: string; valor: number }[];
}

/** Los números de un intervalo de días (AAAA-MM-DD, ambos incluidos). */
export function resumirFinancas(lancamentos: Lancamento[], entregas: Entrega[], desde: string, hasta: string): ResumoFinancas {
  const dentro = (d: string) => d >= desde && d <= hasta;
  const entregues = entregas.filter((e) => e.estado === "entregue" && dentro(e.dia));
  const ls = lancamentos.filter((l) => dentro(l.data));
  const soma = (t: TipoLancamento) => ls.filter((l) => l.tipo === t).reduce((s, l) => s + l.valor, 0);
  const vendas = entregues.reduce((s, e) => s + e.total, 0);
  const outrasEntradas = soma("entrada");
  const compras = soma("compra");
  const despesas = soma("despesa");
  const cats = new Map<string, number>();
  for (const l of ls) if (l.tipo === "despesa") cats.set(l.categoria || "Outras", (cats.get(l.categoria || "Outras") ?? 0) + l.valor);
  return {
    vendas,
    entregasEntregues: entregues.length,
    outrasEntradas,
    compras,
    despesas,
    lucro: vendas + outrasEntradas - compras - despesas,
    porCategoria: [...cats].map(([categoria, valor]) => ({ categoria, valor })).sort((a, b) => b.valor - a.valor),
  };
}

/** Todo lo que ha entrado menos todo lo que ha salido, desde el principio. */
export function saldoDeCaixa(lancamentos: Lancamento[], entregas: Entrega[]): number {
  const r = resumirFinancas(lancamentos, entregas, "0000-00-00", "9999-99-99");
  return r.lucro;
}

export interface LinhaStock {
  produto: string;
  comprado: number;
  vendido: number;
  stock: number;
  /** Lo que costó, de media, cada unidad comprada (0 si no se sabe). */
  custoMedio: number;
}

/**
 * Stock por producto: lo comprado (compras con producto y cantidad) menos lo vendido (entregas
 * entregadas). Los productos del catálogo salen siempre, aunque aún no haya compras.
 */
export function calcularStock(lancamentos: Lancamento[], entregas: Entrega[], produtosDoCatalogo: string[]): LinhaStock[] {
  const linhas = new Map<string, LinhaStock & { gasto: number; nome: string }>();
  const linha = (nome: string) => {
    const k = normalizarTexto(nome);
    let l = linhas.get(k);
    if (!l) linhas.set(k, (l = { produto: nome, nome, comprado: 0, vendido: 0, stock: 0, custoMedio: 0, gasto: 0 }));
    return l;
  };
  for (const p of produtosDoCatalogo) linha(p);
  for (const l of lancamentos) {
    if (l.tipo !== "compra" || !l.produto || l.quantidade <= 0) continue;
    const x = linha(l.produto);
    x.comprado += l.quantidade;
    x.gasto += l.valor;
  }
  for (const e of entregas) if (e.estado === "entregue") linha(e.producto).vendido += e.cantidad;
  return [...linhas.values()].map(({ produto, comprado, vendido, gasto }) => ({ produto, comprado, vendido, stock: comprado - vendido, custoMedio: comprado > 0 ? Math.round(gasto / comprado) : 0 }));
}
