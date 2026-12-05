import { randomBytes } from "node:crypto";
import { borrarEntregador, guardarEntregador, leerEntregadores } from "@/lib/bd";
import { errorDeCodigoEntregador, normalizarCodigoEntregador } from "@/lib/sesion-entregador";
import { comprobarClave, hashClave } from "@/lib/sesion";

// Los entregadores, desde el panel: el dueño les da un código para entrar en /entregador.

export const dynamic = "force-dynamic";

export async function GET() {
  const lista = await leerEntregadores();
  return Response.json({ ok: true, entregadores: lista.map(({ id, nombre, creadoEn }) => ({ id, nombre, creadoEn })) });
}

export async function POST(request: Request) {
  const c = (await request.json().catch(() => null)) as { nombre?: unknown; codigo?: unknown } | null;
  const nombre = typeof c?.nombre === "string" ? c.nombre.trim().slice(0, 60) : "";
  if (!nombre) return Response.json({ ok: false, error: "Escreve o nome do entregador", campo: "nombre" }, { status: 400 });
  const erro = errorDeCodigoEntregador(c?.codigo);
  if (erro) return Response.json({ ok: false, error: erro, campo: "codigo" }, { status: 400 });
  const codigo = normalizarCodigoEntregador(c?.codigo as string);
  const existentes = await leerEntregadores();
  for (const e of existentes) {
    if (await comprobarClave(codigo, e.hash)) return Response.json({ ok: false, error: "Esse código já é de outro entregador", campo: "codigo" }, { status: 409 });
  }
  const id = randomBytes(8).toString("hex");
  await guardarEntregador({ id, nombre, hash: await hashClave(codigo), creadoEn: Date.now() });
  return Response.json({ ok: true, id });
}

export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!(await borrarEntregador(id))) return Response.json({ ok: false, error: "Não existe" }, { status: 404 });
  return Response.json({ ok: true });
}
