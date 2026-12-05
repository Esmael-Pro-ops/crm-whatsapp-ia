import { leerEntregasDomicilio } from "@/lib/bd";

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
