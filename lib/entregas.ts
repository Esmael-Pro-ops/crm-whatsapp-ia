// Entregas a domicilio: productos, zonas con tasa y el cálculo del total. Lo decide el código, no el
// modelo: el asistente pregunta, la herramienta calcula y devuelve los importes exactos. Puro: lo
// usan el servidor y el navegador.

export interface ProductoEntrega {
  nombre: string;
  /** Otras formas en que lo escribe el cliente. */
  alias: string[];
  /** Precio por unidad, en la moneda del negocio. */
  precio: number;
  /** Lo que es y para qué sirve: el asistente lo cuenta y va con la foto. */
  descricao?: string;
  /** Benefícios do produto, escritos pelo dono no painel: o entregador vê-os na aba Produtos. */
  beneficios?: string;
  /** Modo de uso, escrito pelo dono no painel: o entregador vê-o na aba Produtos. */
  modoUso?: string;
}

export interface ZonaEntrega {
  nombre: string;
  alias: string[];
  /** Tasa adicional. 0 = gratis; null = no se entrega allí. */
  taxa: number | null;
}

export interface CatalogoEntregas {
  productos: ProductoEntrega[];
  zonas: ZonaEntrega[];
  /** Zona por defecto cuando el sitio no coincide con ninguna: null = hay que confirmarla con una persona. */
  zonaGratisPorDefecto: string | null;
}

/** Lo de la E.I Store en Benguela. Se cambia desde el panel. */
export const CATALOGO_POR_DEFECTO: CatalogoEntregas = {
  productos: [{ nombre: "Sabão preto", alias: ["sabao preto", "sabão", "sabao", "sabonete preto"], precio: 6000 }],
  zonas: [
    { nombre: "Benguela (cidade)", alias: ["benguela", "cidade de benguela", "centro"], taxa: 0 },
    { nombre: "Lobito", alias: ["lobito", "lubito"], taxa: 3000 },
    { nombre: "Catumbela", alias: ["catumbela"], taxa: 1000 },
    { nombre: "Graça", alias: ["graca", "graça"], taxa: 700 },
    { nombre: "Piadeira", alias: ["piadeira"], taxa: 700 },
    { nombre: "Bela Vista", alias: ["bela vista"], taxa: 700 },
    { nombre: "Miramar", alias: ["miramar"], taxa: 700 },
    { nombre: "Baía Farta", alias: ["baia farta", "baía farta", "bahia farta", "bahia"], taxa: null },
  ],
  zonaGratisPorDefecto: null,
};

export const ESTADOS_ENTREGA = ["agendada", "em_rota", "entregue", "remarcada", "cancelada", "imprevisto"] as const;
export type EstadoEntregaDomicilio = (typeof ESTADOS_ENTREGA)[number];

export const PAGAMENTOS = ["tpa", "dinheiro", "transferencia"] as const;
export type Pagamento = (typeof PAGAMENTOS)[number];

/** Pagamento dividido: quanto do total entrou por cada método (soma = total da entrega). */
export type ReparticaoPagamento = Record<Pagamento, number>;

const REPARTICAO_ZERO: ReparticaoPagamento = { dinheiro: 0, transferencia: 0, tpa: 0 };

/**
 * A repartição por método de uma entrega entregue. Com `pagamentos` guardados valem eles;
 * entregas antigas, de método único, valem pelo `pagamento` com o total inteiro nesse
 * método. Sem registo nenhum devolve zeros (quem conta decide o que fazer com isso).
 */
export function reparticaoDePagamento(e: Pick<Entrega, "pagamento" | "pagamentos" | "total">): ReparticaoPagamento {
  const guardada = e.pagamentos;
  if (guardada && typeof guardada === "object") {
    const r: ReparticaoPagamento = { ...REPARTICAO_ZERO };
    let soma = 0;
    for (const m of PAGAMENTOS) {
      const v = guardada[m];
      if (Number.isInteger(v) && (v as number) > 0) { r[m] = v as number; soma += v as number; }
    }
    if (soma > 0) return r;
  }
  if (e.pagamento) return { ...REPARTICAO_ZERO, [e.pagamento]: e.total };
  return { ...REPARTICAO_ZERO };
}

/** O método principal de uma repartição (a maior parte), para compatibilidade com o registo antigo. */
export function pagamentoPrincipal(r: ReparticaoPagamento): Pagamento {
  return (["dinheiro", "transferencia", "tpa"] as Pagamento[]).reduce((a, b) => (r[b] > r[a] ? b : a), "dinheiro" as Pagamento);
}

