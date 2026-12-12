import { dinheiroDaEmpresa, registarDeposito } from "@/lib/bd";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };

/**
 * «Depositei»: o dinheiro em mão da empresa foi para a conta bancária. O valor calcula-se no
 * servidor a partir do estado atual; com em mão já a zero não regista nada.
 */
export async function POST() {
  const depositado = await registarDeposito();
  return Response.json({ ok: true, depositado, empresa: await dinheiroDaEmpresa() }, SEM_CACHE);
}
