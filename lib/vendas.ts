// Pipeline y resumen de ventas de las entregas a domicilio (E.I Store). Funciones puras: el panel
// les pasa los clientes y las entregas que ya tiene, y aquí se decide en qué columna va cada uno y
// cuánto se ha vendido y cobrado.

import { itensDaEntrega, reparticaoDePagamento, type Entrega, type Pagamento } from "./entregas";
import { contadorPorResponder } from "./hilo";
import type { Lead } from "./tipos";

/** Las columnas del pipeline, en orden. Los códigos son internos; los textos, en portugués. */
export const ETAPAS_PIPELINE = [
  "precisa",
  "conversa",
  "agendado",
  "local",
  "remarcado",
  "rota",
  "entregue",
  "cancelado",
  "imprevisto",
] as const;
export type EtapaPipeline = (typeof ETAPAS_PIPELINE)[number];

export const NOMBRES_ETAPA: Record<EtapaPipeline, string> = {
  precisa: "Precisa de ti",
  conversa: "Em conversa",
  agendado: "Agendado",
  local: "Local por confirmar",
  remarcado: "Remarcado",
  rota: "Saiu para entrega",
  entregue: "Entregue",
  cancelado: "Cancelado",
  imprevisto: "Imprevisto",
};

type LeadPipeline = Pick<Lead, "id" | "estado"> & { mensajes?: Lead["mensajes"]; mensagensPorResponder?: number };

/** La entrega que manda: la última que se creó para ese cliente. */
function ultima(entregas: Entrega[]): Entrega | undefined {
  return entregas.reduce<Entrega | undefined>((a, e) => (!a || e.creadoEn > a.creadoEn ? e : a), undefined);
}

/**
 * Dónde está el cliente. Lo que le pasó a su última entrega gana a la etapa de la conversación,
 * salvo que esté a la espera de una persona: eso sale siempre arriba («Precisa de ti»), excepto si
 * ya se le entregó. Los clientes marcados como publicidad no salen (null).
 */
export function etapaPipeline(lead: LeadPipeline, entregasDelCliente: Entrega[]): EtapaPipeline | null {
  if (lead.estado === "spam") return null;
  const e = ultima(entregasDelCliente);
  if (e?.estado === "entregue") return "entregue";
  // Persona fica em «Por responder» enquanto houver mensagens por responder: cada resposta da
  // equipa abate uma (tinha 2, respondeu 1, continua na fila com 1); a zero segue o fluxo normal.
  const ultimo = lead.mensajes?.[lead.mensajes.length - 1];
  const porResponder = contadorPorResponder({ mensajes: lead.mensajes ?? [], mensagensPorResponder: lead.mensagensPorResponder });
  if (lead.estado === "persona" && (porResponder > 0 || !ultimo?.manual)) return "precisa";
  if (e) {
    if (e.estado === "em_rota") return "rota";
    if (e.estado === "cancelada") return "cancelado";
    if (e.estado === "imprevisto") return "imprevisto";
    if (e.estado === "remarcada") return "remarcado";
    // Agendada: si viene de remarcar otra, sigue siendo «Remarcado» hasta que se cierre.
    if (e.localPorConfirmar) return "local";
    if (entregasDelCliente.some((otra) => otra.estado === "remarcada" && otra.creadoEn < e.creadoEn)) return "remarcado";
    return "agendado";
  }
  // Sem etapa «Novo»: quem acabou de chegar (estado interno «nuevo») entra direto em conversa,
  // com selo «Novo» no cartão enquanto não tiver entrega agendada.
  if (lead.estado === "visita") return "agendado";
  return "conversa";
}

export interface TarjetaPipeline {
  leadId: string;
  etapa: EtapaPipeline;
  entrega: Entrega | null;
}

