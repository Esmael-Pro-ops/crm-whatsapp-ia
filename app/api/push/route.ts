import { borrarSuscripcionPush, guardarSuscripcionPush } from "@/lib/bd";
import { clavePublicaPush, enviarPush, suscripcionDeCuerpo } from "@/lib/push";

export const dynamic = "force-dynamic";

/** La clave pública para que el navegador del equipo se suscriba. */
export async function GET() {
  return Response.json({ ok: true, clave: await clavePublicaPush() });
}

/** Este aparato quiere avisos del equipo. Le llega uno de prueba al momento. */
export async function POST(request: Request) {
  const datos = suscripcionDeCuerpo(await request.json().catch(() => null));
  if (!datos) return Response.json({ ok: false, error: "Este navegador mandou uma inscrição inválida" }, { status: 400 });
  await guardarSuscripcionPush({ endpoint: datos.endpoint, destino: "equipo", entregadorId: null, datos });
  const enviados = await enviarPush({ a: "equipo" }, { titulo: "Avisos ativos ✅", cuerpo: "Vais receber aqui os clientes novos, as entregas e o que precisa de ti.", url: "/panel" }, datos.endpoint);
  return Response.json({ ok: true, prueba: enviados > 0 });
}

export async function DELETE(request: Request) {
  const c = (await request.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (typeof c?.endpoint === "string") await borrarSuscripcionPush(c.endpoint);
  return Response.json({ ok: true });
}
