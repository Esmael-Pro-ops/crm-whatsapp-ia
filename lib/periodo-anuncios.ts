// O período da aba Anúncios: hoje, ontem, 7/30 dias, este mês ou datas escolhidas (de–até). Puro.

import { sumarDias } from "./agenda";

export const PERIODOS_ANUNCIOS = ["hoje", "ontem", "7d", "30d", "mes", "data"] as const;
export type PeriodoAnuncios = (typeof PERIODOS_ANUNCIOS)[number];

/** Amplitude máxima de um período escolhido à mão: um ano. */
export const MAX_DIAS_PERIODO = 366;

export type ResultadoPeriodo =
  | { ok: true; periodo: PeriodoAnuncios; desde: string; ate: string }
  | { ok: false; erro: string };

function dataValida(d: string | null | undefined): d is string {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = Date.parse(`${d}T12:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d;
}

function diasEntre(desde: string, ate: string): number {
  return Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86_400_000) + 1;
}

/**
 * Resolve o período pedido para [desde, ate] (ambos incluídos, AAAA-MM-DD no fuso do negócio).
 * Sem período reconhecido, o mês corrente, como antes. Datas escolhidas inválidas dão erro claro.
 */
export function periodoAnuncios(
  pedido: { periodo?: string | null; desde?: string | null; ate?: string | null },
  hoy: string,
): ResultadoPeriodo {
  const p = pedido.periodo;
  if (p === "hoje") return { ok: true, periodo: "hoje", desde: hoy, ate: hoy };
  if (p === "ontem") {
    const ontem = sumarDias(hoy, -1);
    return { ok: true, periodo: "ontem", desde: ontem, ate: ontem };
  }
  if (p === "7d") return { ok: true, periodo: "7d", desde: sumarDias(hoy, -6), ate: hoy };
  if (p === "30d") return { ok: true, periodo: "30d", desde: sumarDias(hoy, -29), ate: hoy };
  if (p === "data") {
    const { desde, ate } = pedido;
    if (!dataValida(desde) || !dataValida(ate)) return { ok: false, erro: "Escolhe as duas datas do período." };
    if (ate < desde) return { ok: false, erro: "A data final não pode ser antes da data inicial." };
    if (desde > hoy || ate > hoy) return { ok: false, erro: "As datas não podem ser no futuro." };
    if (diasEntre(desde, ate) > MAX_DIAS_PERIODO) return { ok: false, erro: `O período pode ter no máximo ${MAX_DIAS_PERIODO} dias.` };
    return { ok: true, periodo: "data", desde, ate };
  }
  return { ok: true, periodo: "mes", desde: `${hoy.slice(0, 7)}-01`, ate: hoy };
}