/** Cada cliente en su columna. Dentro de cada columna, lo más reciente primero. */
export function agruparPipeline(leads: Lead[], entregas: Entrega[]): Record<EtapaPipeline, TarjetaPipeline[]> {
  const porLead = new Map<string, Entrega[]>();
  for (const e of entregas) porLead.set(e.leadId, [...(porLead.get(e.leadId) ?? []), e]);
  const columnas = Object.fromEntries(ETAPAS_PIPELINE.map((et) => [et, [] as TarjetaPipeline[]])) as Record<EtapaPipeline, TarjetaPipeline[]>;
  const orden = new Map<string, number>();
  for (const lead of leads) {
    const suyas = porLead.get(lead.id) ?? [];
    const etapa = etapaPipeline(lead, suyas);
    if (!etapa) continue;
    const entrega = ultima(suyas) ?? null;
    columnas[etapa].push({ leadId: lead.id, etapa, entrega });
    orden.set(lead.id, Math.max(lead.actualizadoEn ?? 0, entrega?.actualizadoEn ?? 0));
  }
  for (const et of ETAPAS_PIPELINE) columnas[et].sort((a, b) => (orden.get(b.leadId) ?? 0) - (orden.get(a.leadId) ?? 0));
  return columnas;
}

export interface ResumoEntregador {
  nombre: string;
  entregues: number;
  cobrado: number;
  /** Lo que trae en mano: lo cobrado en dinero. */
  dinheiro: number;
  falhadas: number;
  remarcadas: number;
}

export interface ResumoVendas {
  vendas: number;
  faturado: number;
  porPagamento: Record<Pagamento, number>;
  falhadas: number;
  canceladas: number;
  imprevistos: number;
  remarcadas: number;
  porEntregar: number;
  valorPorEntregar: number;
  /** Entregues sobre (entregues + falhadas), de 0 a 100; null si aún no se cerró ninguna. */
  taxaSucesso: number | null;
  taxas: number;
  porEntregador: ResumoEntregador[];
  porProduto: { producto: string; unidades: number; valor: number }[];
  porZona: { zona: string; entregues: number; valor: number }[];
}

/** El nombre con el que salen las entregas que se cerraron desde el panel. */
export const SEM_ENTREGADOR = "Fechadas no painel";

/** Resumen de las entregas de unos días (`dia` entre desde y hasta, ambos incluidos). */
export function resumirEntregas(entregas: Entrega[], desde: string, hasta: string): ResumoVendas {
  const r: ResumoVendas = {
    vendas: 0, faturado: 0, porPagamento: { tpa: 0, dinheiro: 0, transferencia: 0 }, falhadas: 0, canceladas: 0, imprevistos: 0,
    remarcadas: 0, porEntregar: 0, valorPorEntregar: 0, taxaSucesso: null, taxas: 0, porEntregador: [], porProduto: [], porZona: [],
  };
  const entregadores = new Map<string, ResumoEntregador>();
  const productos = new Map<string, { producto: string; unidades: number; valor: number }>();
  const zonas = new Map<string, { zona: string; entregues: number; valor: number }>();
  const de = (nombre: string | null | undefined) => {
    const n = nombre?.trim() || SEM_ENTREGADOR;
    if (!entregadores.has(n)) entregadores.set(n, { nombre: n, entregues: 0, cobrado: 0, dinheiro: 0, falhadas: 0, remarcadas: 0 });
    return entregadores.get(n)!;
  };
  for (const e of entregas) {
    if (e.dia < desde || e.dia > hasta) continue;
    if (e.estado === "entregue") {
      r.vendas += 1;
      // Sem a taxa adicional: essa é do entregador.
      const receita = e.total - (e.taxaExtra ?? 0);
      r.faturado += receita;
      r.taxas += e.taxa;
      // Por método, sem a taxa adicional (é do entregador): no dividido, cada parte
      // acompanha a receita na mesma proporção, com o resto do arredondamento na maior.
      const partes = reparticaoDePagamento(e);
      const somaPartes = partes.dinheiro + partes.transferencia + partes.tpa;
      if (somaPartes > 0 && e.total > 0) {
        const metodos = (["dinheiro", "transferencia", "tpa"] as Pagamento[]).filter((m) => partes[m] > 0);
        let restante = receita;
        metodos.forEach((m, i) => {
          const v = i === metodos.length - 1 ? restante : Math.round((partes[m] / e.total) * receita);
          r.porPagamento[m] += v;
          restante -= v;
        });
      }
      const q = de(e.entregador);
      q.entregues += 1;
      q.cobrado += e.total;
      q.dinheiro += partes.dinheiro;
      for (const i of itensDaEntrega(e)) {
        const p = productos.get(i.producto) ?? { producto: i.producto, unidades: 0, valor: 0 };
        p.unidades += i.cantidad;
        p.valor += i.precio * i.cantidad;
        productos.set(i.producto, p);
      }
      const nombreZona = e.zona ?? "Sem zona";
      const z = zonas.get(nombreZona) ?? { zona: nombreZona, entregues: 0, valor: 0 };
      z.entregues += 1;
      z.valor += receita;
      zonas.set(nombreZona, z);
    } else if (e.estado === "cancelada" || e.estado === "imprevisto") {
      r.falhadas += 1;
      if (e.estado === "cancelada") r.canceladas += 1;
      else r.imprevistos += 1;
      de(e.entregador).falhadas += 1;
    } else if (e.estado === "remarcada") {
      r.remarcadas += 1;
      de(e.entregador).remarcadas += 1;
    } else {
      r.porEntregar += 1;
      r.valorPorEntregar += e.total;
    }
  }
  const fechadas = r.vendas + r.falhadas;
  r.taxaSucesso = fechadas ? Math.round((r.vendas / fechadas) * 100) : null;
  r.porEntregador = [...entregadores.values()].sort((a, b) => b.cobrado - a.cobrado || a.nombre.localeCompare(b.nombre));
  r.porProduto = [...productos.values()].sort((a, b) => b.valor - a.valor);
  r.porZona = [...zonas.values()].sort((a, b) => b.valor - a.valor);
  return r;
}

