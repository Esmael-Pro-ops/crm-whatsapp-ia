import { fechaEn } from "@/lib/agenda";
import { leerEntregasDomicilio } from "@/lib/bd";
import { configuracionActiva } from "@/lib/configuracion-servidor";
import { entregadorDePeticion, SIN_ENTREGADOR } from "@/lib/entregador-servidor";

export const dynamic = "force-dynamic";

/** Las entregas de un día para el entregador (por defecto, hoy en la zona del negocio). */
export async function GET(request: Request) {
  const entregador = await entregadorDePeticion(request);
  if (!entregador) return SIN_ENTREGADOR();
  const { config } = await configuracionActiva();
  const hoy = fechaEn(new Date(), config.calendario.zona).fecha;
  const pedido = new URL(request.url).searchParams.get("dia");
  const dia = pedido && /^\d{4}-\d{2}-\d{2}$/.test(pedido) ? pedido : hoy;
  const entregas = await leerEntregasDomicilio({ dia });
  return Response.json(
    { ok: true, dia, hoy, entregador: entregador.nombre, moneda: config.regional.moneda, entregas },
    { headers: { "Cache-Control": "no-store" } },
  );
}
