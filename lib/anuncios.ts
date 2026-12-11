import { guardarGastoAnuncios, leerConfigFinancas, leerGastoAnuncios } from "./bd";
import { logError } from "./log";
import { pedirGraph } from "./meta";

// Los anuncios de Meta (Marketing API), solo lectura con el token de anuncios (permiso ads_read): el
// gasto de cada día se copia a la base de datos (entra en las finanzas como gasto de publicidad) y las
// campañas y anuncios se leen al abrir la pestaña.

const CONVERSA = "onsite_conversion.messaging_conversation_started_7d";
const SINCRONIZAR_CADA_MS = 30 * 60_000;

function token(): string | null {
  return process.env.META_ADS_TOKEN?.trim() || null;
}

export function anunciosLigados(): boolean {
  return token() !== null;
}

export interface ContaAnuncios {
  id: string;
  nome: string;
  moeda: string;
  ativa: boolean;
}

// Meta limita las peticiones de cada app: lo que no cambia a cada minuto se guarda un rato en memoria.
const cache = new Map<string, { ate: number; valor: unknown }>();
async function lembrar<T>(chave: string, ms: number, f: () => Promise<T>): Promise<T> {
  const c = cache.get(chave);
  if (c && c.ate > Date.now()) return c.valor as T;
  const valor = await f();
  cache.set(chave, { ate: Date.now() + ms, valor });
  if (cache.size > 50) cache.delete(cache.keys().next().value as string);
  return valor;
}

/** Las cuentas de anuncios que ve un token (10 min en memoria, salvo si da error). */
export async function contasDeAnuncios(t = token() ?? ""): Promise<{ contas: ContaAnuncios[] } | { error: string }> {
  const chave = `contas:${t.slice(-12)}`;
  const r = await lembrar(chave, 10 * 60_000, () => lerContas(t));
  if ("error" in r) cache.delete(chave);
  return r;
}

async function lerContas(t: string): Promise<{ contas: ContaAnuncios[] } | { error: string }> {
  const r = await pedirGraph("/me/adaccounts?fields=account_id,name,currency,account_status&limit=50", { token: t });
  if (r.error) return { error: r.mensaje || r.error.titulo };
  const lista = Array.isArray(r.datos?.data) ? r.datos.data : [];
  return {
    contas: lista.map((c: { id: string; name?: string; currency?: string; account_status?: number }) => ({
      id: String(c.id),
      nome: c.name || String(c.id),
      moeda: c.currency || "USD",
      ativa: c.account_status === 1,
    })),
  };
}

const intervalo = (desde: string, ate: string) => encodeURIComponent(JSON.stringify({ since: desde, until: ate }));

/** Copia de Meta el gasto de cada día del intervalo. Devuelve los días copiados. */
export async function sincronizarGasto(desde: string, ate: string): Promise<number> {
  const t = token();
  const { contaAnuncios } = await leerConfigFinancas();
  if (!t || !contaAnuncios) return 0;
  const contas = await contasDeAnuncios(t);
  const moeda = "contas" in contas ? (contas.contas.find((c) => c.id === contaAnuncios)?.moeda ?? "USD") : "USD";
  const dias: { dia: string; centimos: number; moeda: string }[] = [];
  let url: string | null = `/${contaAnuncios}/insights?level=account&time_increment=1&fields=spend&time_range=${intervalo(desde, ate)}&limit=100`;
  for (let i = 0; url && i < 10; i++) {
    const r = await pedirGraph(url, { token: t });
    if (r.error) throw new Error(r.mensaje || r.error.titulo);
    for (const f of (r.datos?.data ?? []) as { date_start: string; spend?: string }[]) dias.push({ dia: f.date_start, centimos: Math.round(Number(f.spend ?? 0) * 100), moeda });
    url = typeof r.datos?.paging?.next === "string" ? r.datos.paging.next : null;
  }
  await guardarGastoAnuncios(dias);
  return dias.length;
}

const g = globalThis as unknown as { __crmAnuncios?: { ultima: number; aCorrer: Promise<unknown> | null } };

/** Si hace más de media hora de la última copia, copia los últimos 35 días (sin esperar más de lo justo). */
export async function sincronizarSeFaltar(hoy: string): Promise<void> {
  const e = (g.__crmAnuncios ??= { ultima: 0, aCorrer: null });
  if (!anunciosLigados() || Date.now() - e.ultima < SINCRONIZAR_CADA_MS) return;
  if (!e.aCorrer) {
    const desde = new Date(Date.parse(`${hoy}T00:00:00Z`) - 35 * 86_400_000).toISOString().slice(0, 10);
    e.aCorrer = sincronizarGasto(desde, hoy)
      .then(() => (e.ultima = Date.now()))
      .catch((x) => logError("ao copiar o gasto dos anúncios", x))
      .finally(() => (e.aCorrer = null));
  }
  await Promise.race([e.aCorrer, new Promise((ok) => setTimeout(ok, 8000))]);
}

export interface LinhaAnuncio {
  id: string;
  nome: string;
  campanha?: string;
  estado: string;
  ativo: boolean;
  gasto: number;
  impressoes: number;
  cliques: number;
  alcance: number;
  conversas: number;
}

