import { dinheiroDaEmpresa, registarDeposito } from "@/lib/bd";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };

/**
 * «Depositei» {valorEsperado, chaveIdempotencia}: deposita exatamente o valor real inserido
 * (total ou parcial; o resto fica «Com a empresa»). Se o dinheiro em mão baixou entretanto,
 * recusa em vez de depositar outro valor. Idempotente com a mesma chave.
 */
export async function POST(request: Request) {
  const corpo = (await request.json().catch(() => null)) as { valorEsperado?: unknown; chaveIdempotencia?: unknown } | null;
  const esperado = Number(corpo?.valorEsperado);
  if (!Number.isFinite(esperado) || esperado <= 0) {
    return Response.json({ ok: false, error: "Põe quanto depositei (maior que zero)" }, { status: 400, ...SEM_CACHE });
  }
  const depositado = await registarDeposito(Date.now(), esperado, typeof corpo?.chaveIdempotencia === "string" ? corpo.chaveIdempotencia : undefined);
  if (depositado === null) {
    return Response.json(
      { ok: false, error: "Esse valor é maior do que o dinheiro em mão agora. Atualiza o ecrã e confirma outra vez." },
      { status: 409, ...SEM_CACHE },
    );
  }
  return Response.json({ ok: true, depositado, empresa: await dinheiroDaEmpresa() }, SEM_CACHE);
}
