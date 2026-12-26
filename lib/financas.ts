import { itensDaEntrega, reparticaoDePagamento, type Entrega, normalizarTexto } from "./entregas";

// Las finanzas de la loja: las ventas salen solas de las entregas entregadas; a mano se apuntan las
// compras de producto (con proveedor y cantidad, que suman stock), los gastos y otras entradas.
// Sin imports del servidor: lo usan el panel y las rutas.

export const TIPOS_LANCAMENTO = ["compra", "despesa", "entrada"] as const;
export type TipoLancamentoManual = (typeof TIPOS_LANCAMENTO)[number];
/** «ajuste»: acerto direto de stock, sem dinheiro; só nasce do ajuste de stock, nunca do formulário. */
/** «redotpay»: movimentos do saldo RedotPay em dólares; só nascem do cartão RedotPay. */
export type TipoLancamento = TipoLancamentoManual | "ajuste" | "redotpay";

/** Gastos personales del dueño: salen de la caja, pero no son de la empresa (no cuentan en el beneficio). */
export const CATEGORIA_PESSOAL = "Pessoal (retiradas do dono)";

/**
 * A despesa que nasce do botão «Paguei» (pagamento dos entregadores): aparece nas despesas e nos
 * lançamentos do mês do pagamento, mas NÃO volta a baixar o lucro nem a caixa — o custo do
 * entregador já baixa o lucro na entrega (ganhoDaEntrega) e o dinheiro já sai da caixa pelo
 * registo em pagamentos_entregador. Sem esta categoria à parte, o mesmo valor contava duas vezes.
 * Não está em CATEGORIAS_DESPESA: não se lança à mão, só pelo «Paguei».
 */
export const CATEGORIA_PAGAMENTO_ENTREGADOR = "Pagamento a entregadores";
export const CATEGORIAS_DESPESA = ["Transporte e entregas", "Publicidade", "Salários", "Salário do dono", "Internet e telefone", "Embalagens", "Renda", "Outras", CATEGORIA_PESSOAL] as const;

/** Compras que solo dicen lo que había en el almacén al empezar: suman stock y coste, no salen de la caja. */
export const CATEGORIA_STOCK_INICIAL = "Stock inicial";

/** Ajuste direto de stock: só quantidade (com sinal), valor sempre 0 — não mexe em dinheiro nenhum. */
export const CATEGORIA_AJUSTE_STOCK = "Ajuste de stock";

/**
 * Saldo RedotPay: dólares guardados à parte, fora do Saldo de caixa. Num lançamento «redotpay»,
 * `quantidade` são os cêntimos de dólar com sinal (+ entra, − sai) e `valor` os Kz que saíram
 * da caixa — só no carregamento; pagamento e ajuste têm valor 0, porque o dinheiro já saiu da
 * caixa quando os dólares foram comprados. Carregar é transferência caixa → dólares, não é
 * despesa: não baixa o lucro outra vez.
 */
export const CATEGORIA_REDOT_PAY_CARREGAMENTO = "RedotPay · carregamento";
export const CATEGORIA_REDOT_PAY_PAGAMENTO = "RedotPay · pagamento à Meta";
export const CATEGORIA_REDOT_PAY_AJUSTE = "RedotPay · ajuste de saldo";

/** Lo que cobra un entregador por entrega entregada, antes de la tasa de la zona y la adicional. */
export const PAGAMENTO_BASE_ENTREGADOR = 1000;

/** Um pagamento já feito de uma despesa fixa: fica no histórico com USD/câmbio quando houve. */
export interface PagamentoDespesaFixa {
  id: string;
  /** Data devida do ciclo pago (AAAA-MM-DD): é a chave do ciclo, para não pagar duas vezes. */
  ciclo: string;
  /** AAAA-MM confirmado pelo dono: o mês em que a despesa paga entra. */
  mes: string;
  /** AAAA-MM-DD em que pagou de verdade. */
  dia: string;
  valorKz: number;
  usdCentimos?: number;
  /** Kz por 1 USD usados neste pagamento. */
  cambio?: number;
  chaveIdempotencia?: string;
}

export interface DespesaFixa {
  id: string;
  descricao: string;
  categoria: string;
  /** Valor em Kz (despesas em Kz). Nas em USD é só uma estimativa antiga; manda valorUsdCentimos. */
  valor: number;
  /** Día del mes en que se apunta (1-28). */
  dia: number;
  /** AAAA-MM: desde qué mes. */
  desde: string;
  moeda?: "KZ" | "USD";
  /** Valor em USD, em cêntimos, quando moeda é USD. */
  valorUsdCentimos?: number;
  /**
   * AAAA-MM-DD em que o ciclo atual fica a pagar. Depois de pagar passa a dia do pagamento + 25:
   * antes dessa data não aparece nem reserva no «Dinheiro livre». Ausente nas antigas: deriva-se
   * do dia/desde e dos lançamentos «fixa-…» já existentes (que ficam como despesa paga).
   */
  proximaData?: string;
  pagamentos?: PagamentoDespesaFixa[];
}

/** Un pago a Meta: los dólares que se compraron ese día y lo que costaron en Kz. */
export interface PagamentoMeta {
  id: string;
  /** AAAA-MM-DD */
  dia: string;
  /** Dólares pagados, en céntimos. 0: no se sabe; paga todo lo que se debía hasta ese día. */
  usd: number;
  /** Kz que costaron esos dólares. */
  kz: number;
  /**
   * Pago com o saldo RedotPay: os Kz já saíram da caixa no carregamento, por isso este
   * pagamento conta para o custo dos anúncios mas NÃO volta a sair da caixa.
   */
  redotpay?: boolean;
}

/** Una carga de producto que se da al entregador (o una devolución, en negativo). */
export interface CargaEntregador {
  id: string;
  /** AAAA-MM-DD */
  dia: string;
  produto: string;
  quantidade: number;
}

export interface ConfigFinancas {
  /** Unidades por día que se quieren vender de cada producto. */
  metasDiarias: { produto: string; meta: number }[];
  /** Lo que se ha dado al entregador: lo que tiene se calcula restando lo entregado desde entonces. */
  cargasEntregador: CargaEntregador[];
  /** Con estas unidades o menos con el entregador, toca reponer. */
  reporQuando: number;
  pagamentoBaseEntregador: number;
  /** Los pagos a Meta: el coste real de los anuncios sale de aquí. */
  pagamentosMeta: PagamentoMeta[];
  /** Kz por 1 USD, cada uno a partir de un día (AAAA-MM-DD). El último que ya empezó es el que vale. */
  cambio: { desde: string; kz: number }[];
  /** act_… de la cuenta de anuncios de Meta. */
  contaAnuncios: string | null;
  despesasFixas: DespesaFixa[];
  /** Los gastos fijos de un mes que se han borrado a mano (ids «fixa-…»): no se vuelven a apuntar. */
  fixasApagadas: string[];
  /**
   * El saldo de caja contado de verdad: lo que faltaba o sobraba frente a lo calculado se guarda
   * como ajuste, y a partir de ahí la caja sigue con cada entrada y salida.
   */
  acertoCaixa: { valor: number; ajuste: number; em: number } | null;
}

export const CONFIG_FINANCAS: ConfigFinancas = {
  metasDiarias: [],
  cargasEntregador: [],
  reporQuando: 3,
  pagamentoBaseEntregador: PAGAMENTO_BASE_ENTREGADOR,
  pagamentosMeta: [],
  cambio: [],
  contaAnuncios: null,
  despesasFixas: [],
  fixasApagadas: [],
  acertoCaixa: null,
};

/**
 * Lo que gana el entregador por una entrega: el fijo por cada unidad entregada (2 productos, 2 veces),
 * la tasa de la zona y la adicional. Fallida: nada.
 */
export function ganhoDaEntrega(e: Entrega, base: number): number {
  // Por cada unidade entregue (2 produtos ao mesmo cliente = 2 × base), mais a taxa da zona e a adicional.
  return e.estado === "entregue" && (e.entregador ?? "").trim() ? base * Math.max(1, e.cantidad) + e.taxa + (e.taxaExtra ?? 0) : 0;
}

/**
 * O que a entrega deixa à empresa: o total cobrado sem a taxa adicional, que é do entregador
 * (ele cobra-a ao cliente e fica com ela). É o que conta no faturamento.
 */
