import { guardarConfigFinancas, guardarLancamento, guardarMutaciones, importarEntregaFeita, leerConfigFinancas, leerEntregasDomicilio, leerLancamentos, leerLead } from "./bd";
import { configuracionActiva } from "./configuracion-servidor";
import { type Entrega, type Pagamento, normalizarTexto } from "./entregas";
import { CATEGORIA_PESSOAL, CATEGORIA_STOCK_INICIAL, CATEGORIAS_DESPESA, type ConfigFinancas, type Lancamento } from "./financas";
import { crearLead, idDeLead } from "./negocio";
import { normalizarTelefono } from "./regional";

// Importar los datos de la hoja de cálculo de gestión (ventas, compras, gastos, pagos a Meta, stock
// inicial, carga del entregador y metas). Primero se enseña lo que entraría y lo que ya está en el
// CRM; después se aplica solo lo marcado. Cada fila tiene un id fijo: importar dos veces no duplica.

const DIA = /^\d{4}-\d{2}-\d{2}$/;

export interface DadosPlanilha {
  vendas?: { n: number; dia: string; produto: string; quantidade: number; precoUnit: number; total: number; pagamento?: string; cliente?: string; telefone?: string; local?: string; hora?: string }[];
  compras?: { n: number; dia: string; fornecedor?: string; produto: string; quantidade: number; valor: number }[];
  despesas?: { n: number; dia: string; descricao: string; valor: number; categoria: string }[];
  pagamentosMeta?: { n: number; dia: string; kz: number; usd?: number }[];
  stockInicial?: { dia: string; produto: string; quantidade: number; valor: number }[];
  cargasEntregador?: { dia: string; produto: string; quantidade: number }[];
  metasDiarias?: { produto: string; meta: number }[];
}

export type Grupo = "venda" | "compra" | "stock" | "despesa" | "meta" | "carga" | "metas";

