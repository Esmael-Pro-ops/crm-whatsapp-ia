import { guardarMidia, guardarMutaciones, leerFotoProduto } from "./bd";
import { type ProductoEntrega, normalizarTexto } from "./entregas";
import { log, logError } from "./log";
import { enviarArquivo } from "./whatsapp";

// As fotos do catálogo: a loja põe uma por produto (com a descrição e o preço) e o assistente, ou tu
// na conversa, manda-a ao cliente que a pede. A legenda leva o nome, a descrição e o preço.

export const MAXIMO_FOTO_PRODUTO = 5 * 1024 * 1024; // o limite da Meta para fotos
export const FORMATOS_FOTO_PRODUTO = /^image\/(jpeg|png)$/;

export function chaveProduto(nome: string): string {
  return normalizarTexto(nome);
}

export function legendaProduto(p: ProductoEntrega, preco: (n: number) => string): string {
  return [`*${p.nombre}*`, p.descricao?.trim(), `Preço: ${preco(p.precio)}`].filter(Boolean).join("\n").slice(0, 1000);
}

/** Manda a foto de um produto ao cliente e guarda-a na conversa. Devolve se foi enviada. */
export async function enviarFotoProduto(
  lead: { id: string; telefono: string; nombre: string },
  p: ProductoEntrega,
  preco: (n: number) => string,
  o: { manual?: boolean } = {},
): Promise<boolean> {
  const foto = await leerFotoProduto(chaveProduto(p.nombre));
  if (!foto) return false;
  const legenda = legendaProduto(p, preco);
  try {
    const wamid = await enviarArquivo(lead.telefono, { tipo: "image", mime: foto.mime, nome: `${chaveProduto(p.nombre).replace(/ /g, "-") || "produto"}.jpg`, datos: foto.datos, legenda });
    const id = wamid || `foto-${lead.id}-${Date.now()}`;
    await guardarMutaciones([
      { t: "mensaje", leadId: lead.id, mensaje: { id, de: "agente", texto: `(foto) ${legenda.replace(/\*/g, "")}`, ts: Date.now(), midia: "imagem", ...(o.manual ? { manual: true } : {}), ...(wamid ? { entrega: "enviado" as const } : {}) } },
    ]);
    await guardarMidia(id, { tipo: "imagem", mime: foto.mime, nome: p.nombre, datos: foto.datos });
    log(`Foto de ${p.nombre} enviada a ${lead.nombre}`);
    return true;
  } catch (e) {
    logError(`ao enviar a foto de ${p.nombre} a ${lead.nombre}`, e);
    return false;
  }
}