export function receitaDaEntrega(e: Entrega): number {
  return e.total - (e.taxaExtra ?? 0);
}

/** Kz por dólar un día; 0 si aún no se ha apuntado ninguno. */
export function cambioDoDia(cambio: ConfigFinancas["cambio"], dia: string): number {
  const validos = cambio.filter((c) => c.desde <= dia).sort((a, b) => a.desde.localeCompare(b.desde));
  return validos.at(-1)?.kz ?? [...cambio].sort((a, b) => a.desde.localeCompare(b.desde))[0]?.kz ?? 0;
}

/** El gasto de un día en Kz: en dólares se multiplica por el cambio de ese día; en kwanzas, tal cual. */
export function gastoEmKz(g: { dia: string; centimos: number; moeda: string }, cambio: ConfigFinancas["cambio"]): number {
  const valor = g.centimos / 100;
  if (g.moeda === "AOA") return Math.round(valor);
  return Math.round(valor * cambioDoDia(cambio, g.dia));
}

type GastoDia = { dia: string; centimos: number; moeda: string };

export interface CustoAnuncios {
  /** Kz de cada día: lo pagado de verdad más lo estimado. */
  porDia: Map<string, { kz: number; estimado: number }>;
  /** Lo gastado después del último pago: aún se debe a Meta. Null si no hay ningún pago apuntado. */
  porPagar: { usd: number; kz: number } | null;
  /** Kz que han salido de verdad (los pagos) más lo estimado de antes del último pago sin pago apuntado. */
  saidaCaixa: number;
  /** Kz por dólar del último pago; si no hay, el de la tabla de cambios de hoy (o 0). */
  cambioAtual: number;
  ultimoPagamento: PagamentoMeta | null;
  /** El cambio efectivo de cada pago (por id), si pagó gasto. */
  taxas: Map<string, number>;
}

/** Kz por dólar de un pago. */
export function cambioDoPagamento(p: PagamentoMeta): number {
  return p.usd > 0 ? p.kz / (p.usd / 100) : 0;
}

/**
 * El coste real de los anuncios. La cuenta de Meta acumula gasto en dólares y se paga cuando llega al
 * límite, comprando los dólares al cambio de ese día. Cada pago paga el gasto que tenía antes, del día
 * del pago hacia atrás: ese gasto vale lo que costó el pago. Lo de después del último pago aún se debe
 * y se estima con su cambio. Lo de antes sin pago apuntado (historial viejo) se estima con la tabla de
 * cambios. Sin ningún pago, todo como antes: el gasto de cada día por el cambio de ese día.
 */
export function custoDosAnuncios(gastos: GastoDia[], config: Pick<ConfigFinancas, "pagamentosMeta" | "cambio">, hoy: string): CustoAnuncios {
  const pagamentos = [...(config.pagamentosMeta ?? [])].sort((a, b) => a.dia.localeCompare(b.dia) || a.id.localeCompare(b.id));
  const ultimo = pagamentos.at(-1) ?? null;
  const dias = [...gastos].sort((a, b) => a.dia.localeCompare(b.dia)).map((g) => ({ ...g, resta: g.moeda === "AOA" ? 0 : g.centimos, real: g.moeda === "AOA" ? g.centimos / 100 : 0 }));
  const taxas = new Map<string, number>();
  const soltos = new Map<string, number>();
  for (const p of pagamentos) {
    // Sin dólares: se paga todo lo que se debía hasta ese día (así funciona el límite de Meta).
    const devido = dias.filter((d) => d.dia <= p.dia).reduce((s, d) => s + d.resta, 0);
    let falta = p.usd > 0 ? p.usd : devido;
    if (falta <= 0) {
      // Sin gasto de Meta que pagar (de antes de conectar la cuenta): los Kz cuentan ese día.
      soltos.set(p.dia, (soltos.get(p.dia) ?? 0) + p.kz);
      continue;
    }
    const taxa = p.kz / (falta / 100);
    taxas.set(p.id, taxa);
    for (let i = dias.length - 1; i >= 0 && falta > 0; i--) {
      const d = dias[i];
      if (d.dia > p.dia || d.resta <= 0) continue;
      const usa = Math.min(falta, d.resta);
      d.real += (usa / 100) * taxa;
      d.resta -= usa;
      falta -= usa;
    }
    // Pagó más de lo que el CRM tiene apuntado (gasto de antes de conectar la cuenta): ese resto
    // también es dinero de anuncios, ese día.
    if (falta > 0) soltos.set(p.dia, (soltos.get(p.dia) ?? 0) + (falta / 100) * taxa);
  }
  const ultimaTaxa = [...pagamentos].reverse().find((p) => taxas.has(p.id));
  const cambioAtual = ultimaTaxa ? taxas.get(ultimaTaxa.id)! : cambioDoDia(config.cambio, hoy);
  const porDia = new Map<string, { kz: number; estimado: number }>();
  let porPagarUsd = 0;
  let porPagarKz = 0;
  let semRegisto = 0;
  for (const d of dias) {
    let estimado = 0;
    if (d.resta > 0) {
      const depois = !!ultimo && d.dia >= ultimo.dia;
      // Después del último pago: al cambio de ese pago. Antes: a la tabla; si no hay, al primer pago.
      const primeira = pagamentos.find((p) => taxas.has(p.id));
      const taxa = depois ? cambioAtual : cambioDoDia(config.cambio, d.dia) || (primeira ? taxas.get(primeira.id)! : 0);
      estimado = (d.resta / 100) * taxa;
      if (depois) {
        porPagarUsd += d.resta;
        porPagarKz += estimado;
      } else semRegisto += estimado;
    }
    porDia.set(d.dia, { kz: Math.round(d.real + estimado), estimado: Math.round(estimado) });
  }
  for (const [dia, kz] of soltos) {
    const x = porDia.get(dia) ?? { kz: 0, estimado: 0 };
    porDia.set(dia, { kz: Math.round(x.kz + kz), estimado: x.estimado });
  }
  // Pagos com saldo RedotPay não saem da caixa outra vez: já saíram no carregamento.
  const pagos = pagamentos.filter((p) => !p.redotpay).reduce((s, p) => s + p.kz, 0);
  const emKwanzas = dias.filter((d) => d.moeda === "AOA").reduce((s, d) => s + d.real, 0);
  return {
    porDia,
    porPagar: ultimo ? { usd: porPagarUsd / 100, kz: Math.round(porPagarKz) } : null,
    saidaCaixa: Math.round(pagos + semRegisto + emKwanzas),
    cambioAtual,
    ultimoPagamento: ultimo,
    taxas,
  };
}

/** Los Kz de los anuncios entre dos días (ambos incluidos) y cuánto de eso es estimado. */
export function anunciosNoPeriodo(c: CustoAnuncios, desde: string, hasta: string): { kz: number; estimado: number } {
  let kz = 0;
  let estimado = 0;
  for (const [dia, v] of c.porDia) {
    if (dia < desde || dia > hasta) continue;
    kz += v.kz;
    estimado += v.estimado;
  }
  return { kz, estimado };
}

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

/**
 * As despesas lançadas à mão no formulário, mais recentes primeiro, para a lista com «Apagar»
 * logo abaixo do formulário (como os produtos dados ao entregador). Fora daqui ficam as
 * despesas fixas pagas («fixa-…») e o pagamento aos entregadores do botão «Paguei»: essas
 * têm o seu sítio e não se apagam por esta lista. Independente do mês a ver no Dashboard.
 */
export function despesasLancadasRecentes(lancamentos: Lancamento[], limite = 30): Lancamento[] {
  return lancamentos
    .filter((l) => l.tipo === "despesa" && !l.id.startsWith("fixa-") && l.categoria !== CATEGORIA_PAGAMENTO_ENTREGADOR)
    .sort((a, b) => b.data.localeCompare(a.data) || b.id.localeCompare(a.id))
    .slice(0, limite);
}

/** Lo que llega del panel, revisado: el lanzamiento, o el texto del error. */
export function lancamentoDeCorpo(c: unknown, agora: number): Lancamento | string {
  const x = c as Record<string, unknown> | null;
  if (!x) return "Faltam os dados";
  const tipo = x.tipo as TipoLancamentoManual;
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
  // Carregar a RedotPay tira Kz da caixa (viram dólares à parte), mas não é despesa do resumo.
  const redotpay = lancamentos.filter((l) => l.tipo === "redotpay").reduce((s, l) => s + l.valor, 0);
  return r.lucro - redotpay;
}

