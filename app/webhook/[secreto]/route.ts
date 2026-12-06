import { secretoValido } from "@/lib/coexistencia";
import { registrarWebhook } from "@/lib/eventos";
import { logAviso } from "@/lib/log";
import { modoWhatsApp } from "@/lib/modo-prueba";
import { procesarWebhookMeta } from "@/lib/webhook-meta";

export const dynamic = "force-dynamic";

// /webhook/<secreto>: para la coexistencia con un socio de Meta (Dualhook). Meta manda aquí los avisos
// firmados con la clave del socio, así que no se mira la firma: vale el secreto de la dirección y
// solo se procesa lo que es de tu número (WHATSAPP_PHONE_NUMBER_ID).

type Contexto = { params: Promise<{ secreto: string }> };

/** La verificación de Meta al guardar la dirección: el token es el mismo secreto. */
export async function GET(request: Request, ctx: Contexto) {
  const { secreto } = await ctx.params;
  const url = new URL(request.url);
  const correcto =
    (await secretoValido(secreto)) && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === secreto;
  if (!correcto) return new Response("No encontrado", { status: 404 });
  return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
}

export async function POST(request: Request, ctx: Contexto) {
  const { secreto } = await ctx.params;
  if (!(await secretoValido(secreto))) {
    registrarWebhook("rechazado");
    return new Response("No encontrado", { status: 404 });
  }
  if (modoWhatsApp() === "prueba") {
    logAviso("Aviso de Meta por /webhook/<secreto> ignorado: el CRM está en modo prueba (QR)");
    return new Response("OK", { status: 200 });
  }
  const cuerpo = await request.text();
  const numero = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  return procesarWebhookMeta(cuerpo, { prueba: false, ...(numero ? { numeroEsperado: numero } : {}) });
}