function linha(x: {
  id: string;
  name?: string;
  effective_status?: string;
  campaign?: { name?: string };
  insights?: { data?: { spend?: string; impressions?: string; clicks?: string; reach?: string; actions?: { action_type: string; value: string }[] }[] };
}): LinhaAnuncio {
  const i = x.insights?.data?.[0];
  return {
    id: x.id,
    nome: x.name ?? x.id,
    ...(x.campaign?.name ? { campanha: x.campaign.name } : {}),
    estado: x.effective_status ?? "",
    ativo: x.effective_status === "ACTIVE",
    gasto: Number(i?.spend ?? 0),
    impressoes: Number(i?.impressions ?? 0),
    cliques: Number(i?.clicks ?? 0),
    alcance: Number(i?.reach ?? 0),
    conversas: Number(i?.actions?.find((a) => a.action_type === CONVERSA)?.value ?? 0),
  };
}

/** Las campañas y los anuncios de la cuenta, con lo de esos días (5 min en memoria). */
export async function lerCampanhasEAnuncios(desde: string, ate: string): Promise<{ campanhas: LinhaAnuncio[]; anuncios: LinhaAnuncio[] }> {
  const { contaAnuncios } = await leerConfigFinancas();
  return lembrar(`listas:${contaAnuncios}:${desde}:${ate}`, 5 * 60_000, () => lerListas(desde, ate));
}

async function lerListas(desde: string, ate: string): Promise<{ campanhas: LinhaAnuncio[]; anuncios: LinhaAnuncio[] }> {
  const t = token();
  const { contaAnuncios } = await leerConfigFinancas();
  if (!t || !contaAnuncios) return { campanhas: [], anuncios: [] };
  const campos = `insights.time_range(${JSON.stringify({ since: desde, until: ate })}){spend,impressions,clicks,reach,actions}`;
  const [c, a] = await Promise.all([
    pedirGraph(`/${contaAnuncios}/campaigns?fields=name,effective_status,${encodeURIComponent(campos)}&limit=100`, { token: t }),
    pedirGraph(`/${contaAnuncios}/ads?fields=name,effective_status,campaign{name},${encodeURIComponent(campos)}&limit=200`, { token: t }),
  ]);
  if (c.error) throw new Error(c.mensaje || c.error.titulo);
  if (a.error) throw new Error(a.mensaje || a.error.titulo);
  const ordenar = (l: LinhaAnuncio[]) => l.sort((x, y) => Number(y.ativo) - Number(x.ativo) || y.gasto - x.gasto);
  return { campanhas: ordenar((c.datos?.data ?? []).map(linha)), anuncios: ordenar((a.datos?.data ?? []).map(linha)) };
}

export interface DiaAnuncios {
  dia: string;
  gasto: number;
  impressoes: number;
  cliques: number;
  conversas: number;
}

export interface TotaisAnuncios {
  gasto: number;
  impressoes: number;
  cliques: number;
  alcance: number;
  frequencia: number;
  conversas: number;
}

type FilaInsight = { date_start?: string; spend?: string; impressions?: string; clicks?: string; reach?: string; frequency?: string; actions?: { action_type: string; value: string }[] };
const conversasDe = (f: FilaInsight) => Number(f.actions?.find((a) => a.action_type === CONVERSA)?.value ?? 0);

/** Los números de la cuenta en esos días: el total (con alcance y frecuencia) y día a día (5 min en memoria). */
export async function lerResumo(desde: string, ate: string): Promise<{ totais: TotaisAnuncios; diario: DiaAnuncios[] }> {
  const { contaAnuncios } = await leerConfigFinancas();
  return lembrar(`resumo:${contaAnuncios}:${desde}:${ate}`, 5 * 60_000, async () => {
    const t = token();
    const vazio = { totais: { gasto: 0, impressoes: 0, cliques: 0, alcance: 0, frequencia: 0, conversas: 0 }, diario: [] };
    if (!t || !contaAnuncios) return vazio;
    const campos = "spend,impressions,clicks,reach,frequency,actions";
    const [tot, dia] = await Promise.all([
      pedirGraph(`/${contaAnuncios}/insights?level=account&fields=${campos}&time_range=${intervalo(desde, ate)}`, { token: t }),
      pedirGraph(`/${contaAnuncios}/insights?level=account&time_increment=1&fields=spend,impressions,clicks,actions&time_range=${intervalo(desde, ate)}&limit=100`, { token: t }),
    ]);
    if (tot.error) throw new Error(tot.mensaje || tot.error.titulo);
    if (dia.error) throw new Error(dia.mensaje || dia.error.titulo);
    const f = ((tot.datos as { data?: FilaInsight[] } | undefined)?.data ?? [])[0] ?? {};
    return {
      totais: {
        gasto: Number(f.spend ?? 0),
        impressoes: Number(f.impressions ?? 0),
        cliques: Number(f.clicks ?? 0),
        alcance: Number(f.reach ?? 0),
        frequencia: Number(f.frequency ?? 0),
        conversas: conversasDe(f),
      },
      diario: ((dia.datos as { data?: FilaInsight[] } | undefined)?.data ?? []).map((x) => ({
        dia: x.date_start ?? "",
        gasto: Number(x.spend ?? 0),
        impressoes: Number(x.impressions ?? 0),
        cliques: Number(x.clicks ?? 0),
        conversas: conversasDe(x),
      })),
    };
  });
}

export { leerGastoAnuncios };
