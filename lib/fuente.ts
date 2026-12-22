// De dónde viene un cliente: los parámetros de la web (utm, gclid, fbclid), el anuncio de clic a
// WhatsApp que manda Meta en el primer mensaje o el mensaje del botón de WhatsApp de la web. Puro: lo
// usan el servidor y el panel.

import type { FuenteLead, Lead, ReferidoMeta } from "./tipos";

const MAX_VALOR = 100;
const MAX_PLATAFORMA = 40;
const MAX_CTWA_CLID = 1024;
const MAX_LANDING_VALOR = 80;

const PAGADO = new Set(["cpc", "ppc", "paid", "paid_social", "paidsocial", "ads", "ad", "cpm", "display"]);
const DE_META = new Set(["facebook", "fb", "instagram", "ig", "meta"]);
const BUSCADORES = new Set(["google", "bing", "yahoo", "duckduckgo", "ecosia"]);
const REDES = new Set(["facebook", "fb", "instagram", "ig", "tiktok", "linkedin", "x", "twitter", "youtube", "whatsapp"]);
const RECOMENDACION = new Set(["recomendacion", "referido", "boca-oreja"]);

/** Cómo se escribe cada plataforma conocida; las demás, con la primera letra en mayúscula. */
const NOMBRES: Record<string, string> = {
  google: "Google",
  bing: "Bing",
  yahoo: "Yahoo",
  duckduckgo: "DuckDuckGo",
  ecosia: "Ecosia",
  facebook: "Facebook",
  fb: "Facebook",
  instagram: "Instagram",
  ig: "Instagram",
  meta: "Meta",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
  x: "X",
  twitter: "X",
  youtube: "YouTube",
  whatsapp: "WhatsApp",
};

/** Un parámetro de texto, recortado; vacío o de otro tipo, nada. */
function valor(o: Record<string, unknown>, clave: string): string | undefined {
  const v = o[clave];
  if (typeof v !== "string") return undefined;
  const t = v.trim().slice(0, MAX_VALOR);
  return t || undefined;
}

function nombrePlataforma(source: string): string {
  const nombre = Object.hasOwn(NOMBRES, source) ? NOMBRES[source] : source.charAt(0).toUpperCase() + source.slice(1);
  return nombre.slice(0, MAX_PLATAFORMA);
}

/** La fuente de un alta desde la web, a partir de sus parámetros. Sin ninguno reconocido, ninguna. */
export function fuenteDeUtm(p: unknown): FuenteLead | undefined {
  if (typeof p !== "object" || p === null || Array.isArray(p)) return undefined;
  const o = p as Record<string, unknown>;
  const utmSource = valor(o, "utm_source");
  const utmMedium = valor(o, "utm_medium");
  const campana = valor(o, "utm_campaign");
  const contenido = valor(o, "utm_content");
  const gclid = valor(o, "gclid");
  const fbclid = valor(o, "fbclid");
  if (!utmSource && !utmMedium && !campana && !contenido && !gclid && !fbclid) return undefined;

  const source = utmSource?.toLowerCase() ?? "";
  const medium = utmMedium?.toLowerCase() ?? "";
  const pagado = PAGADO.has(medium);
  const conCampana = (f: FuenteLead): FuenteLead => (campana ? { ...f, campana } : f);
  const conPlataforma = (f: FuenteLead): FuenteLead => (source ? { ...f, plataforma: nombrePlataforma(source) } : f);

  if (gclid) return conCampana({ tipo: "anuncio", plataforma: "Google" });
  if (fbclid || (DE_META.has(source) && (campana || pagado))) return conCampana({ tipo: "anuncio", plataforma: "Meta" });
  if (campana || pagado) return conCampana({ tipo: "anuncio", plataforma: source ? nombrePlataforma(source) : "Otro" });
  if (BUSCADORES.has(source) || medium === "organic") return conPlataforma({ tipo: "buscador" });
  if (REDES.has(source) || medium === "social") return conPlataforma({ tipo: "redes" });
  if (medium === "referral" || RECOMENDACION.has(source)) return { tipo: "recomendacion" };
  return conPlataforma({ tipo: "otro" });
}

