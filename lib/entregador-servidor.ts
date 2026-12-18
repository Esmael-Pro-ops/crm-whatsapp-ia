import { type Entregador, leerEntregadores } from "./bd";
import { buscarProducto, itensDaEntrega, normalizarTexto, type CatalogoEntregas, type Entrega, type ItemEntrega } from "./entregas";
import { COOKIE_ENTREGADOR, entregadorDeCookie, leerCookie } from "./sesion-entregador";

/** El entregador que hace la petición, o null. Las rutas de /api/entregador/* lo piden siempre. */
export async function entregadorDePeticion(request: Request): Promise<Entregador | null> {
  const valor = leerCookie(request.headers.get("cookie"), COOKIE_ENTREGADOR);
  if (!valor) return null;
  return entregadorDeCookie(valor, await leerEntregadores(), Date.now());
}

export const SIN_ENTREGADOR = () =>
  Response.json({ ok: false, error: "Entra com o teu código", codigo: "entregador" }, { status: 401, headers: { "Cache-Control": "no-store" } });

/** El audio llega en JSON (el proxy solo deja escribir en JSON): {mime, datos en base64}. Hasta 4 MB. */
export function leerAudioDeCuerpo(c: unknown): { mime: string; datos: Uint8Array } | string {
  const cuerpo = c as { mime?: unknown; datos?: unknown } | null;
  if (!cuerpo || typeof cuerpo.mime !== "string" || typeof cuerpo.datos !== "string") return "Falta o áudio";
  const mime = cuerpo.mime.split(";")[0].trim().toLowerCase();
  if (!/^audio\/[a-z0-9.+-]{1,30}$/.test(mime)) return "Formato de áudio não suportado";
  if (cuerpo.datos.length > 5_600_000) return "O áudio é demasiado longo (máximo uns 4 minutos)";
  const datos = new Uint8Array(Buffer.from(cuerpo.datos, "base64"));
  if (datos.length === 0) return "O áudio está vazio";
  return { mime, datos };
}

export function respuestaAudio(a: { mime: string; datos: Uint8Array }): Response {
  return new Response(Buffer.from(a.datos), { headers: { "Content-Type": a.mime, "Cache-Control": "private, no-store" } });
}

/**
 * Un mensaje sobre una entrega, del cuerpo JSON: {texto?, audio?: {mime, datos (base64)}}. Al menos
 * uno de los dos. Devuelve el texto de error si no vale.
 */
export function leerMensagemDeCuerpo(c: unknown): { texto: string; audio: { mime: string; datos: Uint8Array } | null } | string {
  const cuerpo = c as { texto?: unknown; audio?: unknown } | null;
  if (!cuerpo) return "Falta a mensagem";
  const texto = typeof cuerpo.texto === "string" ? cuerpo.texto.trim().slice(0, 2000) : "";
  let audio: { mime: string; datos: Uint8Array } | null = null;
  if (cuerpo.audio !== undefined && cuerpo.audio !== null) {
    const a = leerAudioDeCuerpo(cuerpo.audio);
    if (typeof a === "string") return a;
    audio = a;
  }
  if (!texto && !audio) return "Escreve uma mensagem ou grava um áudio";
  return { texto, audio };
}

/** Lo más alto que se acepta como precio de una unidad escrito a mano. */
export const PRECO_MAXIMO = 10_000_000;

/**
 * {itens: [{produto, quantidade, preco?}]} de uma edição de produtos (painel e entregador):
 * produtos do catálogo, pelo menos 1 linha, quantidades 1 a 50. Produto que já estava na
 * entrega mantém o preço combinado (desconto da loja); adicional novo entra ao preço do
 * catálogo. Só o painel (`comPreco`) pode escrever outro preço por unidade. Linhas repetidas
 * do mesmo produto juntam-se numa só. Devolve os itens ou o texto do erro.
 */
export function itensDeCorpo(
  c: { itens?: unknown },
  cat: CatalogoEntregas,
  actual: Entrega,
  comPreco = false,
): ItemEntrega[] | string {
  if (!Array.isArray(c.itens) || c.itens.length < 1) return "A entrega tem de ficar com pelo menos 1 produto";
  if (c.itens.length > 20) return "Produtos a mais numa só entrega (máximo 20)";
  const atuais = new Map(itensDaEntrega(actual).map((i) => [normalizarTexto(i.producto), i]));
  const juntos = new Map<string, ItemEntrega>();
  for (const linha of c.itens as { produto?: unknown; quantidade?: unknown; preco?: unknown }[]) {
    const nome = typeof linha?.produto === "string" ? linha.produto.trim() : "";
    const p = nome ? buscarProducto(nome, cat) : null;
    // Produto já na entrega mas fora do catálogo atual continua válido (não se perde a linha).
    const jaEstava = nome ? atuais.get(normalizarTexto(nome)) : undefined;
    if (!p && !jaEstava) return "Escolhe produtos da lista";
    const quantidade = typeof linha.quantidade === "number" && Number.isInteger(linha.quantidade) ? linha.quantidade : NaN;
    if (!(quantidade >= 1 && quantidade <= 50)) return "A quantidade de cada produto vai de 1 a 50";
    let preco = jaEstava?.precio ?? p!.precio;
    if (comPreco && linha.preco !== undefined && linha.preco !== null) {
      if (typeof linha.preco !== "number" || !Number.isInteger(linha.preco) || linha.preco < 0 || linha.preco > PRECO_MAXIMO) return "O preço tem de ser um número inteiro de Kz";
      preco = linha.preco;
    }
    const produto = jaEstava?.producto ?? p!.nombre;
    const chave = normalizarTexto(produto);
    const existente = juntos.get(chave);
    if (existente) existente.cantidad += quantidade;
    else juntos.set(chave, { producto: produto, cantidad: quantidade, precio: preco });
  }
  const itens = [...juntos.values()];
  if (itens.some((i) => i.cantidad > 50)) return "A quantidade de cada produto vai de 1 a 50";
  return itens;
}

/** El cuerpo de una acción sobre un mensaje de la conversación de una entrega, o el error. */
export function acaoDeCorpo(c: unknown): { acao: "editar"; texto: string } | { acao: "apagar" } | { acao: "reagir"; emoji: string } | string {
  const x = c as { acao?: unknown; texto?: unknown; emoji?: unknown } | null;
  if (x?.acao === "apagar") return { acao: "apagar" };
  if (x?.acao === "editar" && typeof x.texto === "string") return { acao: "editar", texto: x.texto };
  if (x?.acao === "reagir" && typeof x.emoji === "string") {
    const emoji = x.emoji.trim();
    if (emoji && (emoji.length > 16 || /[\p{L}\p{N}\s]/u.test(emoji))) return "Escolhe um emoji";
    return { acao: "reagir", emoji };
  }
  return "Ação desconhecida";
}
