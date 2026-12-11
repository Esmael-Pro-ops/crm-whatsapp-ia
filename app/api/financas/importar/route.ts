import { aplicar, lerCrm, lerDados, previsualizar } from "@/lib/importar-planilha";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };

/**
 * Importar dados de uma planilha. {dados} devolve o que entraria e o que já está no CRM;
 * {dados, aplicar: true, escolhidos: [chaves], usd: {chave: dólares}} grava o que foi marcado.
 */
export async function POST(request: Request) {
  const c = (await request.json().catch(() => null)) as { dados?: unknown; aplicar?: unknown; escolhidos?: unknown; usd?: unknown } | null;
  const d = lerDados(c?.dados);
  if (typeof d === "string") return Response.json({ ok: false, error: d }, { status: 400, ...SEM_CACHE });
  if (c?.aplicar !== true) return Response.json({ ok: true, itens: previsualizar(d, await lerCrm()) }, SEM_CACHE);
  const escolhidos = new Set(Array.isArray(c.escolhidos) ? c.escolhidos.filter((x): x is string => typeof x === "string").slice(0, 5000) : []);
  const usd: Record<string, number> = {};
  if (c.usd && typeof c.usd === "object") for (const [k, v] of Object.entries(c.usd as Record<string, unknown>)) if (typeof v === "number") usd[k] = v;
  const r = await aplicar(d, escolhidos, usd);
  log(`Importados ${r.feitos} registos de uma planilha`);
  return Response.json({ ok: true, ...r }, SEM_CACHE);
}
