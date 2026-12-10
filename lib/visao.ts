import { generateText } from "ai";
import { log, logError } from "./log";
import { guardarMidiaDescarregada } from "./midias";
import { hayClaveIA, modeloDeIA } from "./proveedor-ia";
import type { TipoMidia } from "./tipos";
import { descargarMedia } from "./whatsapp";

// Las fotos que manda el cliente: un modelo con visión las describe en texto, como se transcribe una
// nota de voz, y el asistente contesta a esa descripción. Así entiende un comprobante de pago, la foto
// de un producto o una captura del anuncio sin pedir al cliente que lo escriba.

const MODELO_VISAO = "claude-haiku-5-5";
const MAXIMO_DESCRICAO = 900;
/** Las fotos de WhatsApp pesan poco; una más grande no se manda al modelo. */
const MAXIMO_BYTES = 8 * 1024 * 1024;
const FORMATOS = /^image\/(jpeg|png|webp|gif)$/;

export const INSTRUCOES_VISAO = [
  "És os olhos de uma loja que vende pelo WhatsApp. Um cliente mandou esta imagem.",
  "Descreve em português, em 2 a 5 frases curtas e objetivas, o que se vê e o que interessa para o atendimento.",
  "Se houver texto na imagem, transcreve o importante (preços, nomes de produtos, quantidades, datas, moradas).",
  "Se for um comprovativo de pagamento ou transferência, diz o valor, a data, o banco e o nome que aparecem.",
  "Se for um produto, diz qual parece ser, a marca, a cor e o tamanho se se virem. Se for uma captura de um anúncio, diz o que anuncia.",
  "Se for a pele, o rosto ou o corpo de uma pessoa, descreve só o necessário (por exemplo «manchas escuras no rosto»), sem julgar nem diagnosticar.",
  "Não inventes: se algo não se lê bem, diz que não se lê. Não respondas ao cliente: só descreves.",
].join("\n");

export type Descrever = (imagem: Uint8Array, mime: string, legenda: string) => Promise<string>;

const descreverComIA: Descrever = async (imagem, mime, legenda) => {
  const r = await generateText({
    model: modeloDeIA(MODELO_VISAO),
    system: INSTRUCOES_VISAO,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: legenda ? `Legenda do cliente: «${legenda}»` : "O cliente não escreveu legenda." },
          { type: "image", image: imagem, mediaType: mime },
        ],
      },
    ],
    maxRetries: 1,
    abortSignal: AbortSignal.timeout(30_000),
  });
  return r.text;
};

/** Se o modelo pode ver esta imagem: uma foto ou um sticker num formato normal. */
export function podeVer(tipo: TipoMidia | undefined): boolean {
  return (tipo === "imagem" || tipo === "sticker") && hayClaveIA();
}

const g = globalThis as unknown as { __crmVisao?: Map<string, Promise<string>> };
const enCurso = (g.__crmVisao ??= new Map());

/**
 * Descarga la foto, la guarda para el panel y la describe. Empieza al entrar el webhook y se guarda
 * por id de mensaje, como la transcripción: el lote la recoge ya hecha. Devuelve "" si no se ha podido.
 */
export function descreverImagem(wamid: string, midia: { tipo: TipoMidia; id: string }, legenda: string, o: { descrever?: Descrever } = {}): Promise<string> {
  const previa = enCurso.get(wamid);
  if (previa) return previa;
  const promesa = (async () => {
    try {
      const inicio = Date.now();
      const { datos, mime } = await descargarMedia(midia.id);
      const tipoMime = mime.split(";")[0].trim().toLowerCase();
      await guardarMidiaDescarregada(wamid, midia.tipo, tipoMime, datos).catch((e) => logError("ao guardar uma foto do cliente", e));
      if (!FORMATOS.test(tipoMime) || datos.byteLength > MAXIMO_BYTES) return "";
      const bruto = await (o.descrever ?? descreverComIA)(new Uint8Array(datos), tipoMime, legenda);
      const texto = bruto.replace(/\s+/g, " ").trim().slice(0, MAXIMO_DESCRICAO);
      if (texto) log(`Foto descrita pela IA em ${((Date.now() - inicio) / 1000).toFixed(1)} s`);
      return texto;
    } catch (e) {
      logError("ao descrever uma foto do cliente", e);
      return "";
    } finally {
      setTimeout(() => enCurso.delete(wamid), 10 * 60_000).unref?.();
    }
  })();
  enCurso.set(wamid, promesa);
  return promesa;
}