export interface LinhaStock {
  produto: string;
  comprado: number;
  vendido: number;
  /** Soma dos ajustes diretos de stock (com sinal: saída negativa, entrada positiva). */
  ajuste: number;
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
    if (!l) linhas.set(k, (l = { produto: nome, nome, comprado: 0, vendido: 0, ajuste: 0, stock: 0, custoMedio: 0, gasto: 0 }));
    return l;
  };
  for (const p of produtosDoCatalogo) linha(p);
  for (const l of lancamentos) {
    if (!l.produto) continue;
    if (l.tipo === "compra" && l.quantidade > 0) {
      const x = linha(l.produto);
      x.comprado += l.quantidade;
      x.gasto += l.valor;
    } else if (l.tipo === "ajuste" && l.quantidade !== 0) {
      // O sinal manda tal como está guardado: negativo sai, positivo entra. Nunca absoluto.
      linha(l.produto).ajuste += l.quantidade;
    }
  }
  for (const e of entregas) if (e.estado === "entregue") for (const i of itensDaEntrega(e)) linha(i.producto).vendido += i.cantidad;
  return [...linhas.values()].map(({ produto, comprado, vendido, ajuste, gasto }) => ({ produto, comprado, vendido, ajuste, stock: comprado + ajuste - vendido, custoMedio: comprado > 0 ? Math.round(gasto / comprado) : 0 }));
}

export interface AjusteStock {
  produto: string;
  /** Stock disponível antes do ajuste, relido dos movimentos. */
  antes: number;
  /** Quantidade final pedida. */
  depois: number;
  /** Diferença registada, com sinal (negativa = saída). 0 quando já estava certo. */
  diferenca: number;
  /** O lançamento a guardar, ou null quando a quantidade já era a pedida. */
  lancamento: Lancamento | null;
}

/**
 * Ajuste direto de stock: o dono escreve a quantidade final certa (ex.: 0) e o sistema calcula
 * a diferença com o sinal certo — menor que a atual regista saída, maior regista entrada, igual
 * não faz nada. Sem dinheiro (valor 0): não mexe em despesas, lucro, caixa nem «Dinheiro livre»,
 * e apagar o lançamento volta à quantidade anterior. Só o stock disponível; o que está com o
 * entregador não muda por aqui. Quantidade final negativa ou inválida recusa sem alterar nada.
 */
export function criarAjusteStock(
  lancamentos: Lancamento[],
  entregas: Entrega[],
  produtosDoCatalogo: string[],
  produtoPedido: unknown,
  quantidadeFinal: unknown,
  hoje: string,
  agora: number,
): AjusteStock | string {
  const nome = typeof produtoPedido === "string" ? produtoPedido.trim() : "";
  if (!nome) return "Escolhe o produto";
  if (typeof quantidadeFinal !== "number" || !Number.isInteger(quantidadeFinal) || quantidadeFinal < 0 || quantidadeFinal > 1_000_000) {
    return "Escreve a quantidade certa em stock (um número inteiro, 0 ou mais)";
  }
  const linha = calcularStock(lancamentos, entregas, produtosDoCatalogo).find((s) => normalizarTexto(s.produto) === normalizarTexto(nome));
  if (!linha) return "Esse produto não está no catálogo nem no stock";
  const antes = linha.stock;
  const diferenca = quantidadeFinal - antes;
  if (diferenca === 0) return { produto: linha.produto, antes, depois: quantidadeFinal, diferenca: 0, lancamento: null };
  return {
    produto: linha.produto,
    antes,
    depois: quantidadeFinal,
    diferenca,
    lancamento: {
      id: `ajuste-${agora}-${Math.random().toString(36).slice(2, 8)}`,
      tipo: "ajuste",
      data: hoje,
      descricao: `Ajuste de stock: ${antes} → ${quantidadeFinal} un`,
      categoria: CATEGORIA_AJUSTE_STOCK,
      fornecedor: "",
      produto: linha.produto,
      quantidade: diferenca,
      valor: 0,
      criadoEm: agora,
    },
  };
}

// ---- Saldo RedotPay ----

export type MovimentoRedotPayTipo = "carregamento" | "pagamento" | "ajuste";

export interface MovimentoRedotPay {
  id: string;
  tipo: MovimentoRedotPayTipo;
  /** AAAA-MM-DD */
  dia: string;
  /** Cêntimos de dólar com sinal: positivo entra no saldo, negativo sai. */
  usdCentimos: number;
  /** Kz que saíram da caixa (só carregamento; pagamento e ajuste são 0). */
  kz: number;
  /** Kz por dólar do carregamento; 0 nos outros movimentos. */
  cambio: number;
  descricao: string;
}

/** O saldo RedotPay registado, em cêntimos de dólar: soma de todos os movimentos. */
export function saldoRedotPayCentimos(lancamentos: Lancamento[]): number {
  return lancamentos.filter((l) => l.tipo === "redotpay").reduce((s, l) => s + l.quantidade, 0);
}

/** Câmbio médio dos carregamentos (Kz por dólar); 0 se ainda não houve carregamento. */
export function cambioMedioRedotPay(lancamentos: Lancamento[]): number {
  const cargas = lancamentos.filter((l) => l.tipo === "redotpay" && l.categoria === CATEGORIA_REDOT_PAY_CARREGAMENTO && l.quantidade > 0);
  const centimos = cargas.reduce((s, l) => s + l.quantidade, 0);
  return centimos > 0 ? cargas.reduce((s, l) => s + l.valor, 0) / (centimos / 100) : 0;
}

/** Os movimentos RedotPay para o histórico, mais recentes primeiro. */
export function movimentosRedotPay(lancamentos: Lancamento[], limite = 30): MovimentoRedotPay[] {
  return lancamentos
    .filter((l) => l.tipo === "redotpay")
    .sort((a, b) => b.data.localeCompare(a.data) || b.criadoEm - a.criadoEm || b.id.localeCompare(a.id))
    .slice(0, limite)
    .map((l) => ({
      id: l.id,
      tipo: l.categoria === CATEGORIA_REDOT_PAY_PAGAMENTO ? "pagamento" : l.categoria === CATEGORIA_REDOT_PAY_AJUSTE ? "ajuste" : "carregamento",
      dia: l.data,
      usdCentimos: l.quantidade,
      kz: l.valor,
      cambio: l.categoria === CATEGORIA_REDOT_PAY_CARREGAMENTO && l.quantidade > 0 ? Math.round((l.valor / (l.quantidade / 100)) * 100) / 100 : 0,
      descricao: l.descricao,
    }));
}

