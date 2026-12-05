import { borrarSuscripcionPush, guardarSuscripcionPush } from "@/lib/bd";
import { entregadorDePeticion, SIN_ENTREGADOR } from "@/lib/entregador-servidor";
import { clavePublicaPush, enviarPush, suscripcionDeCuerpo } from "@/lib/push";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await entregadorDePeticion(request))) return SIN_ENTREGADOR();
  return Response.json({ ok: true, clave: await clavePublicaPush() });
}

/** El móvil del entregador quiere avisos: las entregas nuevas y los cambios. */
export async function POST(request: Request) {
  const entregador = await entregadorDePeticion(request);
  if (!entregador) return SIN_ENTREGADOR();
  const datos = suscripcionDeCuerpo(await request.json().catch(() => null));
  if (!datos) return Response.json({ ok: false, error: "Este navegador mandou uma inscrição inválida" }, { status: 400 });
  await guardarSuscripcionPush({ endpoint: datos.endpoint, destino: "entregador", entregadorId: entregador.id, datos });
  const enviados = await enviarPush(
    { a: "entregador", id: entregador.id },
    { titulo: "Avisos ativos ✅", cuerpo: `${entregador.nombre}, vais receber aqui as entregas novas.`, url: "/entregador" },
    datos.endpoint,
  );
  return Response.json({ ok: true, prueba: enviados > 0 });
}

export async function DELETE(request: Request) {
  if (!(await entregadorDePeticion(request))) return SIN_ENTREGADOR();
  const c = (await request.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (typeof c?.endpoint === "string") await borrarSuscripcionPush(c.endpoint);
  return Response.json({ ok: true });
}
