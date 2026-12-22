import { fechaEn } from "@/lib/agenda";
import { apagarPagamentoDespesaFixa, pagarDespesaFixa } from "@/lib/bd";
import { ehDataCompleta } from "@/lib/financas";
import { configuracionActiva } from "@/lib/configuracion-servidor";

export const dynamic = "force-dynamic";

const erro = (texto: string, estado = 400) => Response.json({ ok: false, error: texto }, { status: estado });

/**
 * {id, ciclo, mes, diaPagamento?, valorKz, usdCentimos?, cambio?, chaveIdempotencia}: «Paguei» de
 * uma despesa fixa a pagar, com a data completa do pagamento escolhida pelo dono (sem ela, hoje).
 * Só agora nasce a despesa paga do mês confirmado e sai da caixa; o ciclo seguinte volta 25 dias
 * depois da data do pagamento. Em USD, o valor em Kz tem de bater com dólares × câmbio.
 * Idempotente com a mesma chave e por ciclo.
 */
export async function POST(request: Request) {
  const c = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!c) return erro("Faltam os dados");
  const id = typeof c.id === "string" ? c.id : "";
  const ciclo = typeof c.ciclo === "string" ? c.ciclo : "";
  const mes = typeof c.mes === "string" ? c.mes : "";
  const diaPagamento = typeof c.diaPagamento === "string" && c.diaPagamento ? c.diaPagamento : undefined;
  if (!id || !ehDataCompleta(ciclo)) return erro("Essa despesa fixa já não está a pagar. Atualiza o ecrã.");
  if (!/^\d{4}-\d{2}$/.test(mes)) return erro("Confirma o mês da despesa");
  if (diaPagamento !== undefined && !ehDataCompleta(diaPagamento)) return erro("Escolhe a data completa do pagamento (dia, mês e ano)");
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
  if (mes > (diaPagamento && diaPagamento > hoy ? diaPagamento : hoy).slice(0, 7)) return erro("O mês da despesa não pode ser depois do pagamento");
  const r = await pagarDespesaFixa(
    {
      id,
      ciclo,
      mes,
      ...(diaPagamento ? { diaPagamento } : {}),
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

/**
 * ?id=…&lancamentoId=fixa-…: apaga o último pagamento lançado da despesa fixa. Sai o
 * lançamento (os totais recalculam) e o ciclo volta a ficar a pagar, para lançar outra vez
 * já com a data completa. Cancelar no ecrã não chama isto.
 */
export async function DELETE(request: Request) {
  const q = new URL(request.url).searchParams;
  const id = q.get("id") ?? "";
  const lancamentoId = q.get("lancamentoId") ?? "";
  if (!(await apagarPagamentoDespesaFixa(id, lancamentoId)))
    return erro("Esse pagamento já não se pode apagar assim. Atualiza o ecrã.", 404);
  return Response.json({ ok: true });
}