const dolarTexto = (centimos: number) => `$${(Math.abs(centimos) / 100).toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface NovoMovimentoRedotPay {
  /** O lançamento a guardar, ou null quando o ajuste já estava certo. */
  lancamento: Lancamento | null;
  /**
   * No pagamento à Meta: o registo para o custo dos anúncios (dólares ao câmbio médio dos
   * carregamentos), marcado redotpay para não sair da caixa outra vez. Null sem câmbio conhecido
   * ou fora do pagamento — aí o custo fica como estava, sem inventar câmbio.
   */
  pagamentoMeta: PagamentoMeta | null;
  /** Saldo antes e depois, em cêntimos de dólar. */
  antesCentimos: number;
  depoisCentimos: number;
  /** True quando a chave de idempotência já tinha este movimento: nada novo se regista. */
  jaRegistado: boolean;
}

/**
 * Um movimento RedotPay a partir do que o dono escreveu, revisto no servidor:
 * - carregamento {usd, cambio}: entram dólares, saem usd × câmbio Kz da caixa;
 * - pagamento {usd}: saem dólares para a Meta, caixa não mexe; maior que o saldo registado
 *   recusa (nunca saldo negativo em silêncio — primeiro carrega ou ajusta o saldo);
 * - ajuste {saldoFinalUsd}: acerta o saldo registado para o real da app, sem mexer na caixa.
 * A chave de idempotência vem do formulário: duplo clique/retry devolve o já registado.
 */
export function criarMovimentoRedotPay(
  lancamentos: Lancamento[],
  corpo: unknown,
  hoje: string,
  agora: number,
  cambioFallback = 0,
): NovoMovimentoRedotPay | string {
  const x = corpo as Record<string, unknown> | null;
  if (!x) return "Faltam os dados";
  const acao = x.acao;
  if (acao !== "carregamento" && acao !== "pagamento" && acao !== "ajuste") return "Escolhe: adicionar saldo, registar pagamento ou ajustar saldo";
  const dia = typeof x.dia === "string" && x.dia ? x.dia : hoje;
  if (!ehDataCompleta(dia)) return "Escolhe a data";
  if (dia > hoje) return "A data não pode ser no futuro";
  const chave = typeof x.chaveIdempotencia === "string" && /^[a-z0-9-]{8,80}$/i.test(x.chaveIdempotencia) ? x.chaveIdempotencia.toLowerCase() : null;
  const id = chave ? `redotpay-${chave}` : `redotpay-${agora}-${Math.random().toString(36).slice(2, 8)}`;
  const antesCentimos = saldoRedotPayCentimos(lancamentos);
  const existente = lancamentos.find((l) => l.id === id && l.tipo === "redotpay");
  if (existente) {
    return { lancamento: existente, pagamentoMeta: null, antesCentimos: antesCentimos - existente.quantidade, depoisCentimos: antesCentimos, jaRegistado: true };
  }
  const centimosDe = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 100) : NaN);
  const base = { id, tipo: "redotpay" as const, data: dia, fornecedor: "", produto: "", criadoEm: agora };
  if (acao === "carregamento") {
    const centimos = centimosDe(x.usd);
    if (!(centimos > 0 && centimos <= 100_000_000)) return "Escreve quantos dólares compraste";
    const cambio = typeof x.cambio === "number" && Number.isFinite(x.cambio) ? x.cambio : NaN;
    if (!(cambio > 0 && cambio < 100_000)) return "Escreve o câmbio que pagaste (Kz por dólar)";
    const kz = Math.round((centimos / 100) * cambio);
    if (!(kz > 0)) return "O câmbio é demasiado baixo para esses dólares";
    return {
      lancamento: {
        ...base,
        descricao: `Carregamento RedotPay: ${dolarTexto(centimos)} a ${Math.round(cambio).toLocaleString("pt-PT")} Kz/$`,
        categoria: CATEGORIA_REDOT_PAY_CARREGAMENTO,
        quantidade: centimos,
        valor: kz,
      },
      pagamentoMeta: null,
      antesCentimos,
      depoisCentimos: antesCentimos + centimos,
      jaRegistado: false,
    };
  }
  if (acao === "pagamento") {
    const centimos = centimosDe(x.usd);
    if (!(centimos > 0 && centimos <= 100_000_000)) return "Escreve quantos dólares pagaste à Meta";
    if (centimos > antesCentimos) {
      return `Saldo RedotPay insuficiente: tens ${dolarTexto(antesCentimos)} registados e o pagamento é ${dolarTexto(centimos)}. Carrega primeiro ou ajusta o saldo para o real da app.`;
    }
    const cambio = cambioMedioRedotPay(lancamentos) || (cambioFallback > 0 ? cambioFallback : 0);
    const kz = cambio > 0 ? Math.round((centimos / 100) * cambio) : 0;
    return {
      lancamento: {
        ...base,
        descricao: `Pagamento à Meta com saldo RedotPay: ${dolarTexto(centimos)}`,
        categoria: CATEGORIA_REDOT_PAY_PAGAMENTO,
        quantidade: -centimos,
        valor: 0,
      },
      pagamentoMeta: kz > 0 ? { id: `pm-${id}`, dia, usd: centimos, kz, redotpay: true } : null,
      antesCentimos,
      depoisCentimos: antesCentimos - centimos,
      jaRegistado: false,
    };
  }
  const finalCentimos = centimosDe(x.saldoFinalUsd);
  if (!(finalCentimos >= 0 && finalCentimos <= 100_000_000)) return "Escreve o saldo real que tens na app RedotPay, em dólares";
  const diferenca = finalCentimos - antesCentimos;
  if (diferenca === 0) return { lancamento: null, pagamentoMeta: null, antesCentimos, depoisCentimos: finalCentimos, jaRegistado: false };
  return {
    lancamento: {
      ...base,
      descricao: `Ajuste de saldo RedotPay: ${dolarTexto(antesCentimos)} → ${dolarTexto(finalCentimos)}`,
      categoria: CATEGORIA_REDOT_PAY_AJUSTE,
      quantidade: diferenca,
      valor: 0,
    },
    pagamentoMeta: null,
    antesCentimos,
    depoisCentimos: finalCentimos,
    jaRegistado: false,
  };
}

/**
 * Apagar um movimento RedotPay errado: os totais recalculam sozinhos. Recusa quando apagar
 * deixaria o saldo negativo (ex.: apagar o carregamento depois de já ter pago com ele —
 * apaga-se primeiro o pagamento). Devolve o erro, ou null se pode apagar.
 */
export function erroAoApagarRedotPay(lancamentos: Lancamento[], id: string): string | null {
  const alvo = lancamentos.find((l) => l.id === id && l.tipo === "redotpay");
  if (!alvo) return "Esse movimento RedotPay já não existe";
  const depois = saldoRedotPayCentimos(lancamentos) - alvo.quantidade;
  if (depois < 0) {
    return `Não dá para apagar: o saldo RedotPay ficaria negativo (${dolarTexto(depois)}). Apaga primeiro o pagamento feito com este saldo.`;
  }
  return null;
}

/** El coste medio de cada producto (por nombre normalizado), de las compras con cantidad y precio. */
export function custosMedios(lancamentos: Lancamento[]): Map<string, number> {
  const soma = new Map<string, { q: number; v: number }>();
  for (const l of lancamentos) {
    if (l.tipo !== "compra" || !l.produto || l.quantidade <= 0 || l.valor <= 0) continue;
    const k = normalizarTexto(l.produto);
    const x = soma.get(k) ?? { q: 0, v: 0 };
    x.q += l.quantidade;
    x.v += l.valor;
    soma.set(k, x);
  }
  return new Map([...soma].map(([k, x]) => [k, x.v / x.q]));
}

export interface Dashboard {
  faturamento: number;
  entregasEntregues: number;
  /** Coste de los productos vendidos (coste medio × unidades entregadas). */
  custoProdutos: number;
  /** Entregas vendidas de productos sin coste conocido (sin compras con precio). */
  semCusto: number;
  entregadores: number;
  anuncios: number;
  /** La parte de `anuncios` que es estimada (aún sin pago apuntado). */
  anunciosEstimados: number;
  despesas: number;
  /** Parte de `despesas` que é pagamento a entregadores («Paguei»): já contada no lucro pela entrega. */
  pagamentosEntregadores: number;
  outrasEntradas: number;
  /** Lo real de la empresa: ventas y entradas menos coste de producto, entregadores, anuncios y gastos. */
  lucro: number;
  retiradas: number;
  compras: number;
  porCategoria: { categoria: string; valor: number }[];
}

/** Los números de la empresa en unos días (AAAA-MM-DD, ambos incluidos). */
export function calcularDashboard(
  d: { lancamentos: Lancamento[]; entregas: Entrega[]; gastoAnuncios: { dia: string; centimos: number; moeda: string }[]; config: ConfigFinancas },
  desde: string,
  hasta: string,
  hoy = hasta,
): Dashboard {
  const dentro = (dia: string) => dia >= desde && dia <= hasta;
  const custos = custosMedios(d.lancamentos);
  const entregues = d.entregas.filter((e) => e.estado === "entregue" && dentro(e.dia));
  let custoProdutos = 0;
  let semCusto = 0;
  for (const e of entregues) {
    for (const i of itensDaEntrega(e)) {
      const c = custos.get(normalizarTexto(i.producto));
      if (c === undefined) semCusto += 1;
      else custoProdutos += c * i.cantidad;
    }
  }
  const ls = d.lancamentos.filter((l) => dentro(l.data));
  const despesasTodas = ls.filter((l) => l.tipo === "despesa");
  const retiradas = despesasTodas.filter((l) => l.categoria === CATEGORIA_PESSOAL).reduce((s, l) => s + l.valor, 0);
  const despesas = despesasTodas.filter((l) => l.categoria !== CATEGORIA_PESSOAL).reduce((s, l) => s + l.valor, 0);
  const pagamentosEntregadores = despesasTodas.filter((l) => l.categoria === CATEGORIA_PAGAMENTO_ENTREGADOR).reduce((s, l) => s + l.valor, 0);
  const cats = new Map<string, number>();
  for (const l of despesasTodas) cats.set(l.categoria || "Outras", (cats.get(l.categoria || "Outras") ?? 0) + l.valor);
  const faturamento = entregues.reduce((s, e) => s + receitaDaEntrega(e), 0);
  const outrasEntradas = ls.filter((l) => l.tipo === "entrada").reduce((s, l) => s + l.valor, 0);
  // A taxa adicional não entra no faturamento, por isso também não conta aqui como custo.
  const entregadores = entregues.reduce((s, e) => s + Math.max(0, ganhoDaEntrega(e, d.config.pagamentoBaseEntregador) - (e.taxaExtra ?? 0)), 0);
  const custo = anunciosNoPeriodo(custoDosAnuncios(d.gastoAnuncios, d.config, hoy), desde, hasta);
  const anuncios = custo.kz;
  const cp = Math.round(custoProdutos);
  return {
    faturamento,
    entregasEntregues: entregues.length,
    custoProdutos: cp,
    semCusto,
    entregadores,
    anuncios,
    anunciosEstimados: custo.estimado,
    despesas,
    pagamentosEntregadores,
    outrasEntradas,
    // O pagamento ao entregador aparece em `despesas`, mas o custo já foi descontado em
    // `entregadores` no mês da entrega: aqui sai outra vez para não contar duas vezes.
    lucro: faturamento + outrasEntradas - cp - entregadores - anuncios - (despesas - pagamentosEntregadores),
    retiradas,
    compras: ls.filter((l) => l.tipo === "compra" && l.categoria !== CATEGORIA_STOCK_INICIAL).reduce((s, l) => s + l.valor, 0),
    porCategoria: [...cats].map(([categoria, valor]) => ({ categoria, valor })).sort((a, b) => b.valor - a.valor),
  };
}

/**
 * La caja: todo lo que ha entrado (ventas entregadas, entradas) menos todo lo que ha salido (compras,
 * gastos y retiradas, pagos a los entregadores, anuncios). Incluye lo que aún traen los entregadores.
 */
export function caixa(d: { lancamentos: Lancamento[]; entregas: Entrega[]; gastoAnuncios: { dia: string; centimos: number; moeda: string }[]; config: ConfigFinancas; pagamentos: { valor: number }[] }): number {
  const vendas = d.entregas.filter((e) => e.estado === "entregue").reduce((s, e) => s + e.total, 0);
  // El stock inicial no se pagó desde la caja del CRM: ya estaba en el almacén.
  // A despesa do «Paguei» não sai outra vez da caixa: quem sai é `pagamentos` (logo abaixo).
  const soma = (t: TipoLancamento) =>
    d.lancamentos
      .filter((l) => l.tipo === t && !(t === "compra" && l.categoria === CATEGORIA_STOCK_INICIAL) && !(t === "despesa" && l.categoria === CATEGORIA_PAGAMENTO_ENTREGADOR))
      .reduce((s, l) => s + l.valor, 0);
  // Los anuncios salen de la caja cuando se paga a Meta, no cuando se gasta.
  const anuncios = custoDosAnuncios(d.gastoAnuncios, d.config, "9999-12-31").saidaCaixa;
  const pagos = d.pagamentos.reduce((s, p) => s + p.valor, 0);
  // Carregar a RedotPay: os Kz saem da caixa e ficam em dólares no cartão à parte. O pagamento
  // à Meta com esse saldo tem valor 0 aqui — não sai outra vez.
  const redotpay = soma("redotpay");
  return Math.round((vendas + soma("entrada") - soma("compra") - soma("despesa") - pagos - anuncios - redotpay + (d.config.acertoCaixa?.ajuste ?? 0)) * 100) / 100;
}

/** Onde está o saldo de caixa: entregadores, em mão com a empresa, fecho pendente do TPA ou na conta. */
export interface ReparticaoSaldo {
  comEntregadores: number;
  emMaoComigo: number;
  /** TPA entregue ainda por fechar no terminal: ainda não caiu na conta. */
  fechoPendente: number;
  naConta: number;
}

/**
 * Reparte o saldo de caixa nas quatro parcelas, sem mudar o total. Em mão comigo é o dinheiro
 * físico que a empresa já tem: o que os entregadores entregaram ao dono (acertos) mais o cobrado
 * em dinheiro em entregas sem entregador, menos o que já foi depositado no banco. O fecho
 * pendente é o TPA entregue ainda por fechar no terminal. Na conta é o resto (transferência
 * entra direto, o fecho do TPA move do pendente para a conta, e as saídas baixam daí). Zerar um
 * entregador move o valor de «com os entregadores» para «em mão comigo»; depositar move de
 * «em mão» para «na conta».
 */
/**
 * Quanto do dinheiro que entrou na conta ainda lá está, seguindo os movimentos por ordem
 * de data. As saídas sem origem registada (despesas, compras, carregamento RedotPay,
 * pagamentos aos entregadores) assumem-se pagas do físico primeiro NA DATA em que
 * aconteceram; só o que passar do físico desse momento sai da conta. Os pagamentos à
 * Meta saem da conta primeiro. Assim, entradas antigas na conta já gastas não
 * reaparecem (regressão 2026-12-24: depositar 17 622 arrastou todo o «Com a empresa»
 * para a conta, porque a repartição somava depósitos e fechos desde sempre), e um
 * depósito novo faz a conta subir exatamente o valor depositado.
 */
export function contaCronologica(d: {
  entregas: Entrega[];
  lancamentos: Lancamento[];
  pagamentos: { valor: number; ts: number }[];
  gastoAnuncios: GastoDia[];
  config: ConfigFinancas;
  depositos: { valor: number; ts: number }[];
}): number {
  type Movimento = { ts: number; ordem: number; fisico?: number; conta?: number; transferencia?: number; saida?: number; saidaConta?: number };
  const diaTs = (dia: string) => Date.parse(`${dia}T12:00:00Z`) || 0;
  const movimentos: Movimento[] = [];
  for (const e of d.entregas) {
    if (e.estado !== "entregue") continue;
    // Por partes: dinheiro é físico; transferência e TPA entram na conta (o fecho do TPA
    // só reclassifica o pendente, que a repartição já desconta à parte). Pagamento
    // dividido entra repartido; sem registo nenhum vale físico, como sempre.
    const partes = reparticaoDePagamento(e);
    const somaPartes = partes.dinheiro + partes.transferencia + partes.tpa;
    if (somaPartes === 0) movimentos.push({ ts: diaTs(e.dia), ordem: 0, fisico: e.total });
    else {
      if (partes.dinheiro > 0) movimentos.push({ ts: diaTs(e.dia), ordem: 0, fisico: partes.dinheiro });
      const naConta = partes.transferencia + partes.tpa;
      if (naConta > 0) movimentos.push({ ts: diaTs(e.dia), ordem: 0, conta: naConta });
    }
  }
  for (const l of d.lancamentos) {
    const ts = l.criadoEm || diaTs(l.data);
    if (l.tipo === "entrada") movimentos.push({ ts, ordem: 0, conta: l.valor });
    else if (l.tipo === "compra" && l.categoria !== CATEGORIA_STOCK_INICIAL) movimentos.push({ ts, ordem: 2, saida: l.valor });
    else if (l.tipo === "despesa" && l.categoria !== CATEGORIA_PAGAMENTO_ENTREGADOR) movimentos.push({ ts, ordem: 2, saida: l.valor });
    else if (l.tipo === "redotpay" && l.valor > 0) movimentos.push({ ts, ordem: 2, saida: l.valor });
  }
  for (const p of d.pagamentos) movimentos.push({ ts: p.ts, ordem: 2, saida: p.valor });
  for (const dep of d.depositos) movimentos.push({ ts: dep.ts, ordem: 1, transferencia: dep.valor });
  // Anúncios: os pagamentos à Meta (sem RedotPay, que já saiu no carregamento) saem da
  // conta na data do pagamento; o resto da saída de caixa dos anúncios (gasto antigo sem
  // pagamento registado) sai na data do último gasto que ele cobre.
  const pagamentosMeta = (d.config.pagamentosMeta ?? []).filter((p) => !p.redotpay);
  for (const p of pagamentosMeta) movimentos.push({ ts: diaTs(p.dia), ordem: 2, saidaConta: p.kz });
  const restoAnuncios = custoDosAnuncios(d.gastoAnuncios, d.config, "9999-12-31").saidaCaixa - pagamentosMeta.reduce((s, p) => s + p.kz, 0);
  if (restoAnuncios > 0) {
    const ultimoPagamento = pagamentosMeta.map((p) => p.dia).sort().at(-1);
    const diasGasto = d.gastoAnuncios.map((g) => g.dia).filter((dia) => !ultimoPagamento || dia <= ultimoPagamento).sort();
    movimentos.push({ ts: diaTs(diasGasto.at(-1) ?? ultimoPagamento ?? "1970-01-01"), ordem: 2, saidaConta: restoAnuncios });
  }
  const acerto = d.config.acertoCaixa;
  if (acerto && acerto.ajuste !== 0) {
    if (acerto.ajuste > 0) movimentos.push({ ts: acerto.em, ordem: 0, fisico: acerto.ajuste });
    else movimentos.push({ ts: acerto.em, ordem: 2, saida: -acerto.ajuste });
  }
  let fisico = 0;
  let conta = 0;
  for (const m of movimentos.sort((a, b) => a.ts - b.ts || a.ordem - b.ordem)) {
    if (m.fisico) fisico += m.fisico;
    if (m.conta) conta += m.conta;
    if (m.transferencia) { fisico -= m.transferencia; conta += m.transferencia; }
    if (m.saida) {
      const doFisico = Math.min(Math.max(0, fisico), m.saida);
      fisico -= doFisico;
      const resto = m.saida - doFisico;
      const daConta = Math.min(Math.max(0, conta), resto);
      conta -= daConta;
      fisico -= resto - daConta;
    }
    if (m.saidaConta) {
      const daConta = Math.min(Math.max(0, conta), m.saidaConta);
      conta -= daConta;
      const resto = m.saidaConta - daConta;
      const doFisico = Math.min(Math.max(0, fisico), resto);
      fisico -= doFisico;
      conta -= resto - doFisico;
    }
  }
  return Math.max(0, Math.round(conta * 100) / 100);
}

export function repartirSaldo(d: {
  saldoCaixa: number;
  /** Dinheiro em mão com os entregadores (só pagamento em dinheiro). */
  comEntregadores: number;
  /** Total que os entregadores já entregaram ao dono (acertos). */
  recebidoDosEntregadores: number;
  /** Cobrado em dinheiro em entregas entregues sem entregador: esse dinheiro está com a empresa. */
  dinheiroSemEntregador: number;
  /** Total já depositado no banco (botão «Depositei»). */
  depositos: number;
  /** TPA entregue ainda por fechar (botão «Fecho realizado» move-o para a conta). */
  fechoPendente?: number;
  /** Total já fechado no TPA (caiu na conta), desde sempre. */
  fechosTpa?: number;
  /**
   * Quanto das entradas na conta ainda lá está, pela ordem dos movimentos
   * (contaCronologica). Sem isto, vale a soma de depósitos e fechos desde sempre —
   * que faz entradas antigas já gastas reaparecerem; as rotas passam sempre este valor.
   */
  contaCronologica?: number;
}): ReparticaoSaldo {
  const fechoPendente = d.fechoPendente ?? 0;
  const emMaoBruto = d.recebidoDosEntregadores + d.dinheiroSemEntregador - d.depositos;
  const naContaBruta = d.saldoCaixa - d.comEntregadores - emMaoBruto - fechoPendente;
  // A conta nunca fica negativa. E o dinheiro que entrou na conta e ainda lá está
  // (contaCronologica: depósitos, fechos, transferências e TPA, menos as saídas que
  // tiveram de sair da conta na data em que aconteceram) nunca desaparece da repartição:
  // depositar faz sempre «Na conta bancária» subir e «Com a empresa» baixar o mesmo
  // valor, sem arrastar o resto do físico nem fazer reaparecer entradas antigas já
  // gastas (duas regressões reportadas em 2026-12-24). As quatro parcelas somam sempre
  // o saldo, sem inventar dinheiro. (Se o próprio saldo for menor que o dinheiro com os
  // entregadores mais o pendente, «com a empresa» fica negativo: é o défice real, mostrado
  // em vez de escondido.)
  const disponivel = d.saldoCaixa - d.comEntregadores - fechoPendente;
  const entradasNaConta = d.contaCronologica ?? Math.max(0, d.depositos) + Math.max(0, d.fechosTpa ?? 0);
  const naConta = Math.round(Math.max(naContaBruta, Math.min(Math.max(0, entradasNaConta), Math.max(0, disponivel))) * 100) / 100;
  return {
    comEntregadores: d.comEntregadores,
    emMaoComigo: Math.round((disponivel - naConta) * 100) / 100,
    fechoPendente,
    naConta,
  };
}

export interface GanhosEntregador {
  entregador: string;
  semana: number;
  entregasSemana: number;
  /** Lo ganado y aún no pagado, desde siempre. */
  aReceber: number;
  ultimoPagamento: { valor: number; ts: number } | null;
}

/** Para cada entregador: lo ganado esta semana (lunes a domingo) y lo que se le debe. */
export function ganhosDosEntregadores(
  entregas: Entrega[],
  pagamentos: { entregador: string; valor: number; ts: number }[],
  nomes: string[],
  base: number,
  semana: [string, string],
): GanhosEntregador[] {
  const todos = new Set([...nomes, ...entregas.filter((e) => e.estado === "entregue" && e.entregador).map((e) => e.entregador as string)]);
  return [...todos]
    .map((n) => {
      const dele = entregas.filter((e) => e.estado === "entregue" && (e.entregador ?? "").trim() === n);
      const daSemana = dele.filter((e) => e.dia >= semana[0] && e.dia <= semana[1]);
      const ganho = dele.reduce((s, e) => s + ganhoDaEntrega(e, base), 0);
      const pagos = pagamentos.filter((p) => p.entregador === n);
      const ultimo = pagos.at(-1);
      return {
        entregador: n,
        semana: daSemana.reduce((s, e) => s + ganhoDaEntrega(e, base), 0),
        entregasSemana: daSemana.length,
        aReceber: ganho - pagos.reduce((s, p) => s + p.valor, 0),
        ultimoPagamento: ultimo ? { valor: ultimo.valor, ts: ultimo.ts } : null,
      };
    })
    .sort((a, b) => b.aReceber - a.aReceber || a.entregador.localeCompare(b.entregador));
}

export interface TaxaAdicionalSemana {
  /** Soma das taxas adicionais das entregas entregues na semana. */
  valor: number;
  /** Quantas entregas entregues da semana tiveram taxa adicional maior que zero. */
  entregas: number;
}

/**
 * A taxa adicional da semana (segunda a domingo, o mesmo intervalo dos ganhos dos
 * entregadores): só entregas entregues, derivada das entregas — corrigir ou desfazer uma
 * entrega recalcula sozinho. É só informativa: a taxa já está nos ganhos do entregador,
 * por isso não entra outra vez na caixa, no lucro nem no «Dinheiro livre».
 */
export function taxaAdicionalDaSemana(entregas: Entrega[], semana: [string, string]): TaxaAdicionalSemana {
  const comTaxa = entregas.filter(
    (e) => e.estado === "entregue" && e.dia >= semana[0] && e.dia <= semana[1] && (e.taxaExtra ?? 0) > 0,
  );
  return { valor: comTaxa.reduce((s, e) => s + (e.taxaExtra ?? 0), 0), entregas: comTaxa.length };
}

/** Uma data completa AAAA-MM-DD que existe de verdade no calendário. */
export function ehDataCompleta(data: unknown): data is string {
  if (typeof data !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return false;
  const t = Date.parse(`${data}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === data;
}

