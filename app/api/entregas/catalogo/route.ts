import { fotosDosProdutos, guardarCatalogoEntregas, leerCatalogoEntregas, leerCatalogoEntregasActivo } from "@/lib/bd";
import { type CatalogoEntregas, revisarCatalogo } from "@/lib/entregas";

/** Productos y zonas con tasa. `activo` dice si el asistente ya marca entregas en vez de ofrecer huecos. */
export async function GET() {
  const [catalogo, activo, fotos] = await Promise.all([leerCatalogoEntregas(), leerCatalogoEntregasActivo(), fotosDosProdutos()]);
  // `fotos`: os produtos com foto (pelo nome normalizado) e quando mudou.
  return Response.json({ ok: true, catalogo, activo: activo !== null, fotos });
}

/** Guarda el catálogo y, con él, activa las entregas a domicilio. */
export async function PUT(request: Request) {
  const cuerpo = (await request.json().catch(() => null)) as { catalogo?: unknown } | null;
  const error = revisarCatalogo(cuerpo?.catalogo);
  if (error) return Response.json({ ok: false, error }, { status: 400 });
  await guardarCatalogoEntregas(cuerpo?.catalogo as CatalogoEntregas);
  return Response.json({ ok: true });
}