/**
 * Valida uma repartição que chega do painel/entregador contra o total da entrega: só os
 * três métodos, valores inteiros não negativos e a soma tem de bater com o total.
 * Devolve a repartição limpa (só partes maiores que zero) ou o erro em português.
 */
export function validarReparticaoPagamento(
  valor: unknown,
  total: number,
): { ok: true; pagamentos: Partial<ReparticaoPagamento>; pagamento: Pagamento } | { ok: false; error: string } {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) {
    return { ok: false, error: "Diz quanto entrou por cada método: dinheiro, transferência e TPA." };
  }
  const bruto = valor as Record<string, unknown>;
  for (const chave of Object.keys(bruto)) {
    if (!(PAGAMENTOS as readonly string[]).includes(chave)) return { ok: false, error: "Método de pagamento não válido: usa dinheiro, transferência ou TPA." };
  }
  const r: ReparticaoPagamento = { ...REPARTICAO_ZERO };
  for (const m of PAGAMENTOS) {
    const v = bruto[m];
    if (v === undefined || v === null || v === "") continue;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
      return { ok: false, error: "Os valores do pagamento dividido têm de ser em Kz, sem negativos." };
    }
    r[m] = v;
  }
  const soma = r.dinheiro + r.transferencia + r.tpa;
  if (soma !== total) {
    return { ok: false, error: `A soma do pagamento dividido (${soma} Kz) tem de bater com o total da entrega (${total} Kz).` };
  }
  const pagamentos: Partial<ReparticaoPagamento> = {};
  for (const m of PAGAMENTOS) if (r[m] > 0) pagamentos[m] = r[m];
  return { ok: true, pagamentos, pagamento: pagamentoPrincipal(r) };
}

/** Uma linha de produtos da entrega: produto, quantidade e preço por unidade combinado. */
export interface ItemEntrega {
  producto: string;
  cantidad: number;
  precio: number;
}

export interface Entrega {
  id: string;
  leadId: string;
  nombre: string;
  telefono: string;
  /** Primeiro produto (compatibilidade); a lista completa vai em `itens`. */
  producto: string;
  /** Total de unidades de todos os itens. */
  cantidad: number;
  /** Preço por unidade do primeiro item. */
  precio: number;
  /** Todos os produtos da entrega. Ausente nas antigas: vale o produto único acima. */
  itens?: ItemEntrega[];
  subtotal: number;
  zona: string | null;
  taxa: number;
  total: number;
  /** AAAA-MM-DD */
  dia: string;
  /** HH:MM, o "" si no la ha dicho. */
  hora: string;
  local: string;
  localPorConfirmar: boolean;
  estado: EstadoEntregaDomicilio;
  motivo: string | null;
  pagamento: Pagamento | null;
  /** Pagamento dividido por método (soma = total); ausente/null nas de método único e nas antigas. */
  pagamentos?: Partial<ReparticaoPagamento> | null;
  /** Nombre del archivo de audio del entregador, si lo hay. */
  audio: string | null;
  /** Quien la cerró desde /entregador (su nombre), si fue él. */
  entregador?: string | null;
  /** Tasa que añade el entregador en el sitio (cliente lejos, otro sitio): ya va sumada en `total`. */
  taxaExtra?: number;
  /** Quando o cliente confirmou a entrega ao responder ao lembrete; null/ausente = não confirmada. */
  confirmadoEm?: number | null;
  /** Estado do lembrete automático: enviado à espera de resposta, confirmado, ou não enviado. */
  lembreteEstado?: "enviado" | "confirmado" | "nao_enviado" | null;
  /** Última ação manual de fechar/remarcar que ainda se pode desfazer (botão Desfazer). */
  desfazer?: { anterior: EstadoEntregaDomicilio; diaAnterior: string; horaAnterior: string; ts: number } | null;
  creadoEn: number;
  actualizadoEn: number;
}

