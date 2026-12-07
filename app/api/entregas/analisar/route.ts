import { analisarRecentes } from "@/lib/analise-entregas";
import { hayClaveIA } from "@/lib/proveedor-ia";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** {dias}: mira las conversaciones de esos días y apunta en Entregas lo acordado, cancelado o cambiado. */
export async function POST(request: Request) {
  if (!hayClaveIA()) return Response.json({ ok: false, error: "Falta a chave da IA" }, { status: 409 });
  const cuerpo = (await request.json().catch(() => null)) as { dias?: unknown } | null;
  const dias = typeof cuerpo?.dias === "number" && cuerpo.dias >= 1 && cuerpo.dias <= 30 ? Math.trunc(cuerpo.dias) : 7;
  const r = await analisarRecentes(dias);
  const contar = (f: string) => r.filter((x) => x.feito === f).length;
  return Response.json(
    { ok: true, analisadas: r.filter((x) => x.feito !== "ignorada").length, agendadas: contar("agendada"), remarcadas: contar("remarcada"), canceladas: contar("cancelada") },
    { headers: { "Cache-Control": "no-store" } },
  );
}
