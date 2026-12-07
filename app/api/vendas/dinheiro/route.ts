import { dinheiroDosEntregadores, leerEntregadores, zerarDinheiroEntregador } from "@/lib/bd";
import { configuracionActiva } from "@/lib/configuracion-servidor";
import { avisarPush } from "@/lib/push";
import { formatoImporte } from "@/lib/regional";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };

/** Lo que trae en mano cada entregador. */
export async function GET() {
  return Response.json({ ok: true, entregadores: await dinheiroDosEntregadores() }, SEM_CACHE);
}

/** {entregador}: el dueño ha recibido todo lo que traía ese entregador; queda a cero en los dos lados. */
export async function POST(request: Request) {
  const cuerpo = (await request.json().catch(() => null)) as { entregador?: unknown } | null;
  const nome = typeof cuerpo?.entregador === "string" ? cuerpo.entregador.trim() : "";
  if (!nome || nome.length > 80) return Response.json({ ok: false, error: "Falta o entregador" }, { status: 400, ...SEM_CACHE });
  const valor = await zerarDinheiroEntregador(nome);
  // El entregador lo ve en su móvil: ya no trae nada en mano.
  const quem = (await leerEntregadores()).find((e) => e.nombre === nome);
  if (quem && valor > 0) {
    const { config } = await configuracionActiva();
    avisarPush(
      { a: "entregador", id: quem.id },
      { titulo: "Dinheiro recebido", cuerpo: `Entregaste ${formatoImporte(valor, config.regional.moneda)}. Agora tens 0 em mão.`, url: "/entregador", tag: "acerto" },
    );
  }
  return Response.json({ ok: true, recebido: valor, entregadores: await dinheiroDosEntregadores() }, SEM_CACHE);
}