/** Sin mayúsculas, sin acentos y con un solo espacio. */
export function normalizarTexto(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Os itens da entrega; entregas antigas sem lista valem pelo produto único. */
export function itensDaEntrega(e: Pick<Entrega, "producto" | "cantidad" | "precio" | "itens">): ItemEntrega[] {
  const validos = (e.itens ?? []).filter((i) => i && typeof i.producto === "string" && i.producto.trim() && Number.isInteger(i.cantidad) && i.cantidad > 0 && Number.isInteger(i.precio) && i.precio >= 0);
  return validos.length ? validos.map((i) => ({ producto: i.producto, cantidad: i.cantidad, precio: i.precio })) : [{ producto: e.producto, cantidad: Math.max(1, e.cantidad || 1), precio: e.precio }];
}

export function subtotalItens(itens: ItemEntrega[]): number {
  return itens.reduce((s, i) => s + i.precio * i.cantidad, 0);
}

/** «2× Sabão preto + 1× Sabão mulato» para cartões, lembretes e avisos. */
export function resumoItens(e: Pick<Entrega, "producto" | "cantidad" | "precio" | "itens">): string {
  return itensDaEntrega(e).map((i) => `${i.cantidad}× ${i.producto}`).join(" + ");
}

function contiene(texto: string, frase: string): boolean {
  const t = ` ${normalizarTexto(texto)} `;
  const f = normalizarTexto(frase);
  return f.length > 0 && t.includes(` ${f} `);
}

/** Distância de edição, com teto: devolve >max em quanto passa do limite. */
function distancia(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let fila = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const nova = [i];
    let minimo = i;
    for (let j = 1; j <= b.length; j++) {
      nova[j] = Math.min(fila[j] + 1, nova[j - 1] + 1, fila[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      minimo = Math.min(minimo, nova[j]);
    }
    if (minimo > max) return max + 1;
    fila = nova;
  }
  return fila[b.length];
}

/**
 * Grafia parecida: cada palavra do alias aparece no texto igual ou com um erro de escrita
 * (palavras de 5+ letras admitem 1 troca/letra a mais ou a menos; de 9+, 2). Palavras curtas
 * («graça», «bahia») só exatas, já sem acentos nem caixa via normalizarTexto — um erro numa
 * palavra curta pode ser outro bairro, e aí quem decide é uma pessoa, não o código.
 */
function contieneParecido(texto: string, frase: string): boolean {
  const palavrasTexto = normalizarTexto(texto).split(" ").filter(Boolean);
  const palavrasFrase = normalizarTexto(frase).split(" ").filter(Boolean);
  if (palavrasFrase.length === 0 || palavrasFrase.length > palavrasTexto.length) return false;
  for (let inicio = 0; inicio + palavrasFrase.length <= palavrasTexto.length; inicio++) {
    const casa = palavrasFrase.every((p, k) => {
      const t = palavrasTexto[inicio + k];
      if (t === p) return true;
      const max = p.length >= 9 ? 2 : p.length >= 5 ? 1 : 0;
      return max > 0 && distancia(t, p, max) <= max;
    });
    if (casa) return true;
  }
  return false;
}

/**
 * La zona que nombra el texto. Gana el alias más largo («bela vista» antes que «vista»).
 * Sem coincidência exata, aceita grafia parecida — mas só se apontar para UMA zona: se o erro
 * de escrita puder ser dois bairros, devolve null e a conversa passa a uma pessoa.
 */
export function buscarZona(texto: string, cat: CatalogoEntregas = CATALOGO_POR_DEFECTO): ZonaEntrega | null {
  let mejor: { zona: ZonaEntrega; largo: number } | null = null;
  for (const zona of cat.zonas) {
    for (const alias of [zona.nombre, ...zona.alias]) {
      const largo = normalizarTexto(alias).length;
      if (contiene(texto, alias) && (!mejor || largo > mejor.largo)) mejor = { zona, largo };
    }
  }
  if (mejor) return mejor.zona;
  const parecidas = new Map<string, ZonaEntrega>();
  for (const zona of cat.zonas) {
    if ([zona.nombre, ...zona.alias].some((alias) => contieneParecido(texto, alias))) parecidas.set(zona.nombre, zona);
  }
  return parecidas.size === 1 ? [...parecidas.values()][0] : null;
}

export function buscarProducto(texto: string, cat: CatalogoEntregas = CATALOGO_POR_DEFECTO): ProductoEntrega | null {
  let mejor: { p: ProductoEntrega; largo: number } | null = null;
  for (const p of cat.productos) {
    for (const alias of [p.nombre, ...p.alias]) {
      const largo = normalizarTexto(alias).length;
      if (contiene(texto, alias) && (!mejor || largo > mejor.largo)) mejor = { p, largo };
    }
  }
  if (mejor) return mejor.p;
  return cat.productos.length === 1 && !texto.trim() ? cat.productos[0] : null;
}

export type ResultadoCalculo =
  | { ok: true; producto: string; cantidad: number; precio: number; subtotal: number; zona: string | null; taxa: number; total: number; localPorConfirmar: boolean }
  | { ok: false; motivo: "producto_desconocido"; productos: string[] }
  | { ok: false; motivo: "cantidad_invalida" }
  | { ok: false; motivo: "sin_entrega"; zona: string; zonasGratis: string[] }
  | { ok: false; motivo: "zona_desconocida"; zonas: string[] };

/**
 * El total de una entrega. Sin local, el total va sin tasa y queda «local por confirmar». Con un
 * local que no está en la tabla, no se inventa nada: zona_desconocida.
 */
export function calcularEntrega(
  p: { producto: string; cantidad: number; local?: string },
  cat: CatalogoEntregas = CATALOGO_POR_DEFECTO,
): ResultadoCalculo {
  const producto = buscarProducto(p.producto, cat) ?? (cat.productos.length === 1 ? cat.productos[0] : null);
  if (!producto) return { ok: false, motivo: "producto_desconocido", productos: cat.productos.map((x) => x.nombre) };
  const cantidad = Math.trunc(Number(p.cantidad));
  if (!Number.isFinite(cantidad) || cantidad < 1 || cantidad > 1000) return { ok: false, motivo: "cantidad_invalida" };
  const subtotal = producto.precio * cantidad;
  const local = (p.local ?? "").trim();
  if (!local) {
    return { ok: true, producto: producto.nombre, cantidad, precio: producto.precio, subtotal, zona: null, taxa: 0, total: subtotal, localPorConfirmar: true };
  }
  const zona = buscarZona(local, cat) ?? (cat.zonaGratisPorDefecto ? cat.zonas.find((z) => z.nombre === cat.zonaGratisPorDefecto) ?? null : null);
  if (!zona) return { ok: false, motivo: "zona_desconocida", zonas: cat.zonas.filter((z) => z.taxa !== null).map((z) => z.nombre) };
  if (zona.taxa === null) {
    return { ok: false, motivo: "sin_entrega", zona: zona.nombre, zonasGratis: cat.zonas.filter((z) => z.taxa === 0).map((z) => z.nombre) };
  }
  return {
    ok: true,
    producto: producto.nombre,
    cantidad,
    precio: producto.precio,
    subtotal,
    zona: zona.nombre,
    taxa: zona.taxa,
    total: subtotal + zona.taxa,
    localPorConfirmar: false,
  };
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "" si el día es válido y no ha pasado; si no, el motivo. `hoy` en AAAA-MM-DD, en la zona del negocio. */
export function revisarDia(dia: string, hoy: string): string {
  if (!DIA.test(dia) || Number.isNaN(Date.parse(`${dia}T00:00:00Z`))) return "El día tiene que ir en formato AAAA-MM-DD.";
  if (dia < hoy) return "Ese día ya ha pasado.";
  return "";
}

/** Cuándo se reparte: de lunes a sábado (0 = domingo), de 09:00 a 17:00. Lo decide el código, no el modelo. */
export const HORARIO_ENTREGAS = { dias: [1, 2, 3, 4, 5, 6], desde: "09:00", hasta: "17:00" } as const;

/**
 * Exceção datada decidida por Esmael (2026-12-23, ajustada em 2026-12-24): a E.I Store
 * fecha só na sexta 25 de dezembro de 2026; sábado 26 é dia normal de entregas.
 * Não é mudança permanente de horário: passadas estas datas, nada fica para desligar.
 */
export const DIAS_FECHADOS: readonly string[] = ["2026-12-25"];
export const TEXTO_NATAL_CLIENTE =
  "Fechamos dia 25 pelo Natal. A tua entrega pode ficar para sábado, dia 26: entrega gratuita em Benguela e pagas só na entrega. Confirmas para sábado?";

export function diaFechado(dia: string): boolean {
  return DIAS_FECHADOS.includes(dia);
}
const DIAS_PT = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];

export function diaDaSemana(dia: string): number {
  return new Date(`${dia}T00:00:00Z`).getUTCDay();
}

export function nomeDoDia(dia: string): string {
  return DIAS_PT[diaDaSemana(dia)];
}

/**
 * "" si se puede entregar ese día a esa hora (sin hora vale); si no, lo que hay que decirle al cliente.
 * Con `agora` (dia e hora atuais no fuso da loja, via da IA), hoje numa hora já passada também
 * recusa: nunca fica uma entrega marcada no passado. Sem `agora`, só dia da semana e horário.
 */
export function revisarHorario(dia: string, hora: string, agora?: { fecha: string; hora: string }): string {
  const texto = `trabalhamos de segunda a sábado, das ${HORARIO_ENTREGAS.desde} às ${HORARIO_ENTREGAS.hasta}`;
  if (diaFechado(dia)) {
    return `${dia} a loja está fechada pelo Natal (fechamos só dia 25; sábado 26 é dia normal): não fazemos entregas nesse dia. Não marques: diz ao cliente «${TEXTO_NATAL_CLIENTE}»`;
  }
  if (!(HORARIO_ENTREGAS.dias as readonly number[]).includes(diaDaSemana(dia))) {
    return `${dia} é ${nomeDoDia(dia)}: não fazemos entregas nesse dia (${texto}). Não marques: diz-lho e pede outro dia.`;
  }
  if (hora && (hora < HORARIO_ENTREGAS.desde || hora > HORARIO_ENTREGAS.hasta)) {
    return `Às ${hora} não fazemos entregas (${texto}). Não marques: diz-lho e pede outra hora dentro desse horário.`;
  }
  if (agora && hora && dia === agora.fecha && hora <= agora.hora) {
    return `Hoje às ${hora} já passou (agora são ${agora.hora}). Não marques no passado: propõe uma hora de hoje ainda dentro do horário (${texto}) ou outro dia.`;
  }
  return "";
}

/** A próxima hora redonda de hoje ainda dentro do horário de entregas, ou null se já não há. */
export function proximaHoraValida(agora: { fecha: string; hora: string }): string | null {
  if (diaFechado(agora.fecha)) return null;
  if (!(HORARIO_ENTREGAS.dias as readonly number[]).includes(diaDaSemana(agora.fecha))) return null;
  if (agora.hora < HORARIO_ENTREGAS.desde) return HORARIO_ENTREGAS.desde;
  const seguinte = `${String(Number(agora.hora.slice(0, 2)) + 1).padStart(2, "0")}:00`;
  return seguinte <= HORARIO_ENTREGAS.hasta ? seguinte : null;
}

export function horaValida(hora: string): boolean {
  return hora === "" || HORA.test(hora);
}

/**
 * Remarcar para dia + hora: "" se pode, ou o aviso a mostrar. Sem hora nova mantém a atual.
 * Mesmo dia só com hora diferente (era 10h, cliente pede hoje às 16h); dia/hora já passados
 * recusam — nunca fica uma entrega remarcada no passado. `agora` no fuso da loja (Luanda).
 */
export function erroRemarcar(
  actual: { dia: string; hora: string },
  dia: string,
  horaNova: string | null,
  agora: { fecha: string; hora: string },
): string {
  const hora = horaNova ?? actual.hora;
  if (dia === actual.dia && hora === actual.hora) {
    return "Escolhe um dia ou uma hora diferente da atual para remarcar.";
  }
  if (diaFechado(dia)) return "A loja fecha dia 25 pelo Natal. Escolhe sábado, dia 26, ou outro dia aberto para remarcar.";
  if (dia < agora.fecha) return "Esse dia já passou. Escolhe um dia de hoje em diante para remarcar.";
  if (dia === agora.fecha && hora && hora <= agora.hora) {
    return `Hoje às ${hora} já passou (agora são ${agora.hora}). Escolhe uma hora ainda futura ou outro dia.`;
  }
  return "";
}

/**
 * Trocar o local de uma entrega ainda aberta (agendada ou em rota): a zona escolhida manda na
 * taxa e o total acompanha, sem mexer no preço já combinado (subtotal). A taxa adicional era
 * do local anterior (cliente longe/noutro sítio): ao guardar o local novo ela sai — do total
 * a cobrar e do resumo de ganhos do entregador, que deriva da entrega atual. Se no local novo
 * ainda fizer falta, o entregador volta a pô-la. Sem zona escolhida, deteta-se pelo texto do
 * local; local vazio ou zona
 * desconhecida/sem entrega recusa com aviso em português, sem inventar taxa.
 */
export function trocaLocalEntrega(
  actual: { estado: EstadoEntregaDomicilio; subtotal: number; taxaExtra?: number | null },
  local: string,
  zonaNome: string | null,
  cat: CatalogoEntregas = CATALOGO_POR_DEFECTO,
): { ok: true; local: string; zona: string; taxa: number; taxaExtra: number; total: number } | { ok: false; error: string } {
  if (actual.estado !== "agendada" && actual.estado !== "em_rota") {
    return { ok: false, error: "Só dá para trocar o local de uma entrega agendada. Se já foi entregue ou cancelada, corrige primeiro o estado." };
  }
  const limpo = (local ?? "").trim().slice(0, 300);
  if (!limpo) return { ok: false, error: "Escreve o novo local de entrega." };
  const zona = zonaNome
    ? cat.zonas.find((z) => normalizarTexto(z.nombre) === normalizarTexto(zonaNome)) ?? null
    : buscarZona(limpo, cat) ?? (cat.zonaGratisPorDefecto ? cat.zonas.find((z) => z.nombre === cat.zonaGratisPorDefecto) ?? null : null);
  if (!zona) return { ok: false, error: "Esse local não está na tabela de zonas. Escolhe a zona no formulário." };
  if (zona.taxa === null) return { ok: false, error: `Não fazemos entrega em ${zona.nombre}.` };
  return { ok: true, local: limpo, zona: zona.nombre, taxa: zona.taxa, taxaExtra: 0, total: actual.subtotal + zona.taxa };
}

/** Revisa un catálogo que llega del panel. Devuelve el error o null. */
export function revisarCatalogo(c: unknown): string | null {
  if (!c || typeof c !== "object") return "Falta el catálogo";
  const cat = c as Partial<CatalogoEntregas>;
  if (!Array.isArray(cat.productos) || !Array.isArray(cat.zonas)) return "Faltan los productos o las zonas";
  if (cat.productos.length > 100 || cat.zonas.length > 200) return "Demasiadas filas";
  for (const p of cat.productos) {
    if (!p || typeof p.nombre !== "string" || !p.nombre.trim() || p.nombre.length > 80) return "Un producto no tiene nombre";
    if (!Number.isInteger(p.precio) || p.precio < 0 || p.precio > 1_000_000_000) return `Precio no válido en ${p.nombre}`;
    if (!Array.isArray(p.alias) || p.alias.some((a) => typeof a !== "string" || a.length > 80)) return `Alias no válidos en ${p.nombre}`;
    if (p.descricao !== undefined && (typeof p.descricao !== "string" || p.descricao.length > 600)) return `A descrição de ${p.nombre} é longa demais (600 letras)`;
    if (p.beneficios !== undefined && (typeof p.beneficios !== "string" || p.beneficios.length > 600)) return `Os benefícios de ${p.nombre} são longos demais (600 letras)`;
    if (p.modoUso !== undefined && (typeof p.modoUso !== "string" || p.modoUso.length > 600)) return `O modo de uso de ${p.nombre} é longo demais (600 letras)`;
  }
  for (const z of cat.zonas) {
    if (!z || typeof z.nombre !== "string" || !z.nombre.trim() || z.nombre.length > 80) return "Una zona no tiene nombre";
    if (z.taxa !== null && (!Number.isInteger(z.taxa) || z.taxa < 0 || z.taxa > 1_000_000_000)) return `Tasa no válida en ${z.nombre}`;
    if (!Array.isArray(z.alias) || z.alias.some((a) => typeof a !== "string" || a.length > 80)) return `Alias no válidos en ${z.nombre}`;
  }
  if (cat.zonaGratisPorDefecto != null && typeof cat.zonaGratisPorDefecto !== "string") return "Zona por defecto no válida";
  return null;
}

/**
 * Funde uma parte editada (produtos OU zonas) no catálogo atual, sem tocar na outra parte nem na
 * zona grátis por defeito: guardar na aba Catálogo nunca apaga as zonas, e guardar na aba Zonas
 * nunca apaga os produtos. Quem guarda relê o catálogo fresco e funde sobre ele.
 */
export function fundirCatalogo(actual: CatalogoEntregas, parte: Partial<Pick<CatalogoEntregas, "productos" | "zonas">>): CatalogoEntregas {
  return {
    productos: parte.productos ?? actual.productos,
    zonas: parte.zonas ?? actual.zonas,
    zonaGratisPorDefecto: actual.zonaGratisPorDefecto,
  };
}

/** Los importes que salen de un cálculo: el validador los acepta en la respuesta. */
export function importesDeCalculo(r: ResultadoCalculo): number[] {
  if (!r.ok) return [];
  return [r.precio, r.subtotal, r.taxa, r.total].filter((n) => n > 0);
}
