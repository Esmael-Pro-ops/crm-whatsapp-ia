import { fechaEn } from "@/lib/agenda";
import { pagarDespesaFixa } from "@/lib/bd";
import { configuracionActiva } from "@/lib/configuracion-servidor";

export const dynamic = "force-dynamic";

const erro = (texto: string, estado = 400) => Response.json({ ok: false, error: texto }, { status: estado });

/**
 * {id, ciclo, mes, valorKz, usdCentimos?, cambio?, chaveIdempotencia}: «Paguei» de uma despesa
 * fixa a pagar. Só agora nasce a despesa paga do mês confirmado e sai da caixa; o ciclo seguinte
 * volta 25 dias depois. Em USD, o valor em Kz tem de bater com dólares × câmbio introduzido.
 * Idempotente com a mesma chave e por ciclo.
 */
export async function POST(request: Request) {
  const c = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!c) return erro("Faltam os dados");
  const id = typeof c.id === "string" ? c.id : "";
  const ciclo = typeof c.ciclo === "string" ? c.ciclo : "";
  const mes = typeof c.mes === "string" ? c.mes : "";
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(ciclo)) return erro("Essa despesa fixa já não está a pagar. Atualiza o ecrã.");
  if (!/^\d{4}-\d{2}$/.test(mes)) return erro("Confirma o mês da despesa");
  const usdCentimos = typeof c.usdCentimos === "number" ? Math.round(c.usdCentimos) : 0;
  const cambio = typeof c.cambio === "number" ? c.cambio : 0;
  let valorKz = typeof c.valorKz === "number" ? Math.round(c.valorKz) : 0;
  if (usdCentimos > 0 || cambio > 0) {
    if (!(usdCentimos > 0 && usdCentimos <= 100_000_000)) return erro("Escreve quantos dólares pagaste");
    if (!(cambio > 0 && cambio < 100_000)) return erro("Escreve o câmbio a que pagaste (Kz por 1 USD)");
    const calculado = Math.round((usdCentimos / 100) * cambio);
    if (valorKz > 0 && Math.abs(valorKz - calculado) > 1) return erro("O valor em Kz não bate com dólares × câmbio");
    valorKz = calculado;
  }
  if (!(valorKz > 0 && valorKz <= 1_000_000_000)) return erro("Põe quanto pagaste de verdade (maior que zero)");
  const { config: cfg } = await configuracionActiva();
  const hoy = fechaEn(new Date(), cfg.calendario.zona).fecha;
  if (mes > hoy.slice(0, 7)) return erro("O mês da despesa não pode ser no futuro");
  const r = await pagarDespesaFixa(
    {
      id,
      ciclo,
      mes,
      valorKz,
      ...(usdCentimos > 0 ? { usdCentimos, cambio } : {}),
      chaveIdempotencia: typeof c.chaveIdempotencia === "string" ? c.chaveIdempotencia : undefined,
    },
    hoy,
  );
  if (r.estado === "nao_pendente") return erro("Essa despesa fixa já não está a pagar. Atualiza o ecrã.", 409);
  if (r.estado === "conflito") return erro("Esse pagamento já foi registado com outro valor. Atualiza o ecrã.", 409);
  return Response.json({ ok: true, ...r });
}