/** La fuente de quien escribe desde un anuncio o una publicación de Meta. Sin anuncio, ninguna. */
export function fuenteDeReferido(r?: ReferidoMeta): FuenteLead | undefined {
  if (typeof r !== "object" || r === null) return undefined;
  const titular = typeof r.headline === "string" ? r.headline.trim().slice(0, MAX_VALOR) : "";
  const conTitular = (f: FuenteLead): FuenteLead => (titular ? { ...f, anuncio: titular } : f);
  const tipo = typeof r.source_type === "string" ? r.source_type.trim().toLowerCase() : "";
  const id = typeof r.source_id === "string" && /^\d{1,40}$/.test(r.source_id.trim()) ? r.source_id.trim() : "";
  // El ctwa_clid es un identificador opaco de Meta: se guarda tal cual (sin hashear), solo
  // recortado y sin caracteres de control ni espacios, para enviarlo luego en la Conversions API.
  const ctwa = typeof r.ctwa_clid === "string" ? r.ctwa_clid.trim() : "";
  const ctwaClid = ctwa && ctwa.length <= MAX_CTWA_CLID && /^[A-Za-z0-9._~+/=-]+$/.test(ctwa) ? ctwa : "";
  const conClic = (f: FuenteLead): FuenteLead => (ctwaClid ? { ...f, ctwaClid } : f);
  if (tipo === "ad") return conClic(conTitular({ tipo: "anuncio", plataforma: "Meta", ...(id ? { anuncioId: id } : {}) }));
  // Una publicación también puede traer ctwa_clid: se guarda igual que en un anuncio, porque
  // es la llave que luego atribuye la compra a esa conversación en la Conversions API.
  if (tipo === "post") return conClic(conTitular({ tipo: "redes", plataforma: "Meta" }));
  if (ctwaClid) return conClic(conTitular({ tipo: "anuncio", plataforma: "Meta" }));
  return undefined;
}


const LANDINGS: Record<string, { codigo: "LP-PRETO" | "LP-MULATO"; nome: string }> = {
  "LP-PRETO": { codigo: "LP-PRETO", nome: "Sabão Preto" },
  "LP-MULATO": { codigo: "LP-MULATO", nome: "Sabão Mulato" },
};

/** Um valor da linha de origem: sem separadores nem quebras, espaços colapsados e ≤ 80. */
function valorLanding(texto: string): string | undefined {
  const limpo = texto
    .replace(/[|\r\n\t]+/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LANDING_VALOR)
    .trim();
  return limpo || undefined;
}

/**
 * A origem que as landing pages da E.I Store põem no fim da mensagem do WhatsApp:
 * «Origem: Landing page Sabão Preto (LP-PRETO) | Campanha: X | Criativo: Y | Conjunto: Z».
 * Só os dois códigos conhecidos contam; qualquer outro LP é ignorado, sem origem inventada.
 */
export function fuenteDeLanding(texto: string | undefined): FuenteLead | undefined {
  if (typeof texto !== "string" || !texto) return undefined;
  for (const linha of texto.split(/\r?\n/)) {
    const m = linha.match(/^\s*Origem\s*:\s*Landing page\s+.+?\((LP-[A-Z-]+)\)\s*(?:\|(.*))?$/i);
    if (!m) continue;
    const landing = LANDINGS[m[1].toUpperCase()];
    if (!landing) continue;
    const fuente: FuenteLead = { tipo: "web", landing: landing.codigo };
    for (const parte of (m[2] ?? "").split("|")) {
      const campo = parte.match(/^\s*(Campanha|Criativo|Conjunto)\s*:\s*(.+?)\s*$/i);
      if (!campo) continue;
      const valor = valorLanding(campo[2]);
      if (!valor) continue;
      const chave = campo[1].toLowerCase();
      if (chave === "campanha" && !fuente.campana) fuente.campana = valor;
      else if (chave === "criativo" && !fuente.criativo) fuente.criativo = valor;
      else if (chave === "conjunto" && !fuente.conjunto) fuente.conjunto = valor;
    }
    return fuente;
  }
  return undefined;
}