export const PERIODOS_ENTREGADOR = ["dia", "semana", "mes"] as const;
export type PeriodoEntregador = (typeof PERIODOS_ENTREGADOR)[number];

/** Los días del periodo: hoy; la semana de lunes a domingo; el mes del día 1 al último. */
export function rangoDoPeriodo(periodo: PeriodoEntregador, hoy: string): [string, string] {
  const d = new Date(`${hoy}T00:00:00Z`);
  const mas = (n: number) => new Date(d.getTime() + n * 86_400_000).toISOString().slice(0, 10);
  if (periodo === "dia") return [hoy, hoy];
  if (periodo === "semana") {
    const desdeLunes = (d.getUTCDay() + 6) % 7;
    return [mas(-desdeLunes), mas(6 - desdeLunes)];
  }
  const fin = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  return [`${hoy.slice(0, 7)}-01`, fin];
}

export interface ResumoDoEntregador {
  entregues: number;
  cobrado: number;
  /** Las tasas de entrega de lo que ha entregado. */
  taxas: number;
  /** Lo cobrado en dinero en el periodo (lo que trae en mano es otra cuenta: ver dinheiroDoEntregador). */
  dinheiro: number;
  falhadas: number;
  remarcadas: number;
}

/** Lo que ha hecho un entregador en esos días (cuentan las entregas que cerró él). */
export function resumirDoEntregador(entregas: Entrega[], nome: string, desde: string, hasta: string): ResumoDoEntregador {
  const r: ResumoDoEntregador = { entregues: 0, cobrado: 0, taxas: 0, dinheiro: 0, falhadas: 0, remarcadas: 0 };
  for (const e of entregas) {
    if (e.dia < desde || e.dia > hasta || (e.entregador ?? "").trim() !== nome) continue;
    if (e.estado === "entregue") {
      r.entregues += 1;
      r.cobrado += e.total;
      r.taxas += e.taxa;
      r.dinheiro += reparticaoDePagamento(e).dinheiro;
    } else if (e.estado === "cancelada" || e.estado === "imprevisto") r.falhadas += 1;
    else if (e.estado === "remarcada") r.remarcadas += 1;
  }
  return r;
}
