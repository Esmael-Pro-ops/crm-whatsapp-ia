import { leerEntregasDomicilio } from "@/lib/bd";
import { crearEntregaManual } from "@/lib/entregas-manual";

const DIA = /^\d{4}-\d{2}-\d{2}$/;

/** Las entregas a domicilio: `?dia=AAAA-MM-DD`, o `?desde=…&hasta=…`. Sin filtro, todas. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const filtro: { dia?: string; desde?: string; hasta?: string } = {};
  for (const clave of ["dia", "desde", "hasta"] as const) {
    const valor = url.searchParams.get(clave);
    if (valor === null) continue;
    if (!DIA.test(valor)) return Response.json({ ok: false, error: `${clave} tiene que ir en formato AAAA-MM-DD` }, { status: 400 });
    filtro[clave] = valor;
  }
  return Response.json({ ok: true, entregas: await leerEntregasDomicilio(filtro) });
}

/** «+ Nova entrega»: el equipo marca una entrega a mano. */
export async function POST(request: Request) {
  const cuerpo = await request.json().catch(() => null);
  if (!cuerpo || typeof cuerpo !== "object") return Response.json({ ok: false, error: "Faltam os dados" }, { status: 400 });
  const r = await crearEntregaManual(cuerpo);
  if (!r.ok) return Response.json({ ok: false, error: r.error, campo: r.campo }, { status: r.status });
  return Response.json({ ok: true, entrega: r.entrega });
}
