import { fechaEn } from "@/lib/agenda";
import { leerCatalogoEntregas, leerEntregasDomicilio } from "@/lib/bd";
import { configuracionActiva } from "@/lib/configuracion-servidor";
import { entregadorDePeticion, SIN_ENTREGADOR } from "@/lib/entregador-servidor";
import { crearEntregaManual } from "@/lib/entregas-manual";
import { avisarPush } from "@/lib/push";

export const dynamic = "force-dynamic";

/** Las entregas de un día para el entregador (por defecto, hoy en la zona del negocio). */
export async function GET(request: Request) {
  const entregador = await entregadorDePeticion(request);
  if (!entregador) return SIN_ENTREGADOR();
  const { config } = await configuracionActiva();
  const hoy = fechaEn(new Date(), config.calendario.zona).fecha;
  const pedido = new URL(request.url).searchParams.get("dia");
  const dia = pedido && /^\d{4}-\d{2}-\d{2}$/.test(pedido) ? pedido : hoy;
  const [entregas, catalogo] = await Promise.all([leerEntregasDomicilio({ dia }), leerCatalogoEntregas()]);
  // Para a aba Produtos do entregador (só leitura) e para trocar o produto numa entrega.
  const produtos = catalogo.productos.map((p) => ({
    nome: p.nombre,
    preco: p.precio,
    ...(p.descricao ? { descricao: p.descricao } : {}),
    ...(p.beneficios ? { beneficios: p.beneficios } : {}),
    ...(p.modoUso ? { modoUso: p.modoUso } : {}),
  }));
  const zonas = catalogo.zonas.map((z) => ({ nome: z.nombre, taxa: z.taxa, alias: z.alias }));
  return Response.json(
    { ok: true, dia, hoy, entregador: entregador.nombre, moneda: config.regional.moneda, entregas, produtos, zonas },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * «+ Nova entrega» na app do entregador: marca uma entrega como no painel, mas fica
 * atribuída a ele (o nome vem da sessão, nunca do corpo do pedido). Aparece logo no
 * painel da equipa e ele fecha-a como as outras (entregue/cancelada).
 */
export async function POST(request: Request) {
  const entregador = await entregadorDePeticion(request);
  if (!entregador) return SIN_ENTREGADOR();
  const cuerpo = await request.json().catch(() => null);
  if (!cuerpo || typeof cuerpo !== "object") return Response.json({ ok: false, error: "Faltam os dados" }, { status: 400 });
  const r = await crearEntregaManual(cuerpo, new Date(), entregador.nombre);
  if (!r.ok) return Response.json({ ok: false, error: r.error, campo: r.campo }, { status: r.status });
  void avisarPush(
    { a: "equipo" },
    {
      titulo: `Nova entrega marcada: ${r.entrega.nombre}`,
      cuerpo: `${entregador.nombre}: ${r.entrega.cantidad}× ${r.entrega.producto} · ${r.entrega.dia}${r.entrega.hora ? ` ${r.entrega.hora}` : ""} · total ${r.entrega.total} Kz`,
      url: "/panel#entregas",
      tag: `nova-entrega-${r.entrega.id}`,
    },
  );
  return Response.json({ ok: true, entrega: r.entrega }, { headers: { "Cache-Control": "no-store" } });
}