/** Soma dias a uma data AAAA-MM-DD (em UTC, sem fuso a baralhar). */
export function somarDias(data: string, dias: number): string {
  const t = Date.parse(`${data}T00:00:00Z`);
  return new Date(t + dias * 86_400_000).toISOString().slice(0, 10);
}

/** Uma despesa fixa por pagar agora: ainda não é despesa nem saiu da caixa. */
export interface DespesaFixaPendente {
  id: string;
  descricao: string;
  categoria: string;
  moeda: "KZ" | "USD";
  /** Estimativa em Kz para reservar no «Dinheiro livre» (USD ao câmbio de referência). */
  valorKzEstimado: number;
  usdCentimos: number;
  /** AAAA-MM-DD em que este ciclo ficou a pagar; também é a chave do ciclo. */
  dataDevida: string;
  ciclo: string;
  /** AAAA-MM do ciclo. */
  mes: string;
}

/**
 * A data em que o ciclo atual de uma despesa fixa fica a pagar. Com proximaData guardada manda ela
 * (pagamento + 25 dias). Nas antigas, sem ela: se já há lançamento «fixa-…» do ciclo mensal mais
 * recente, esse ciclo conta como pago (como era antes) e o seguinte só volta 25 dias depois da
 * data desse lançamento; se falta o lançamento do ciclo, está a pagar desde o dia dele. Um só
 * ciclo por despesa: meses em falta antigos não empilham pendentes.
 */
