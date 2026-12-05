import { guardarIgnorarContactos, leerCoexistencia } from "@/lib/bd";
import { modoWhatsApp } from "@/lib/modo-prueba";
import { ErrorWhatsApp, pedirSincronizacion } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

/** Cómo está la coexistencia: contactos del móvil guardados, si se ignoran y el número del negocio. */
export async function GET() {
  return Response.json({ ok: true, ...(await leerCoexistencia()) });
}

/** Ignorar (o no) a los contactos guardados en el móvil que no son clientes del CRM. */
export async function PUT(request: Request) {
  const c = (await request.json().catch(() => null)) as { ignorarContactos?: unknown } | null;
  if (typeof c?.ignorarContactos !== "boolean") return Response.json({ ok: false, error: "Falta ignorarContactos" }, { status: 400 });
  await guardarIgnorarContactos(c.ignorarContactos);
  return Response.json({ ok: true, ...(await leerCoexistencia()) });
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
