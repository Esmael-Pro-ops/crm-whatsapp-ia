import { fechaEn, sumarDias } from "@/lib/agenda";
import { anunciosLigados, contasDeAnuncios, lerCampanhasEAnuncios, lerResumo, sincronizarSeFaltar } from "@/lib/anuncios";
import { leadsDeAnuncios, leerConfigFinancas, leerEntregasDomicilio, leerGastoAnuncios } from "@/lib/bd";
import { configuracionActiva } from "@/lib/configuracion-servidor";
import { anunciosNoPeriodo, custoDosAnuncios } from "@/lib/financas";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };

/** ?periodo=hoje|7d|30d|mes: el gasto, las campañas y los anuncios, con lo que cada anuncio ha traído al CRM. */
export async function GET(request: Request) {
  const { config: cfg } = await configuracionActiva();
  const zona = cfg.calendario.zona;
  const hoy = fechaEn(new Date(), zona).fecha;
  const config = await leerConfigFinancas();
  if (!anunciosLigados()) return Response.json({ ok: true, ligado: false }, SEM_CACHE);
  if (!config.contaAnuncios) {
    const r = await contasDeAnuncios();
    return Response.json({ ok: true, ligado: true, conta: null, contas: "contas" in r ? r.contas : [], erro: "error" in r ? r.error : null }, SEM_CACHE);
  }
  const p = new URL(request.url).searchParams.get("periodo");
  const periodo = p === "hoje" || p === "7d" || p === "30d" ? p : "mes";
  const desde = periodo === "hoje" ? hoy : periodo === "7d" ? sumarDias(hoy, -6) : periodo === "30d" ? sumarDias(hoy, -29) : `${hoy.slice(0, 7)}-01`;

  await sincronizarSeFaltar(hoy);
  let listas: Awaited<ReturnType<typeof lerCampanhasEAnuncios>> = { campanhas: [], anuncios: [] };
  let resumo: Awaited<ReturnType<typeof lerResumo>> | null = null;
  let erro: string | null = null;
  try {
    [listas, resumo] = await Promise.all([lerCampanhasEAnuncios(desde, hoy), lerResumo(desde, hoy)]);
  } catch (e) {
    erro = e instanceof Error ? e.message : String(e);
  }
  const contas = await contasDeAnuncios();
  const moeda = "contas" in contas ? (contas.contas.find((c) => c.id === config.contaAnuncios)?.moeda ?? "USD") : "USD";
  const todoGasto = await leerGastoAnuncios();
  const gasto = todoGasto.filter((g) => g.dia >= desde && g.dia <= hoy);
  // O custo real: cada dólar ao câmbio do pagamento que o pagou (o que falta pagar, estimado).
  const custo = custoDosAnuncios(todoGasto, config, hoy);

  // Lo que cada anuncio ha traído al CRM en esos días: clientes nuevos y entregas entregadas.
  const inicio = Date.parse(`${desde}T00:00:00Z`) - 86_400_000;
  const leads = (await leadsDeAnuncios()).filter((l) => l.criadoEm >= inicio);
  const entregues = (await leerEntregasDomicilio({ desde })).filter((e) => e.estado === "entregue");
  const porAnuncio = new Map<string, { clientes: number; vendas: number; faturamento: number }>();
  // E por dia: os clientes que chegaram e as vendas entregues, para o gráfico.
  const crmPorDia = new Map<string, { clientes: number; vendas: number; faturamento: number }>();
  const doDia = (dia: string) => crmPorDia.get(dia) ?? crmPorDia.set(dia, { clientes: 0, vendas: 0, faturamento: 0 }).get(dia)!;
  for (const l of leads) {
    const x = porAnuncio.get(l.anuncioId) ?? { clientes: 0, vendas: 0, faturamento: 0 };
    x.clientes += 1;
    const diaLead = fechaEn(new Date(l.criadoEm), zona).fecha;
    if (diaLead >= desde) doDia(diaLead).clientes += 1;
    for (const e of entregues.filter((e) => e.leadId === l.leadId)) {
      x.vendas += 1;
      x.faturamento += e.total - (e.taxaExtra ?? 0);
      const y = doDia(e.dia);
      y.vendas += 1;
      y.faturamento += e.total - (e.taxaExtra ?? 0);
    }
    porAnuncio.set(l.anuncioId, x);
  }

  return Response.json(
    {
      ok: true,
      ligado: true,
      conta: config.contaAnuncios,
      moeda,
      periodo,
      desde,
      ate: hoy,
      cambioHoje: custo.cambioAtual,
      gastoMoeda: gasto.reduce((s, g) => s + g.centimos, 0) / 100,
      gastoKz: anunciosNoPeriodo(custo, desde, hoy).kz,
      crm: [...porAnuncio.values()].reduce((s, x) => ({ clientes: s.clientes + x.clientes, vendas: s.vendas + x.vendas, faturamento: s.faturamento + x.faturamento }), { clientes: 0, vendas: 0, faturamento: 0 }),
      totais: resumo?.totais ?? null,
      // Todos os dias do período, com o que a Meta diz e o que entrou no CRM.
      diario: diasEntre(desde, hoy).map((dia) => ({
        ...(resumo?.diario.find((x) => x.dia === dia) ?? { gasto: 0, impressoes: 0, cliques: 0, conversas: 0 }),
        dia,
        ...(crmPorDia.get(dia) ?? { clientes: 0, vendas: 0, faturamento: 0 }),
      })),
      campanhas: listas.campanhas,
      anuncios: listas.anuncios.map((a) => ({ ...a, crm: porAnuncio.get(a.id) ?? { clientes: 0, vendas: 0, faturamento: 0 } })),
      erro,
    },
    SEM_CACHE,
  );
}

function diasEntre(desde: string, ate: string): string[] {
  const dias: string[] = [];
  for (let d = desde; d <= ate && dias.length < 400; d = sumarDias(d, 1)) dias.push(d);
  return dias;
}
