import { dinheiroDaEmpresa, registarDeposito } from "@/lib/bd";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };

/**
 * «Depositei» {valorEsperado}: deposita exatamente o valor confirmado no ecrã. Se o dinheiro
 * em mão baixou entretanto, recusa em vez de depositar outro valor.
 */
export async function POST(request: Request) {
  const corpo = (await request.json().catch(() => null)) as { valorEsperado?: unknown } | null;
  const esperado = Number(corpo?.valorEsperado);
  if (!Number.isFinite(esperado) || esperado <= 0) {
    return Response.json({ ok: false, error: "Confirma o valor do depósito no ecrã" }, { status: 400, ...SEM_CACHE });
  }
  const depositado = await registarDeposito(Date.now(), esperado);
  if (depositado === null) {
    return Response.json(
      { ok: false, error: "O valor em mão mudou entretanto. Atualiza o ecrã e confirma outra vez." },
      { status: 409, ...SEM_CACHE },
    );
  }
  return Response.json({ ok: true, depositado, empresa: await dinheiroDaEmpresa() }, SEM_CACHE);
}
