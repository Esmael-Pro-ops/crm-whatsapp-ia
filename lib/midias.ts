import { guardarMidia } from "./bd";
import { logError } from "./log";
import type { TipoMidia } from "./tipos";
import { descargarMedia } from "./whatsapp";

// Las fotos, áudios, vídeos y documentos que manda el cliente. Meta solo da el archivo durante un
// tiempo y con el token: se descarga al llegar y se guarda en la base de datos, con el id del mensaje.

/** Lo más grande que se guarda: un vídeo largo no cabe en una fila. */
export const TAMANO_MAXIMO_MIDIA = 25 * 1024 * 1024;
export const GUARDAR_MIDIAS_DIAS = 180;

const TIPOS: Record<string, TipoMidia> = { image: "imagem", audio: "audio", video: "video", document: "documento", sticker: "sticker" };

/** El tipo del CRM para un `type` de Meta, o null si no es un archivo. */
export function tipoDeMidia(tipoMeta: string): TipoMidia | null {
  return TIPOS[tipoMeta] ?? null;
}

const g = globalThis as unknown as { __crmMidias?: Map<string, Promise<void>> };
const enCurso = (g.__crmMidias ??= new Map());

/** Guarda el archivo que ya se ha descargado (la nota de voz que se transcribe). */
export async function guardarMidiaDescarregada(mensajeId: string, tipo: TipoMidia, mime: string, datos: ArrayBuffer, nome?: string): Promise<void> {
  if (datos.byteLength === 0 || datos.byteLength > TAMANO_MAXIMO_MIDIA) return;
  await guardarMidia(mensajeId, { tipo, mime: mime.split(";")[0].trim() || "application/octet-stream", nome: nome ?? null, datos: new Uint8Array(datos) });
}

/** Descarga el archivo de Meta y lo guarda. No falla: si no se puede, el mensaje se queda con su texto. */
export function baixarMidia(mensajeId: string, midia: { tipo: TipoMidia; id: string; nome?: string }): Promise<void> {
  const previa = enCurso.get(mensajeId);
  if (previa) return previa;
  const promesa = (async () => {
    try {
      const { datos, mime } = await descargarMedia(midia.id);
      await guardarMidiaDescarregada(mensajeId, midia.tipo, mime, datos, midia.nome);
    } catch (e) {
      logError(`ao guardar ${midia.tipo === "imagem" ? "uma foto" : "um ficheiro"} do cliente`, e);
    } finally {
      setTimeout(() => enCurso.delete(mensajeId), 60_000).unref?.();
    }
  })();
  enCurso.set(mensajeId, promesa);
  return promesa;
}

// Solo se enseñan dentro del panel las fotos, áudios y vídeos normales. Lo demás (un SVG, un HTML, un
// PDF) se descarga: un archivo del cliente nunca corre como página del CRM.
const EN_LINEA = /^(image\/(jpeg|png|webp|gif)|audio\/[a-z0-9.+-]+|video\/(mp4|3gpp|webm|quicktime))$/;

export function cabecerasMidia(mime: string, nome: string | null): Record<string, string> {
  const limpio = mime.toLowerCase().split(";")[0].trim();
  const enLinea = EN_LINEA.test(limpio);
  const nomeSeguro = (nome ?? "ficheiro").replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "ficheiro";
  return {
    "Content-Type": enLinea ? limpio : "application/octet-stream",
    "Content-Disposition": `${enLinea ? "inline" : "attachment"}; filename="${nomeSeguro}"`,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": "private, max-age=86400",
  };
}

/** Un emoji (o una secuencia corta de emojis unidos), nada de texto. */
export function emojiValido(e: string): boolean {
  return e.length > 0 && e.length <= 16 && /^\p{Extended_Pictographic}/u.test(e) && !/[\p{L}\p{N}\s]/u.test(e);
}
