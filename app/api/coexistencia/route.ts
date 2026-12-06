import { guardarIgnorarContactos, leerCoexistencia } from "@/lib/bd";
import { renovarSecreto, secretoDelWebhook } from "@/lib/coexistencia";
import { modoWhatsApp } from "@/lib/modo-prueba";
import { ErrorWhatsApp, pedirSincronizacion } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

/** La dirección del webhook para el socio (Dualhook): https://tu-dominio/webhook/<secreto>. */
function direccion(request: Request, secreto: string): string {
  const dominio = process.env.CRM_DOMINIO?.trim();
  const base = dominio ? `https://${dominio}` : new URL(request.url).origin;
  return `${base}/webhook/${secreto}`;
}

/** Cómo está la coexistencia: contactos del móvil, si se ignoran, el número y la dirección para el socio. */
export async function GET(request: Request) {
  const secreto = await secretoDelWebhook();
  return Response.json({ ok: true, ...(await leerCoexistencia()), webhook: { url: direccion(request, secreto), token: secreto } });
}

/** Ignorar (o no) a los contactos guardados en el móvil que no son clientes del CRM. */
export async function PUT(request: Request) {
  const c = (await request.json().catch(() => null)) as { ignorarContactos?: unknown; renovarSecreto?: unknown } | null;
  if (c?.renovarSecreto === true) await renovarSecreto();
  else if (typeof c?.ignorarContactos === "boolean") await guardarIgnorarContactos(c.ignorarContactos);
  else return Response.json({ ok: false, error: "Falta ignorarContactos" }, { status: 400 });
  const secreto = await secretoDelWebhook();
  return Response.json({ ok: true, ...(await leerCoexistencia()), webhook: { url: direccion(request, secreto), token: secreto } });
}

/** Pide a Meta los contactos del móvil. Solo funciona en las 24 h siguientes a conectar el número. */
export async function POST() {
  if (modoWhatsApp() === "prueba") return Response.json({ ok: false, error: "Só com o WhatsApp oficial" }, { status: 409 });
  try {
    await pedirSincronizacion("smb_app_state_sync");
    return Response.json({ ok: true });
  } catch (error) {
    const mensaje = error instanceof ErrorWhatsApp ? error.message : "Não foi possível pedir os contactos à Meta";
    return Response.json({ ok: false, error: mensaje }, { status: 502 });
  }
}
