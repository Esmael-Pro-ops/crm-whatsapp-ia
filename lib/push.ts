// Avisos en el móvil (Web Push) para el equipo y los entregadores. Las claves VAPID se crean solas la
// primera vez y se guardan en la base de datos: no hay nada que configurar. Cada aviso es «dispara y
// olvida»: si un móvil no contesta no se reintenta, y si la suscripción caducó (404/410) se borra.

import webpush from "web-push";
import { fechaEn } from "./agenda";
import {
  leerEntregadores,
  borrarSuscripcionPush,
  guardarClavesPush,
  type GanchoPush,
  leerClavesPush,
  leerEntregasDomicilio,
  leerLead,
  leerSuscripcionesPush,
  marcarResumoDiaPush,
  type SuscripcionPush,
} from "./bd";
import { MOTIVO_TELEMOVEL } from "./coexistencia";
import { MOTIVO_CONTACTO } from "./contacto-telemovel";
import { configuracionActiva } from "./configuracion-servidor";
import { reparticaoDePagamento, resumoItens, type Entrega } from "./entregas";
import { logError } from "./log";
import { formatoImporte, type Moneda } from "./regional";
import type { Mutacion } from "./tipos";

export interface AvisoPush {
  titulo: string;
  cuerpo: string;
  /** Adónde lleva al tocarlo. */
  url: string;
  /** Avisos con el mismo tag se sustituyen en el móvil en vez de acumularse. */
  tag?: string;
}

export type DestinoPush = { a: "equipo" } | { a: "entregadores" } | { a: "entregador"; id: string };

/** La clave pública para suscribirse. La primera vez crea el par y lo guarda. */
export async function clavePublicaPush(): Promise<string> {
  return (await clavesPush()).publica;
}

async function clavesPush(): Promise<{ publica: string; privada: string }> {
  const guardadas = await leerClavesPush();
  if (guardadas) return guardadas;
  const nuevas = webpush.generateVAPIDKeys();
  return guardarClavesPush(nuevas.publicKey, nuevas.privateKey);
}

function contacto(): string {
  const dominio = process.env.CRM_DOMINIO?.trim();
  return dominio ? `https://${dominio}` : "mailto:avisos@crm.invalid";
}

/** Envía el aviso a todos los aparatos de ese destino (o solo a uno, por su endpoint). Nunca lanza. */
export async function enviarPush(destino: DestinoPush, aviso: AvisoPush, soloEndpoint?: string): Promise<number> {
  try {
    const todas = await leerSuscripcionesPush(destino.a === "equipo" ? "equipo" : "entregador");
    const suyas = todas.filter((s) => (destino.a !== "entregador" || s.entregadorId === destino.id) && (!soloEndpoint || s.endpoint === soloEndpoint));
    if (!suyas.length) return 0;
    const { publica, privada } = await clavesPush();
    const cuerpo = JSON.stringify(aviso);
    let enviados = 0;
    await Promise.all(
      suyas.map(async (s: SuscripcionPush) => {
        try {
          await webpush.sendNotification(s.datos, cuerpo, {
            vapidDetails: { subject: contacto(), publicKey: publica, privateKey: privada },
            TTL: 60 * 60 * 12,
            urgency: "high",
          });
          enviados += 1;
        } catch (error) {
          const estado = (error as { statusCode?: number }).statusCode;
          if (estado === 404 || estado === 410) await borrarSuscripcionPush(s.endpoint).catch(() => {});
          else logError("al enviar un aviso al móvil", error);
        }
      }),
    );
    return enviados;
  } catch (error) {
    logError("al preparar los avisos al móvil", error);
    return 0;
  }
}

/** Sin esperar: para las rutas, que no deben tardar más por avisar. */
export function avisarPush(destino: DestinoPush, aviso: AvisoPush): void {
  void enviarPush(destino, aviso);
}

async function regional(): Promise<{ zona: string; moneda: Moneda }> {
  const { config } = await configuracionActiva();
  return { zona: config.calendario.zona, moneda: config.regional.moneda };
}