export function dataDevidaDespesaFixa(f: DespesaFixa, lancamentos: Lancamento[], hoy: string, apagadas: Set<string> = new Set()): string {
  if (f.proximaData && /^\d{4}-\d{2}-\d{2}$/.test(f.proximaData)) return f.proximaData;
  const dia = String(Math.min(Math.max(1, f.dia || 1), 28)).padStart(2, "0");
  let mes = /^\d{4}-\d{2}$/.test(f.desde) ? f.desde : hoy.slice(0, 7);
  let ultimaDevida: string | null = null;
  let proximaMensal = `${mes}-${dia}`;
  for (let i = 0; i < 240; i++) {
    const data = `${mes}-${dia}`;
    if (data > hoy) {
      proximaMensal = data;
      break;
    }
    ultimaDevida = data;
    const [a, m] = mes.split("-").map(Number);
    mes = new Date(Date.UTC(a, m, 1)).toISOString().slice(0, 7);
    proximaMensal = `${mes}-${dia}`;
  }
  if (!ultimaDevida) return proximaMensal;
  // Ciclo apagado à mão no sistema antigo («fixa-…-AAAA-MM» em fixasApagadas): salta-se esse
  // ciclo e o seguinte só volta 25 dias depois da data devida apagada.
  if (apagadas.has(`fixa-${f.id}-${ultimaDevida.slice(0, 7)}`) || apagadas.has(`fixa-${f.id}-${ultimaDevida}`)) return somarDias(ultimaDevida, 25);
  const pagos = lancamentos
    .filter((l) => l.tipo === "despesa" && l.id.startsWith(`fixa-${f.id}-`))
    .map((l) => l.data)
    .sort();
  const ultimoPago = pagos.at(-1);
  // Lançamento antigo do ciclo atual (ou posterior): pago; volta 25 dias depois dele.
  if (ultimoPago && ultimoPago >= ultimaDevida) return somarDias(ultimoPago, 25);
  return ultimaDevida;
}

