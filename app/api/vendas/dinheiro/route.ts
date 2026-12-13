import { dinheiroDoEntregador, dinheiroDosEntregadores, leerEntregadores, registarAcertoParcial, zerarDinheiroEntregador } from "@/lib/bd";
import { configuracionActiva } from "@/lib/configuracion-servidor";
import { avisarPush } from "@/lib/push";
import { formatoImporte } from "@/lib/regional";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };

/** Lo que trae en mano cada entregador. */
export async function GET() {
  return Response.json({ ok: true, entregadores: await dinheiroDosEntregadores() }, SEM_CACHE);
}

/**
 * {entregador}: o dono recebeu tudo o que ele traía; fica a zero.
 * {entregador, valor}: recebeu só parte; desconta do em mão dele e soma a «Com a empresa».
 */
export async function POST(request: Request) {
  const cuerpo = (await request.json().catch(() => null)) as { entregador?: unknown; valor?: unknown } | null;
  const nome = typeof cuerpo?.entregador === "string" ? cuerpo.entregador.trim() : "";
  if (!nome || nome.length > 80) return Response.json({ ok: false, error: "Falta o entregador" }, { status: 400, ...SEM_CACHE });
  let valor: number;
  if (cuerpo?.valor !== undefined) {
    const parcial = typeof cuerpo.valor === "number" ? cuerpo.valor : NaN;
    if (!Number.isFinite(parcial) || parcial <= 0) return Response.json({ ok: false, error: "Põe um valor maior que zero" }, { status: 400, ...SEM_CACHE });
    const registado = await registarAcertoParcial(nome, parcial);
    if (registado === null) return Response.json({ ok: false, error: "Esse valor é maior do que ele tem em mão" }, { status: 400, ...SEM_CACHE });
    valor = registado;
  } else {
    valor = await zerarDinheiroEntregador(nome);
  }
  // El entregador lo ve en su móvil: ya no trae nada en mano.
  const quem = (await leerEntregadores()).find((e) => e.nombre === nome);
  if (quem && valor > 0) {
    const { config } = await configuracionActiva();
    avisarPush(
      { a: "entregador", id: quem.id },
      { titulo: "Dinheiro recebido", cuerpo: `Entregaste ${formatoImporte(valor, config.regional.moneda)}. Agora tens ${formatoImporte(Math.max(0, (await dinheiroDoEntregador(nome)).emMao), config.regional.moneda)} em mão.`, url: "/entregador", tag: "acerto" },
    );
  }
  return Response.json({ ok: true, recebido: valor, entregadores: await dinheiroDosEntregadores() }, SEM_CACHE);
}