function diaCorto(dia: string): string {
  return `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
}

function quando(e: Entrega, hoy: string): string {
  const d = e.dia === hoy ? "hoje" : diaCorto(e.dia);
  return e.hora ? `${d} às ${e.hora}` : d;
}

function linkCliente(leadId: string): string {
  return `/panel?cliente=${encodeURIComponent(leadId)}`;
}

/**
 * Lo que pasa al guardar: cliente nuevo, «precisa de ti», entrega nueva (al equipo y a los
 * entregadores) y local por confirmar. Los de prueba y los de ejemplo no avisan.
 */
export const avisarDeMutaciones: GanchoPush = async (mutaciones, previos) => {
  const relevantes = mutaciones.some((m) => m.t === "lead" || m.t === "pedido" || (m.t === "estado" && m.estado === "persona") || (m.t === "etapa" && m.a === "persona"));
  if (!relevantes) return;
  if (!(await leerSuscripcionesPush()).length) return;
  const { zona, moneda } = await regional();
  const hoy = fechaEn(new Date(), zona).fecha;
  const kz = (n: number) => formatoImporte(n, moneda);
  const nombres = new Map<string, string>();
  const omitir = new Set<string>();
  for (const m of mutaciones) {
    if (m.t !== "lead") continue;
    nombres.set(m.lead.id, m.lead.nombre || `+${m.lead.telefono}`);
    if (m.lead.origen === "prueba" || m.lead.ejemplo) omitir.add(m.lead.id);
  }
  const texto = (m: Mutacion) => (m.t === "mensaje" && m.mensaje.de === "cliente" ? m.mensaje.texto : "");

  for (const m of mutaciones) {
    // Un contacto del móvil lleva su propio aviso (abajo), no el de cliente nuevo.
    const esContacto = (id: string) => mutaciones.some((x) => x.t === "estado" && x.leadId === id && x.motivo === MOTIVO_CONTACTO);
    if (m.t === "lead" && !previos.leads.has(m.lead.id) && !omitir.has(m.lead.id) && !esContacto(m.lead.id)) {
      const primero = mutaciones.find((x) => x.t === "mensaje" && x.leadId === m.lead.id && texto(x));
      avisarPush({ a: "equipo" }, {
        titulo: `Novo em conversa: ${nombres.get(m.lead.id)}`,
        cuerpo: primero ? texto(primero).slice(0, 140) : "Começou a falar contigo no WhatsApp.",
        url: linkCliente(m.lead.id),
        tag: `cliente-${m.lead.id}`,
      });
    }
    if (((m.t === "estado" && m.estado === "persona") || (m.t === "etapa" && m.a === "persona")) && !omitir.has(m.leadId)) {
      // «Lo llevo yo» desde el panel no avisa: quien lo pulsó ya lo sabe.
      if (m.t === "etapa" || m.motivo === MOTIVO_TELEMOVEL) continue;
      const quem = nombres.get(m.leadId) ?? (await leerLead(m.leadId).catch(() => undefined));
      if (typeof quem === "object" && (quem.origen === "prueba" || quem.ejemplo)) continue;
      const nome = typeof quem === "string" ? quem : quem ? quem.nombre || `+${quem.telefono}` : "um cliente";
      if (m.t === "estado" && m.motivo === MOTIVO_CONTACTO) {
        const escreveu = mutaciones.find((x) => x.t === "mensaje" && x.leadId === m.leadId && texto(x));
        avisarPush({ a: "equipo" }, {
          titulo: `Contacto do telemóvel: ${nome}`,
          cuerpo: `${escreveu ? `«${texto(escreveu).slice(0, 100)}» · ` : ""}Deixas o assistente responder? Toca para decidir.`,
          url: linkCliente(m.leadId),
          tag: `persona-${m.leadId}`,
        });
        continue;
      }
      avisarPush({ a: "equipo" }, {
        titulo: `Precisa de ti: ${nome}`,
        cuerpo: m.motivo?.slice(0, 160) || "O assistente passou-te a conversa.",
        url: linkCliente(m.leadId),
        tag: `persona-${m.leadId}`,
      });
    }
    if (m.t === "pedido" && !omitir.has(m.entrega.leadId)) {
      const e = m.entrega;
      const nova = !previos.entregas.has(e.id);
      const linha = `${resumoItens(e)} · ${kz(e.total)} · ${quando(e, hoy)}`;
      if (nova) {
        avisarPush({ a: "equipo" }, {
          titulo: `Nova entrega: ${e.nombre}`,
          cuerpo: `${linha}${e.localPorConfirmar ? " · local por confirmar" : ` · ${e.local}`}`,
          url: "/panel#entregas",
          tag: `entrega-${e.id}`,
        });
        avisarPush({ a: "entregadores" }, {
          titulo: e.dia === hoy ? "Nova entrega para hoje" : `Nova entrega para ${diaCorto(e.dia)}`,
          cuerpo: `${e.nombre} · ${linha}${e.localPorConfirmar ? "" : ` · ${e.local}`}`,
          url: "/entregador",
          tag: `entrega-${e.id}`,
        });
      }
      if (e.localPorConfirmar && e.estado === "agendada") {
        avisarPush({ a: "equipo" }, {
          titulo: `Local por confirmar: ${e.nombre}`,
          cuerpo: `Entrega de ${quando(e, hoy)} sem morada certa. Confirma com o cliente.`,
          url: linkCliente(e.leadId),
          tag: `local-${e.id}`,
        });
      }
    }
  }
};

/** Lo que el entregador hizo con una entrega, para el equipo. */
export async function avisarDesfecho(e: Entrega, entregador: string, remarcadaPara?: string, remarcadaHora?: string): Promise<void> {
  const { moneda } = await regional().catch(() => ({ moneda: "AOA" as Moneda }));
  const kz = (n: number) => formatoImporte(n, moneda);
  const pagos: Record<string, string> = { tpa: "TPA", dinheiro: "dinheiro", transferencia: "transferência" };
  let titulo: string;
  let cuerpo: string;
  if (remarcadaPara) {
    titulo = `Remarcada: ${e.nombre}`;
    cuerpo = `${entregador} remarcou para ${diaCorto(remarcadaPara)}${remarcadaHora ? ` às ${remarcadaHora}` : ""}${e.motivo ? ` · ${e.motivo}` : ""}`;
  } else if (e.estado === "entregue") {
    titulo = `Entregue: ${e.nombre}`;
    const partes = reparticaoDePagamento(e);
    const detalhe = (["dinheiro", "transferencia", "tpa"] as const).filter((m) => partes[m] > 0);
    cuerpo = detalhe.length > 1
      ? `${kz(e.total)} dividido: ${detalhe.map((m) => `${pagos[m]} ${kz(partes[m])}`).join(" + ")} · ${entregador}`
      : `${kz(e.total)} em ${pagos[e.pagamento ?? ""] ?? "—"} · ${entregador}`;
  } else if (e.estado === "em_rota") {
    titulo = `Saiu para entrega: ${e.nombre}`;
    cuerpo = `${entregador} vai a caminho de ${e.local}.`;
  } else {
    titulo = `${e.estado === "cancelada" ? "Cancelada" : "Imprevisto"}: ${e.nombre}`;
    cuerpo = e.motivo ?? entregador;
  }
  avisarPush({ a: "equipo" }, { titulo, cuerpo: cuerpo.slice(0, 180), url: "/panel#entregas", tag: `desfecho-${e.id}` });
}

/** Cuando el equipo cambia una entrega desde el panel: el entregador se entera. */
export async function avisarCambioAoEntregador(e: Entrega, que: string): Promise<void> {
  const { zona } = await regional().catch(() => ({ zona: "Africa/Luanda" }));
  const hoy = fechaEn(new Date(), zona).fecha;
  avisarPush({ a: "entregadores" }, { titulo: `${que}: ${e.nombre}`, cuerpo: `${resumoItens(e)} · ${quando(e, hoy)} · ${e.local}`, url: "/entregador", tag: `entrega-${e.id}` });
}

/** Un mensaje sobre una entrega: el del entregador avisa al equipo; el del equipo, al entregador de esa entrega (o a todos). */
export async function avisarMensagemEntrega(e: Entrega, de: "entregador" | "equipa", autor: string, texto: string, audio: boolean): Promise<void> {
  const cuerpo = `${audio ? "🎤 Áudio" : ""}${audio && texto ? " · " : ""}${texto}`.slice(0, 180) || "Nova mensagem";
  if (de === "entregador") {
    avisarPush({ a: "equipo" }, { titulo: `${autor} · ${e.nombre}`, cuerpo, url: "/panel#entregas", tag: `msg-entrega-${e.id}` });
    return;
  }
  const quem = e.entregador ? (await leerEntregadores()).find((x) => x.nombre === e.entregador) : undefined;
  avisarPush(quem ? { a: "entregador", id: quem.id } : { a: "entregadores" }, { titulo: `Mensagem da loja · ${e.nombre}`, cuerpo, url: "/entregador", tag: `msg-entrega-${e.id}` });
}

/** El entregador ha puesto una tasa adicional: el equipo se entera. */
export async function avisarTaxaExtra(e: Entrega, autor: string): Promise<void> {
  const { moneda } = await regional().catch(() => ({ moneda: "AOA" as Moneda }));
  const valor = e.taxaExtra ?? 0;
  avisarPush({ a: "equipo" }, {
    titulo: valor > 0 ? `Taxa adicional: ${e.nombre}` : `Taxa adicional retirada: ${e.nombre}`,
    cuerpo: `${autor}${valor > 0 ? ` acrescentou ${formatoImporte(valor, moneda)}` : ""} · total ${formatoImporte(e.total, moneda)}`,
    url: "/panel#entregas",
    tag: `taxa-${e.id}`,
  });
}

/** El resumen de la mañana (a partir de las 8:00, una vez al día): entregas de hoy y locales por confirmar. */
export async function resumoDaManha(ahora = new Date()): Promise<boolean> {
  const { zona, moneda } = await regional();
  const { fecha, hora } = fechaEn(ahora, zona);
  if (hora < "08:00") return false;
  if (!(await leerSuscripcionesPush()).length) return false;
  await clavesPush();
  if (!(await marcarResumoDiaPush(fecha))) return false;
  const hoje = (await leerEntregasDomicilio({ dia: fecha })).filter((e) => e.estado === "agendada" || e.estado === "em_rota");
  if (!hoje.length) return true;
  const total = hoje.reduce((s, e) => s + e.total, 0);
  const semLocal = hoje.filter((e) => e.localPorConfirmar).length;
  const plural = hoje.length === 1 ? "1 entrega" : `${hoje.length} entregas`;
  avisarPush({ a: "equipo" }, {
    titulo: `Hoje: ${plural}`,
    cuerpo: `${formatoImporte(total, moneda)} a cobrar${semLocal ? ` · ${semLocal} com local por confirmar` : ""}`,
    url: "/panel#entregas",
    tag: `resumo-${fecha}`,
  });
  avisarPush({ a: "entregadores" }, {
    titulo: `Hoje tens ${plural}`,
    cuerpo: hoje.map((e) => `${e.hora || "--:--"} ${e.nombre}`).slice(0, 6).join(" · "),
    url: "/entregador",
    tag: `resumo-${fecha}`,
  });
  return true;
}

/** Al arrancar el servidor: engancha los avisos al guardar y mira cada 5 minutos si toca el resumen. */
export function arrancarAvisosPush(): void {
  const g = globalThis as unknown as { __crmAvisosPush?: GanchoPush; __crmResumoPush?: ReturnType<typeof setInterval> };
  g.__crmAvisosPush = avisarDeMutaciones;
  if (g.__crmResumoPush) return;
  const mirar = () => void resumoDaManha().catch((error) => logError("al preparar el resumen de la mañana", error));
  g.__crmResumoPush = setInterval(mirar, 5 * 60 * 1000);
  g.__crmResumoPush.unref?.();
  setTimeout(mirar, 30_000).unref?.();
}

// Solo los servicios de avisos de los navegadores: el servidor hace un POST a esa dirección, y no
// puede ser una cualquiera (ni de la red interna).
const SERVICIOS_PUSH = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];

/** La suscripción que manda el navegador, comprobada. null si no vale. */
export function suscripcionDeCuerpo(c: unknown): SuscripcionPush["datos"] | null {
  if (!c || typeof c !== "object") return null;
  const s = c as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof s.endpoint !== "string" || s.endpoint.length > 1000) return null;
  let url: URL;
  try {
    url = new URL(s.endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !SERVICIOS_PUSH.some((r) => r.test(url.hostname))) return null;
  const { p256dh, auth } = s.keys ?? {};
  if (typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length > 200 || auth.length > 100) return null;
  return { endpoint: s.endpoint, keys: { p256dh, auth } };
}