/**
 * As despesas fixas a pagar hoje. Pendente não entra nas despesas nem sai da caixa: só quando o
 * dono clica «Paguei» nasce o lançamento pago. Antes da data devida (ex.: nos 25 dias depois de
 * pagar) não aparece. USD estima-se ao câmbio dado (0: sem estimativa, reserva 0 e vê-se o USD).
 */
export function despesasFixasPendentes(fixas: DespesaFixa[], lancamentos: Lancamento[], hoy: string, cambioEstimado = 0, apagadas: Set<string> = new Set()): DespesaFixaPendente[] {
  const pendentes: DespesaFixaPendente[] = [];
  for (const f of fixas) {
    const dataDevida = dataDevidaDespesaFixa(f, lancamentos, hoy, apagadas);
    if (dataDevida > hoy) continue;
    if ((f.pagamentos ?? []).some((p) => p.ciclo === dataDevida)) continue;
    // Lançamento já existente deste ciclo (ex.: criado antes de a config guardar o pagamento).
    if (lancamentos.some((l) => l.id === `fixa-${f.id}-${dataDevida}`)) continue;
    const moeda = f.moeda === "USD" ? "USD" : "KZ";
    const usdCentimos = moeda === "USD" ? Math.max(0, Math.round(f.valorUsdCentimos ?? 0)) : 0;
    pendentes.push({
      id: f.id,
      descricao: f.descricao,
      categoria: f.categoria || "Outras",
      moeda,
      valorKzEstimado: moeda === "USD" ? Math.round((usdCentimos / 100) * Math.max(0, cambioEstimado)) : Math.max(0, Math.round(f.valor)),
      usdCentimos,
      dataDevida,
      ciclo: dataDevida,
      mes: dataDevida.slice(0, 7),
    });
  }
  return pendentes.sort((a, b) => a.dataDevida.localeCompare(b.dataDevida) || a.descricao.localeCompare(b.descricao));
}

/** Data AAAA-MM-DD como dd/mm/aaaa, para o dono ler o dia completo sem adivinhar o ano. */
export function dataCompleta(data: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(data) ? `${data.slice(8, 10)}/${data.slice(5, 7)}/${data.slice(0, 4)}` : data;
}

/**
 * O estado de uma despesa fixa para mostrar no Dashboard, com as datas que existem de verdade:
 * a pagar desde quando, ou paga em que dia e quando volta. Nos lançamentos antigos (antes do
 * botão «Paguei») só se sabe o mês do ciclo — ultimoPagamentoDia fica null e mostra-se o mês,
 * sem inventar um dia de pagamento que o registo não tem.
 */
export interface DespesaFixaEstado {
  id: string;
  descricao: string;
  categoria: string;
  moeda: "KZ" | "USD";
  valorKzEstimado: number;
  usdCentimos: number;
  /** AAAA-MM-DD em que o ciclo atual ficou (ou fica) a pagar. */
  dataDevida: string;
  ciclo: string;
  estado: "a_pagar" | "paga" | "aguarda";
  /** AAAA-MM-DD do último pagamento, quando o dia real está registado. */
  ultimoPagamentoDia: string | null;
  /** AAAA-MM do último pagamento antigo, quando só o mês se sabe. */
  ultimoPagamentoMes: string | null;
  /** Ciclo do último pagamento lançado (para o poder apagar e lançar outra vez). */
  ultimoPagamentoCiclo: string | null;
  /** Id do lançamento «fixa-…» do último pagamento lançado, quando existe. */
  ultimoLancamentoId: string | null;
}

export function estadosDespesasFixas(fixas: DespesaFixa[], lancamentos: Lancamento[], hoy: string, cambioEstimado = 0, apagadas: Set<string> = new Set()): DespesaFixaEstado[] {
  const pendentes = new Map(despesasFixasPendentes(fixas, lancamentos, hoy, cambioEstimado, apagadas).map((p) => [p.id, p]));
  const estados: DespesaFixaEstado[] = [];
  for (const f of fixas) {
    const pendente = pendentes.get(f.id);
    const dataDevida = pendente?.dataDevida ?? dataDevidaDespesaFixa(f, lancamentos, hoy, apagadas);
    const pagamentos = [...(f.pagamentos ?? [])].filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.dia)).sort((a, b) => a.dia.localeCompare(b.dia));
    const ultimoPagamento = pagamentos.at(-1) ?? null;
    // Lançamentos antigos «fixa-…» sem pagamento registado: provam o mês pago, não o dia.
    const lancamentosAntigos = lancamentos
      .filter((l) => l.tipo === "despesa" && l.id.startsWith(`fixa-${f.id}-`) && !pagamentos.some((p) => l.id === `fixa-${f.id}-${p.ciclo}`))
      .sort((a, b) => a.data.localeCompare(b.data));
    const ultimoAntigo = lancamentosAntigos.at(-1) ?? null;
    const mesAntigo = ultimoAntigo ? (/^\d{4}-\d{2}$/.test(ultimoAntigo.id.slice(`fixa-${f.id}-`.length)) ? ultimoAntigo.id.slice(`fixa-${f.id}-`.length) : ultimoAntigo.data.slice(0, 7)) : null;
    // Paga à espera do regresso: ou o último pagamento + 25 cai na data devida, ou foi o
    // lançamento antigo que empurrou o ciclo seguinte para 25 dias depois dele.
    const pagaAEspera =
      !pendente &&
      dataDevida > hoy &&
      ((ultimoPagamento !== null && somarDias(ultimoPagamento.dia, 25) === dataDevida) || (ultimoAntigo !== null && somarDias(ultimoAntigo.data, 25) === dataDevida));
    const cicloJaPago = !pendente && dataDevida <= hoy && (pagamentos.some((p) => p.ciclo === dataDevida) || lancamentos.some((l) => l.id === `fixa-${f.id}-${dataDevida}`));
    const moeda = f.moeda === "USD" ? "USD" : "KZ";
    const usdCentimos = moeda === "USD" ? Math.max(0, Math.round(f.valorUsdCentimos ?? 0)) : 0;
    estados.push({
      id: f.id,
      descricao: f.descricao,
      categoria: f.categoria || "Outras",
      moeda,
      valorKzEstimado: pendente?.valorKzEstimado ?? (moeda === "USD" ? Math.round((usdCentimos / 100) * Math.max(0, cambioEstimado)) : Math.max(0, Math.round(f.valor))),
      usdCentimos,
      dataDevida,
      ciclo: dataDevida,
      estado: pendente ? "a_pagar" : pagaAEspera || cicloJaPago ? "paga" : "aguarda",
      ultimoPagamentoDia: ultimoPagamento?.dia ?? null,
      ultimoPagamentoMes: ultimoPagamento ? null : mesAntigo,
      ultimoPagamentoCiclo: ultimoPagamento?.ciclo ?? null,
      ultimoLancamentoId: ultimoPagamento ? `fixa-${f.id}-${ultimoPagamento.ciclo}` : (ultimoAntigo?.id ?? null),
    });
  }
  const ordem = { a_pagar: 0, paga: 1, aguarda: 2 } as const;
  return estados.sort((a, b) => ordem[a.estado] - ordem[b.estado] || a.dataDevida.localeCompare(b.dataDevida) || a.descricao.localeCompare(b.descricao));
}

