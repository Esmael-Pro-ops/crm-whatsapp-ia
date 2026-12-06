import { createHmac, timingSafeEqual } from "node:crypto";
import { registrarWebhook } from "@/lib/eventos";
import { logAviso } from "@/lib/log";
import { leerModoPrueba, modoWhatsApp } from "@/lib/modo-prueba";
import { procesarWebhookMeta } from "@/lib/webhook-meta";

// La única ruta accesible desde fuera (con /webhook/<secreto>). Comprueba la firma y pasa el cuerpo a lib/webhook-meta.ts.

/** En el modo prueba solo firma el puente local, con su propio secreto; en la vía oficial, Meta. */
function firmaValida(cuerpo: string, firma: string | null, prueba: boolean): boolean {
  const secreto = prueba ? leerModoPrueba()?.secreto : process.env.META_APP_SECRET;
  if (!secreto || !firma) return false;
  const esperada = Buffer.from(`sha256=${createHmac("sha256", secreto).update(cuerpo).digest("hex")}`);
  const recibida = Buffer.from(firma);
  return esperada.length === recibida.length && timingSafeEqual(esperada, recibida);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const correcto =
    url.searchParams.get("hub.mode") === "subscribe" &&
    !!process.env.WEBHOOK_VERIFY_TOKEN &&
    url.searchParams.get("hub.verify_token") === process.env.WEBHOOK_VERIFY_TOKEN;
  if (!correcto) return new Response("Token incorrecto", { status: 403 });
  return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
}

export async function POST(request: Request) {
  const cuerpo = await request.text();
  const prueba = modoWhatsApp() === "prueba";
  if (!firmaValida(cuerpo, request.headers.get("x-hub-signature-256"), prueba)) {
    registrarWebhook("rechazado");
    logAviso("Webhook rechazado: la firma no coincide (revisa la clave secreta de la app en Ajustes → Conexiones)");
    return new Response("Firma no válida", { status: 401 });
  }
  return procesarWebhookMeta(cuerpo, { prueba });
}