/**
 * Junta a origem da landing page à fonte que já existia. Um clique direto de anúncio
 * (ctwa_clid/anuncioId) é mais forte para a atribuição da Meta: nunca é apagado nem
 * substituído; a landing page e os UTM entram ao lado. Sem clique forte, a encomenda
 * mais recente manda na landing/campanha/criativo/conjunto.
 */
export function combinarFuenteLanding(actual: FuenteLead | undefined, landing: FuenteLead): FuenteLead {
  if (!actual) return landing;
  const forte = Boolean(actual.ctwaClid || actual.anuncioId);
  if (forte) {
    return {
      ...actual,
      landing: landing.landing,
      ...(actual.campana || !landing.campana ? {} : { campana: landing.campana }),
      ...(actual.criativo || !landing.criativo ? {} : { criativo: landing.criativo }),
      ...(actual.conjunto || !landing.conjunto ? {} : { conjunto: landing.conjunto }),
    };
  }
  return {
    ...actual,
    tipo: actual.tipo === "web" || !actual.tipo ? "web" : actual.tipo,
    landing: landing.landing,
    ...(landing.campana ? { campana: landing.campana } : {}),
    ...(landing.criativo ? { criativo: landing.criativo } : {}),
    ...(landing.conjunto ? { conjunto: landing.conjunto } : {}),
  };
}

/** La fuente de quien escribe con el botón de WhatsApp de la web. */
export const FUENTE_WEB: FuenteLead = Object.freeze({ tipo: "web" }) as FuenteLead;

/** Un texto para comparar: sin mayúsculas, tildes, signos ni emojis, y con un solo espacio entre palabras. */
function paraComparar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Si el primer mensaje es el que escribe solo el botón de la web: el mismo texto, aunque cambien los
 * signos, las mayúsculas o lleve un emoji al final. Un texto con otras palabras es un WhatsApp normal.
 */
export function esMensajeDeLaWeb(texto: string | undefined, mensaje: string): boolean {
  if (typeof texto !== "string" || typeof mensaje !== "string") return false;
  const esperado = paraComparar(mensaje);
  return esperado !== "" && paraComparar(texto) === esperado;
}

/** El cliente empezó a escribir por WhatsApp desde el botón de tu web. */
export function vinoDeLaWeb(lead: Pick<Lead, "origen" | "fuente"> | undefined): boolean {
  return lead?.origen === "whatsapp" && lead.fuente?.tipo === "web" && !lead.fuente.landing;
}

/** «Anuncio de Meta · Otoño», «Google», «Instagram», «Recomendación», «Directo»… Sin fuente, "". */
export function textoFuente(f?: FuenteLead): string {
  if (!f) return "";
  if (f.landing) {
    const nome = LANDINGS[f.landing]?.nome;
    const partes = [
      `Landing page${nome ? ` ${nome}` : ""} (${f.landing})`,
      ...(f.campana ? [`Campanha: ${f.campana}`] : []),
      ...(f.criativo ? [`Criativo: ${f.criativo}`] : []),
      ...(f.conjunto ? [`Conjunto: ${f.conjunto}`] : []),
    ];
    return partes.join(" · ");
  }
  switch (f.tipo) {
    case "anuncio": {
      const detalle = f.campana ?? f.anuncio;
      return `Anuncio${f.plataforma ? ` de ${f.plataforma}` : ""}${detalle ? ` · ${detalle}` : ""}`;
    }
    case "buscador":
      return f.plataforma ?? "Buscador";
    case "redes":
      return f.plataforma ?? "Redes sociales";
    case "recomendacion":
      return "Recomendación";
    case "directo":
      return "Directo";
    case "web":
      return "Tu web, por WhatsApp";
    default:
      return f.plataforma ?? "Otro";
  }
}