export interface ItemImportacao {
  chave: string;
  grupo: Grupo;
  dia: string;
  texto: string;
  valor: number | null;
  jaExiste: boolean;
  /** Marcado por defecto en la vista previa. */
  marcado: boolean;
  /** Pago a Meta: falta saber los dólares. */
  precisaUsd?: boolean;
  nota?: string;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
const txt = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const ultimos9 = (t: string) => t.replace(/\D/g, "").slice(-9);

function pagamentoDe(p: string | undefined): Pagamento | null {
  const k = normalizarTexto(p ?? "");
  if (k === "dinheiro") return "dinheiro";
  if (k === "tpa") return "tpa";
  if (k.includes("multicaixa") || k.includes("transfer")) return "transferencia";
  return null;
}

/** Revisa el archivo: devuelve el error o los datos limpios. */
export function lerDados(c: unknown): DadosPlanilha | string {
  if (!c || typeof c !== "object") return "O ficheiro não tem dados";
  const d = c as Record<string, unknown>;
  const lista = (k: string) => (Array.isArray(d[k]) ? (d[k] as Record<string, unknown>[]).slice(0, 2000) : []);
  const ok = (dia: unknown) => typeof dia === "string" && DIA.test(dia);
  const out: DadosPlanilha = {
    vendas: lista("vendas")
      .filter((v) => ok(v.dia) && txt(v.produto) && num(v.quantidade) > 0 && num(v.total) >= 0)
      .map((v) => ({
        n: Math.trunc(num(v.n)),
        dia: v.dia as string,
        produto: txt(v.produto, 80),
        quantidade: Math.round(num(v.quantidade)),
        precoUnit: Math.round(num(v.precoUnit) || num(v.total) / num(v.quantidade)),
        total: Math.round(num(v.total)),
        pagamento: txt(v.pagamento, 30),
        cliente: txt(v.cliente, 80),
        telefone: txt(String(v.telefone ?? ""), 30),
        local: txt(v.local, 200),
        hora: /^\d{2}:\d{2}$/.test(txt(v.hora)) ? txt(v.hora) : "",
      }))
      .filter((v) => Number.isInteger(v.n)),
    compras: lista("compras")
      .filter((v) => ok(v.dia) && txt(v.produto) && num(v.quantidade) > 0 && num(v.valor) >= 0 && Number.isInteger(num(v.n)))
      .map((v) => ({ n: num(v.n), dia: v.dia as string, fornecedor: txt(v.fornecedor, 120), produto: txt(v.produto, 80), quantidade: Math.round(num(v.quantidade)), valor: Math.round(num(v.valor)) })),
    despesas: lista("despesas")
      .filter((v) => ok(v.dia) && num(v.valor) > 0 && Number.isInteger(num(v.n)))
      .map((v) => ({ n: num(v.n), dia: v.dia as string, descricao: txt(v.descricao, 200) || "Despesa", valor: Math.round(num(v.valor)), categoria: txt(v.categoria, 60) || "Outras" })),
    pagamentosMeta: lista("pagamentosMeta")
      .filter((v) => ok(v.dia) && num(v.kz) > 0 && Number.isInteger(num(v.n)))
      .map((v) => ({ n: num(v.n), dia: v.dia as string, kz: Math.round(num(v.kz)), ...(num(v.usd) > 0 ? { usd: num(v.usd) } : {}) })),
    stockInicial: lista("stockInicial")
      .filter((v) => ok(v.dia) && txt(v.produto) && num(v.quantidade) > 0 && num(v.valor) >= 0)
      .map((v) => ({ dia: v.dia as string, produto: txt(v.produto, 80), quantidade: Math.round(num(v.quantidade)), valor: Math.round(num(v.valor)) })),
    cargasEntregador: lista("cargasEntregador")
      .filter((v) => ok(v.dia) && txt(v.produto) && Number.isInteger(num(v.quantidade)) && num(v.quantidade) !== 0)
      .map((v) => ({ dia: v.dia as string, produto: txt(v.produto, 80), quantidade: num(v.quantidade) })),
    metasDiarias: lista("metasDiarias")
      .filter((v) => txt(v.produto) && Number.isInteger(num(v.meta)) && num(v.meta) >= 0)
      .map((v) => ({ produto: txt(v.produto, 80), meta: num(v.meta) })),
  };
  const total = Object.values(out).reduce((s, l) => s + (l as unknown[]).length, 0);
  return total > 0 ? out : "Não encontrei nada para importar neste ficheiro";
}

const slug = (s: string) => normalizarTexto(s).replace(/ /g, "-").slice(0, 30) || "x";

/** Lo que entraría, fila a fila, y si ya está en el CRM. */
export function previsualizar(d: DadosPlanilha, crm: { entregas: Entrega[]; lancamentos: Lancamento[]; config: ConfigFinancas }): ItemImportacao[] {
  const itens: ItemImportacao[] = [];
  const ids = new Set(crm.entregas.map((e) => e.id));
  const lids = new Set(crm.lancamentos.map((l) => l.id));
  for (const v of d.vendas ?? []) {
    const id = `planilha:venda:${v.n}`;
    const t9 = ultimos9(v.telefone ?? "");
    const igual = crm.entregas.find(
      (e) => e.estado !== "cancelada" && e.dia === v.dia && t9 && ultimos9(e.telefono) === t9 && normalizarTexto(e.producto) === normalizarTexto(v.produto),
    );
    const jaExiste = ids.has(id) || !!igual;
    itens.push({
      chave: `venda:${v.n}`,
      grupo: "venda",
      dia: v.dia,
      texto: `${v.quantidade}× ${v.produto} · ${v.cliente || "Cliente"}${v.local ? ` · ${v.local}` : ""}`,
      valor: v.total,
      jaExiste,
      marcado: !jaExiste,
      ...(igual && !ids.has(id) ? { nota: `Já está nas Entregas (${igual.estado})` } : {}),
    });
  }
  const parecido = (l: Lancamento, tipo: string, dia: string, valor: number) => l.tipo === tipo && l.data === dia && Math.abs(l.valor - valor) <= 1;
  for (const c of d.compras ?? []) {
    const id = `plan-compra-${c.n}`;
    const jaExiste = lids.has(id) || crm.lancamentos.some((l) => parecido(l, "compra", c.dia, c.valor) && normalizarTexto(l.produto) === normalizarTexto(c.produto));
    itens.push({ chave: `compra:${c.n}`, grupo: "compra", dia: c.dia, texto: `${c.quantidade}× ${c.produto}${c.fornecedor ? ` · ${c.fornecedor}` : ""}`, valor: c.valor, jaExiste, marcado: !jaExiste });
  }
  for (const s of d.stockInicial ?? []) {
    const id = `plan-stock-${slug(s.produto)}-${s.dia}`;
    const jaExiste = lids.has(id);
    itens.push({
      chave: `stock:${slug(s.produto)}:${s.dia}`,
      grupo: "stock",
      dia: s.dia,
      texto: `${s.quantidade}× ${s.produto} em armazém`,
      valor: s.valor,
      jaExiste,
      marcado: !jaExiste,
      nota: "Conta no stock e no custo, não sai da caixa",
    });
  }
  for (const x of d.despesas ?? []) {
    const id = `plan-desp-${x.n}`;
    const jaExiste = lids.has(id) || crm.lancamentos.some((l) => parecido(l, "despesa", x.dia, x.valor));
    // El sueldo del entregador: el CRM ya lo cuenta por entrega; solo si no se pagó con «Paguei».
    const ordenado = /sal[aá]rio/i.test(`${x.categoria} ${x.descricao}`);
    itens.push({
      chave: `despesa:${x.n}`,
      grupo: "despesa",
      dia: x.dia,
      texto: `${x.descricao} · ${x.categoria}`,
      valor: x.valor,
      jaExiste,
      marcado: !jaExiste && !ordenado,
      ...(ordenado ? { nota: "Marca só se não carregaste em «Paguei» no CRM por este pagamento" } : {}),
    });
  }
  for (const p of d.pagamentosMeta ?? []) {
    const jaExiste = crm.config.pagamentosMeta.some((m) => m.dia === p.dia && Math.abs(m.kz - p.kz) <= 1);
    itens.push({
      chave: `meta:${p.n}`,
      grupo: "meta",
      dia: p.dia,
      texto: "Pagamento à Meta (anúncios)",
      valor: p.kz,
      jaExiste,
      marcado: !jaExiste,
      precisaUsd: !p.usd,
      nota: p.usd ? `${p.usd} USD` : "Conta como custo dos anúncios. Os dólares são opcionais",
    });
  }
  (d.cargasEntregador ?? []).forEach((c, i) => {
    const jaExiste = crm.config.cargasEntregador.some((x) => x.dia === c.dia && normalizarTexto(x.produto) === normalizarTexto(c.produto) && x.quantidade === c.quantidade);
    itens.push({ chave: `carga:${i}`, grupo: "carga", dia: c.dia, texto: `${c.quantidade > 0 ? "Deste" : "Devolveu"} ${Math.abs(c.quantidade)}× ${c.produto} ao entregador`, valor: null, jaExiste, marcado: !jaExiste });
  });
  if ((d.metasDiarias ?? []).length) {
    const texto = (d.metasDiarias ?? []).map((m) => `${m.produto} ${m.meta}/dia`).join(" · ");
    const jaExiste = (d.metasDiarias ?? []).every((m) => crm.config.metasDiarias.some((x) => normalizarTexto(x.produto) === normalizarTexto(m.produto) && x.meta === m.meta));
    itens.push({ chave: "metas", grupo: "metas", dia: "", texto: `Metas diárias: ${texto}`, valor: null, jaExiste, marcado: !jaExiste });
  }
  return itens;
}

export async function lerCrm() {
  const [entregas, lancamentos, config] = await Promise.all([leerEntregasDomicilio(), leerLancamentos(), leerConfigFinancas()]);
  return { entregas, lancamentos, config };
}

/** Aplica lo marcado. `usd`: los dólares de cada pago a Meta (por clave). */
export async function aplicar(d: DadosPlanilha, escolhidos: Set<string>, usd: Record<string, number>, agora = Date.now()): Promise<{ feitos: number; saltados: string[] }> {
  const crm = await lerCrm();
  const previa = new Map(previsualizar(d, crm).map((i) => [i.chave, i]));
  const vale = (chave: string) => escolhidos.has(chave) && previa.get(chave) && !previa.get(chave)!.jaExiste;
  const saltados: string[] = [];
  let feitos = 0;
  const { perfil, config: cfg } = await configuracionActiva();

  for (const v of d.vendas ?? []) {
    if (!vale(`venda:${v.n}`)) continue;
    // Na planilha uns números levam o indicativo (244…) e outros não.
    const digitos = (v.telefone ?? "").replace(/\D/g, "");
    const telefono = (digitos.length > 9 ? normalizarTelefono(`+${digitos}`, cfg.regional.prefijo) : null) ?? normalizarTelefono(digitos, cfg.regional.prefijo);
    if (!telefono) {
      saltados.push(`Venda nº ${v.n}: o telefone não é válido`);
      continue;
    }
    const leadId = idDeLead(telefono, perfil.id);
    const lead = await leerLead(leadId).catch(() => undefined);
    const ts = Date.parse(`${v.dia}T12:00:00Z`) || agora;
    if (!lead) {
      const novo = crearLead({ telefono, perfilId: perfil.id, perfilNombre: cfg.negocio.nombre, nombre: v.cliente || "Cliente", origen: "manual", estado: "visita", creadoEn: ts });
      await guardarMutaciones([{ t: "lead", lead: novo }]);
    }
    const ok = await importarEntregaFeita(
      {
        id: `planilha:venda:${v.n}`,
        leadId,
        nombre: lead?.nombre ?? (v.cliente || "Cliente"),
        telefono,
        producto: v.produto,
        cantidad: v.quantidade,
        precio: v.precoUnit,
        subtotal: v.total,
        zona: null,
        taxa: 0,
        total: v.total,
        dia: v.dia,
        hora: v.hora ?? "",
        local: v.local ?? "",
        localPorConfirmar: false,
        estado: "entregue",
        motivo: null,
        pagamento: pagamentoDe(v.pagamento),
        audio: null,
        creadoEn: ts,
        actualizadoEn: ts,
      },
      `Venda importada da planilha (pedido nº ${v.n})`,
    );
    if (ok) feitos++;
  }

  const lanc = async (l: Omit<Lancamento, "criadoEm">) => {
    await guardarLancamento({ ...l, criadoEm: agora });
    feitos++;
  };
  for (const c of d.compras ?? []) {
    if (!vale(`compra:${c.n}`)) continue;
    await lanc({ id: `plan-compra-${c.n}`, tipo: "compra", data: c.dia, descricao: "", categoria: "", fornecedor: c.fornecedor ?? "", produto: c.produto, quantidade: c.quantidade, valor: c.valor });
  }
  for (const s of d.stockInicial ?? []) {
    if (!vale(`stock:${slug(s.produto)}:${s.dia}`)) continue;
    await lanc({ id: `plan-stock-${slug(s.produto)}-${s.dia}`, tipo: "compra", data: s.dia, descricao: "Stock que havia em armazém", categoria: CATEGORIA_STOCK_INICIAL, fornecedor: "", produto: s.produto, quantidade: s.quantidade, valor: s.valor });
  }
  for (const x of d.despesas ?? []) {
    if (!vale(`despesa:${x.n}`)) continue;
    const categoria = (CATEGORIAS_DESPESA as readonly string[]).includes(x.categoria) ? x.categoria : x.categoria === "Pessoal" ? CATEGORIA_PESSOAL : "Outras";
    await lanc({ id: `plan-desp-${x.n}`, tipo: "despesa", data: x.dia, descricao: x.descricao, categoria, fornecedor: "", produto: "", quantidade: 0, valor: x.valor });
  }

  const config = await leerConfigFinancas();
  const cambios: Partial<ConfigFinancas> = {};
  const pagamentos = [...config.pagamentosMeta];
  for (const p of d.pagamentosMeta ?? []) {
    const chave = `meta:${p.n}`;
    if (!vale(chave)) continue;
    // Sem dólares: paga tudo o que estava por pagar até esse dia.
    const dolares = p.usd ?? usd[chave];
    const centimos = typeof dolares === "number" && dolares > 0 && dolares <= 1_000_000 ? Math.round(dolares * 100) : 0;
    pagamentos.push({ id: `pm-plan-${p.n}`, dia: p.dia, usd: centimos, kz: p.kz });
    feitos++;
  }
  if (pagamentos.length !== config.pagamentosMeta.length) cambios.pagamentosMeta = pagamentos;
  const cargas = [...config.cargasEntregador];
  (d.cargasEntregador ?? []).forEach((c, i) => {
    if (!vale(`carga:${i}`)) return;
    cargas.push({ id: `ce-plan-${c.dia}-${slug(c.produto)}-${i}`, dia: c.dia, produto: c.produto, quantidade: c.quantidade });
    feitos++;
  });
  if (cargas.length !== config.cargasEntregador.length) cambios.cargasEntregador = cargas;
  if (vale("metas")) {
    const metas = [...config.metasDiarias];
    for (const m of d.metasDiarias ?? []) {
      const i = metas.findIndex((x) => normalizarTexto(x.produto) === normalizarTexto(m.produto));
      if (i >= 0) metas.splice(i, 1);
      if (m.meta > 0) metas.push(m);
    }
    cambios.metasDiarias = metas;
    feitos++;
  }
  if (Object.keys(cambios).length) await guardarConfigFinancas(cambios);
  return { feitos, saltados };
}