export interface DinheiroLivre {
  valor: number;
  saldoCaixa: number;
  /** Devido aos entregadores ainda por pagar (só saldos positivos, por pessoa). */
  entregadores: number;
  /** Custo dos produtos vendidos no mês corrente: envelope para repor stock. */
  custoProdutos: number;
  /** Anúncios ainda por pagar à Meta (o já pago já saiu da caixa; não se reserva outra vez). */
  anunciosPorPagar: number;
  /** Despesas fixas a pagar (estimativa em Kz). */
  despesasFixasPorPagar: number;
}

/**
 * «Dinheiro livre»: o que se pode gastar sem preocupação. É uma reserva sobre o saldo de caixa,
 * não muda caixa nem lucro. Sem dupla contagem: da caixa já saíram compras, despesas pagas,
 * pagamentos aos entregadores feitos e anúncios pagos — por isso reserva-se só o devido aos
 * entregadores, o custo do vendido do mês corrente para repor (meses anteriores já se refletiram
 * nas compras/caixa; acumular para sempre contaria a reposição outra vez), os anúncios ainda por
 * pagar e as fixas pendentes. Ao pagar uma reserva, caixa e reserva baixam juntas e o livre só
 * mexe na diferença entre estimativa e valor real.
 */
export function calcularDinheiroLivre(d: {
  saldoCaixa: number;
  devidoEntregadores: number;
  custoProdutosMes: number;
  anunciosPorPagar: number;
  despesasFixasPorPagar: number;
}): DinheiroLivre {
  const entregadores = Math.max(0, Math.round(d.devidoEntregadores));
  const custoProdutos = Math.max(0, Math.round(d.custoProdutosMes));
  const anunciosPorPagar = Math.max(0, Math.round(d.anunciosPorPagar));
  const despesasFixasPorPagar = Math.max(0, Math.round(d.despesasFixasPorPagar));
  const saldoCaixa = Math.round(d.saldoCaixa * 100) / 100;
  return {
    valor: Math.round((saldoCaixa - entregadores - custoProdutos - anunciosPorPagar - despesasFixasPorPagar) * 100) / 100,
    saldoCaixa,
    entregadores,
    custoProdutos,
    anunciosPorPagar,
    despesasFixasPorPagar,
  };
}

// ---- Los gráficos del dashboard: meta diaria, producto con el entregador, facturación por producto ----

export interface LinhaMeta {
  produto: string;
  meta: number;
  vendidas: number;
  /** 0-1 (o más si se pasó). */
  pct: number;
  faltam: number;
}

/** Lo vendido (entregado) de cada producto un día frente a su meta. */
export function metaDoDia(entregas: Entrega[], metas: ConfigFinancas["metasDiarias"], dia: string): LinhaMeta[] {
  return metas
    .filter((m) => m.meta > 0)
    .map((m) => {
      const k = normalizarTexto(m.produto);
      const vendidas = entregas.filter((e) => e.estado === "entregue" && e.dia === dia).reduce((s, e) => s + itensDaEntrega(e).filter((i) => normalizarTexto(i.producto) === k).reduce((a, i) => a + i.cantidad, 0), 0);
      return { produto: m.produto, meta: m.meta, vendidas, pct: vendidas / m.meta, faltam: Math.max(0, m.meta - vendidas) };
    });
}

export interface LinhaEntregador {
  produto: string;
  carregado: number;
  vendidas: number;
  comEle: number;
  /** Lo que le queda frente a lo que se le dio (0-1). */
  pct: number;
  repor: boolean;
  desde: string;
}

/**
 * Lo que tiene el entregador de cada producto: lo que se le dio (cargas, y devoluciones en negativo)
 * menos lo entregado desde la primera carga de ese producto. Como en la hoja ENTREGADOR.
 */
export function stockComEntregador(entregas: Entrega[], cargas: CargaEntregador[], reporQuando: number): LinhaEntregador[] {
  const porProduto = new Map<string, { produto: string; carregado: number; desde: string }>();
  for (const c of cargas) {
    const k = normalizarTexto(c.produto);
    const x = porProduto.get(k) ?? { produto: c.produto, carregado: 0, desde: c.dia };
    x.carregado += c.quantidade;
    if (c.dia < x.desde) x.desde = c.dia;
    porProduto.set(k, x);
  }
  return [...porProduto.entries()].map(([k, x]) => {
    const vendidas = entregas.filter((e) => e.estado === "entregue" && e.dia >= x.desde).reduce((s, e) => s + itensDaEntrega(e).filter((i) => normalizarTexto(i.producto) === k).reduce((a, i) => a + i.cantidad, 0), 0);
    const comEle = Math.max(0, x.carregado - vendidas);
    return { produto: x.produto, carregado: x.carregado, vendidas, comEle, pct: x.carregado > 0 ? comEle / x.carregado : 0, repor: comEle <= reporQuando, desde: x.desde };
  });
}

/** Lo cobrado por producto en unos días (con sus tasas), del que más al que menos. */
export function faturamentoPorProduto(entregas: Entrega[], desde: string, hasta: string): { produto: string; valor: number; unidades: number }[] {
  const m = new Map<string, { produto: string; valor: number; unidades: number }>();
  for (const e of entregas) {
    if (e.estado !== "entregue" || e.dia < desde || e.dia > hasta) continue;
    // Cada produto com o seu subtotal; a taxa da zona não se reparte por produto.
    for (const i of itensDaEntrega(e)) {
      const k = normalizarTexto(i.producto);
      const x = m.get(k) ?? { produto: i.producto, valor: 0, unidades: 0 };
      x.valor += i.precio * i.cantidad;
      x.unidades += i.cantidad;
      m.set(k, x);
    }
  }
  return [...m.values()].sort((a, b) => b.valor - a.valor);
}

/** Lo cobrado cada día (entregas entregadas), con todos los días del intervalo aunque estén a cero. */
export function faturamentoPorDia(entregas: Entrega[], desde: string, hasta: string): { dia: string; valor: number; entregas: number }[] {
  const m = new Map<string, { valor: number; entregas: number }>();
  for (const e of entregas) {
    if (e.estado !== "entregue" || e.dia < desde || e.dia > hasta) continue;
    const x = m.get(e.dia) ?? { valor: 0, entregas: 0 };
    x.valor += receitaDaEntrega(e);
    x.entregas += 1;
    m.set(e.dia, x);
  }
  const dias: { dia: string; valor: number; entregas: number }[] = [];
  for (let t = Date.parse(`${desde}T00:00:00Z`); t <= Date.parse(`${hasta}T00:00:00Z`); t += 86_400_000) {
    const dia = new Date(t).toISOString().slice(0, 10);
    dias.push({ dia, ...(m.get(dia) ?? { valor: 0, entregas: 0 }) });
  }
  return dias;
}
