// La red de seguridad del guion: lo que el código no deja al criterio del modelo. Puro.

import type { ReglaPase, TriEstado } from "./configuracion"; // type-only
import { formatoImporte, MONEDAS, type Moneda } from "./regional";
import type { Hueco, Mensaje } from "./tipos";
import { diceAsistenteVirtual, formas, normalizar, VOCABULARIO_REFORMAS, type Vocabulario } from "./vocabulario";

// Dos reglas para todas las expresiones de este archivo:
// - El fin de palabra entiende los acentos: `\b` no ve «á», «é»… como letras, así que una alternativa
//   que puede acabar en vocal acentuada termina con FINP, nunca con `\b` («te escribirá mañana»).
// - Una promesa negada no es una promesa: las alternativas en primera persona llevan `(?<!\bno\s)`
//   («no te escribiremos más» es la confirmación de la baja).

const FINP = String.raw`(?![a-záéíóúüñ])`;
const PRON = String.raw`(?:te|le|les|os)`; // «tú», «usted», «ustedes» y «vosotros», igual

const escapar = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** «visita», «cita», «reserva», «turno» y el nombre de la cita del vocabulario, sin repetir. */
function nombresCita(v: Vocabulario): string {
  const nombres = new Set(["visita", "cita", "reserva", "turno", v.cita.singular, v.cita.plural].map((n) => n.trim().toLowerCase()).filter(Boolean));
  return [...nombres].sort((a, b) => b.length - a.length).map(escapar).join("|");
}

// ---- Control de la respuesta del modelo ----

// Lo que solo sabría quien ha leído las instrucciones: no debe llegar nunca al cliente.
const INTERNO =
  /\b(ver_huecos|reservar_visita|cancelar_visita|guardar_dato|pasar_a_persona|marcar_spam)\b|agente\.md|system prompt|contexto de esta conversaci[óo]n|c[óo]mo funciona este canal/i;

// ---- Cuándo pasar a una persona sí o sí ----

// «Hablar con alguien de mi banco» (o de la mutua, del seguro…) no es pedir una persona del equipo.
const PIDE_PERSONA =
  /\bhablar con (una persona|un humano|un comercial|un agente|alguien(?!\s+(?:de mi|de mis|del banco|en el banco|de la familia|del seguro|de la aseguradora|de la mutua)))|\b(p[aá]same|ponme) con (alguien|una persona|un comercial)|\b(?:p[aá]seme|p[oó]ngame|p[aá]senme|p[oó]nganme) con (?:alguien|una persona|un comercial)|\b(persona|humano) (de verdad|real)\b|\bno quiero hablar con (un|una) (bot|robot|m[aá]quina|ia)\b|\bfalar com (uma pessoa|um humano|um atendente|um agente|algu[eé]m(?!\s+(?:do meu|da minha|do banco|no banco|da fam[ií]lia|do seguro)))|\bpassa(?:-me| me)? (?:para|a) (algu[eé]m|uma pessoa|um humano|um atendente)|\b(pessoa|humano) (de verdade|real)\b|\bn[aã]o quero falar com (um|uma) (bot|rob[oô]|m[aá]quina|ia)(?![a-záéíóúâêôãõç])/i;

// ---- Pide que no le escriban más (sobre normalizar(texto): minúsculas, sin acentos; flag u) ----
// El verbo tiene que cerrar la frase (puntuación, emoji o final), como mucho seguido de «más», «nunca», «ya», «por aquí», «por favor»,
// «gracias» o «mensajes/publicidad». Un complemento de tiempo, canal u objeto («por la mañana», «más tarde», «el sábado», «más fotos»,
// «el presupuesto», «la cita») NO es una baja: un falso positivo callaría a un cliente real.
// «Dame de baja» admite además una oración coordinada « y que …»: «quiero darme de baja y que borréis mis datos».
const COLA = String.raw`(?:\s+(?:ya|nunca|jamas|mas|nada|por favor|porfa|gracias|de nuevo|otra vez|por aqui|por whatsapp|por este (?:numero|chat|medio)|a este numero|mensajes|whatsapps?|wasaps?|publicidad|propaganda|ofertas|promociones))*`;
const FIN = String.raw`(?=\s*(?:[^\p{L}\p{N}\s]|$))`;
const COLA_PT = String.raw`(?:\s+(?:ja|nunca|mais|nada|por favor|obrigad[oa]|aqui|por aqui|no whatsapp|neste numero|nesse numero|mensagens?|publicidade|propaganda))*`;
export const PIDE_BAJA = new RegExp([
  String.raw`\bno (?:me|nos) (?:escrib(?:as|a|an|ais)|contact(?:es|e|en|eis)|(?:vuelvas|vuelva|volvais|vuelvan) a (?:escribir|contactar))${COLA}${FIN}`,
  String.raw`\bno (?:me|nos) (?:(?:mand|envi)(?:es|e|en|eis)|(?:vuelvas|vuelva|volvais|vuelvan) a (?:mandar|enviar)) (?:mas|nada)${COLA}${FIN}`,
  String.raw`\bno (?:quiero|queremos|deseo) que (?:me|nos) (?:escrib|contact|mand|envi)\w*${COLA}${FIN}`,
  String.raw`\bdej(?:a|ad|en|e|ar|ais|eis) de (?:escribir|mandar|enviar|contactar)(?:me|nos)${COLA}${FIN}`,
  String.raw`\b(?:dame|darme|denme|dadme|deme|me des|me deis) de baja(?: de (?:la lista|los mensajes|whatsapp|este (?:numero|chat|servicio)|aqui|esto))?${COLA}(?:${FIN}|\s+y\s+que\b)`,
  String.raw`\bno (?:quiero|queremos|deseo) (?:recibir )?(?:mas|ningun) (?:mensajes?|whatsapps?|wasaps?|publicidad|propaganda)(?: de (?:vosotros|ustedes|este numero))?${COLA}${FIN}`,
  String.raw`^\s*(?:baja|stop|para ya|parad|basta)\s*[^\p{L}\p{N}]*$`,
  // Portugués (Angola): «não me mandem mais», «parem de me enviar mensagens», «não quero receber mais mensagens».
  String.raw`\bnao (?:me|nos) (?:mand(?:e|em|es)|envi(?:e|em|es)|escrev(?:a|am|as)|contact(?:e|em|es)|ligu(?:e|em|es)) mais${COLA_PT}${FIN}`,
  String.raw`\bnao (?:me|nos) (?:volt(?:e|em|es) a (?:mandar|enviar|escrever|contactar))${COLA_PT}${FIN}`,
  String.raw`\b(?:para|pare|parem|parar|deixa|deixe|deixem|deixar) de (?:me |nos )?(?:mandar|enviar|escrever|contactar)(?:-?me)?(?: mensagens?)?${COLA_PT}${FIN}`,
  String.raw`\bnao (?:quero|queremos|desejo) (?:receber )?mais (?:mensagens?|publicidade|propaganda|promocoes)${COLA_PT}${FIN}`,
  String.raw`\b(?:tir(?:e|em|a)|retir(?:e|em|a)|remov(?:a|am|e)) (?:o )?(?:meu )?numero da (?:vossa |sua )?lista${COLA_PT}${FIN}`,
  String.raw`^\s*(?:sair|parar|chega)\s*[^\p{L}\p{N}]*$`,
].join("|"), "u");
// Las listas de casos están en lib/guion.test.ts.

// ---- Promete un aviso o un mensaje que ningún código envía (sobre el texto tal cual; flag i) ----
const VERBO_AVISO = String.raw`(?:escrib(?:o|imos|ir[eé]|iremos|ir[aá]s)|mand(?:o|amos|ar[eé]|aremos|ar[aá]s)|env[ií](?:o|amos|ar[eé]|aremos|ar[aá]s)|record(?:amos|ar[eé]|aremos|ar[aá]s)|recuerdo|avis(?:o|amos|ar[eé]|aremos|ar[aá]s)|llam(?:o|amos|ar[eé]|aremos|ar[aá]s)|confirm(?:o|amos|ar[eé]|aremos|ar[aá]s))`;
const PRONR = String.raw`(?<!\bno\s)\b(?:te|le|les|os)(?:\s+(?:lo|la|los|las))?\s+`;

function prometeRecordatorio(nombres: string): RegExp {
  const ancla = String.raw`(?:(?:el|un|1)\s+d[ií]a\s+(?:de\s+)?antes|d[ií]a\s+antes|(?:la\s+)?v[ií]spera|\d+\s*(?:h|hrs?|horas?)\s+antes|(?:unas?|una|dos|tres|veinticuatro)\s+horas?\s+antes|antes\s+(?:de\s+(?:la|el|tu|su|vuestra|vuestro)|del)\s+(?:${nombres})|recordatorios?|un\s+aviso|record[aá]r(?:te|le|les|os|se)?(?:lo|la|los|las)?)`;
  // Portugués (Angola): «amanhã lembro-te», «vou lembrar-te», «um dia antes aviso-te», «envio um lembrete».
  const pt =
    String.raw`\b(?:amanh[aã]|um dia antes|na v[eé]spera|antes da entrega)(?![a-záéíóúâêôãõç])[^.?!\n]*\b(?:lembro-te|aviso-te|escrevo-te|ligo-te|mando-te|envio-te|vou (?:lembrar|avisar|escrever|ligar)-te)` +
    String.raw`|\b(?:vou (?:lembrar|avisar)-te|lembro-te (?:amanh[aã]|antes)|(?:envio|mando|vou enviar|vou mandar)(?:-te)? (?:um |o )?lembrete|receber[aá]s (?:um |o )?lembrete)`;
  return new RegExp(
    String.raw`${PRONR}${VERBO_AVISO}${FINP}[^.?!\n]*\b${ancla}` + //                 «Te escribo el día antes…», «Te avisaremos la víspera»
      String.raw`|\b${ancla}\b[^.?!\n]*${PRONR}${VERBO_AVISO}${FINP}` + //          «Un día antes te avisamos», «El día antes te mandamos…»
      String.raw`|\b(?:recibir[aá]s?|recibir[aá]n|recibir[eé]is|(?:te|le|les|os)\s+llegar[aá]n?|tendr[aá]s?|tendr[eé]is)\s+(?:un|el|tu|su|otro)\s+(?:recordatorio|aviso|mensaje|whatsapp)` + // pasivas
      `|${pt}`,
    "i",
  );
}

// ---- Pide que borren sus datos (sobre normalizar(texto); flag u) ----
// Un falso positivo solo pasa el cliente a una persona; un falso negativo deja sin atender una petición de borrado.
// Un «no» antes en la misma oración, sin puntuación de por medio, la anula: «no borréis mis datos», pero «no, borrad mis datos» sí cuenta.
const SIN_NO = String.raw`(?<!\b(?:no|nao)\b[^.,;:!?¿¡]*)`;
const VERBO_BORRAR = String.raw`(?:(?:borr|elimin)(?:ad|ar|eis|ais|en|an|es|as|e|a)|suprim(?:id|ir|ais|an|as|en|is|e|a))`;
const OBJETO_BORRAR = String.raw`(?:mis\s+datos|mi\s+(?:numero|telefono|movil|informacion|ficha|contacto)|todo\s+lo\s+que\s+\w+\s+(?:de|sobre)\s+mi)`;
const LUGAR_BORRAR = String.raw`(?:vuestr[oa]s?|sus?|l[oa]s?|tus?)\s+(?:bases?\s+de\s+datos|listas?|registros?|ficheros?|archivos?|sistemas?|contactos|agenda)`;
export const PIDE_BORRAR_DATOS = new RegExp([
  String.raw`${SIN_NO}\b${VERBO_BORRAR}(?:me|nos)?\s+(?:(?:todos|todas)\s+)?${OBJETO_BORRAR}(?![a-z])`,
  String.raw`${SIN_NO}\bme\s+${VERBO_BORRAR}\s+de\s+${LUGAR_BORRAR}`,
  String.raw`${SIN_NO}\b${VERBO_BORRAR}(?:me|nos)\s+de\s+${LUGAR_BORRAR}`,
  String.raw`\bderecho\s+(?:de|a\s+la)\s+(?:supresion|cancelacion)\b`,
  String.raw`\bderecho\s+al\s+(?:olvido|borrado)\b`,
  String.raw`\bno\s+(?:quiero|queremos|deseo)\s+que\s+(?:guard|conserv|teng|almacen)\w*\s+(?:mis\s+datos|mi\s+(?:numero|telefono|movil|informacion))`,
  // Portugués (Angola, sobre normalizar): «apaguem os meus dados», «elimina o meu número», «direito ao esquecimento».
  String.raw`${SIN_NO}\b(?:apag|elimin|remov)(?:a|am|e|em|ar|uem)\s+(?:(?:todos|todas)\s+)?(?:os\s+meus\s+dados|o\s+meu\s+(?:numero|telefone|contacto)|as\s+minhas\s+informacoes|tudo\s+o\s+que\s+\w+\s+(?:de|sobre)\s+mim)(?![a-z])`,
  String.raw`${SIN_NO}\b(?:apag|elimin|remov)(?:a|am|e|em|ar|uem)(?:-me|\s+me)?\s+d[ao]s?\s+(?:vossa\s+|sua\s+)?(?:lista|base\s+de\s+dados|sistema|agenda)`,
  String.raw`\bdireito\s+ao\s+(?:esquecimento|apagamento)\b`,
  String.raw`\bnao\s+(?:quero|queremos|desejo)\s+que\s+(?:guard|conserv|tenham|armazen)\w*\s+(?:os\s+meus\s+dados|o\s+meu\s+(?:numero|telefone|contacto))`,
].join("|"), "u");

// ---- Las expresiones que dependen del vocabulario ----

export interface Controles { CONFIRMA: RegExp; AVISA_PERSONA: RegExp; CANCELA: RegExp; PIDE_PERSONA: RegExp; PIDE_BAJA: RegExp; PROMETE_RECORDATORIO: RegExp; PIDE_BORRAR_DATOS: RegExp }

function construirControles(v: Vocabulario): Controles {
  const nombres = nombresCita(v);
  // «Está reservado» no es una confirmación: puede referirse a un piso, por eso no basta la palabra sola.
  const confirma =
    String.raw`\b(?:hecho|listo|queda(?:n)? (?:reservad|confirmad|apuntad)\w*|he reservado|${PRON} reservo|${PRON} he (?:reservado|apuntado)|confirmad[oa]s?|${PRON} esperamos|nos vemos|(?:${nombres}) (?:reservad|confirmad)[oa]s?)${FINP}|\breservad[oa]s?:` +
    // Portugués: «fica confirmado para amanhã», «entrega confirmada/marcada», «está agendado», «combinado».
    String.raw`|\b(?:fica(?:m)? (?:confirmad|marcad|agendad)\w*|est[aá] (?:confirmad|marcad|agendad)\w*|entrega (?:confirmada|marcada|agendada)|combinado)${FINP}`;
  // «Te escribo» solo es el propio mensaje; promete algo cuando lleva un cuándo («mañana te escribo»).
  const cuando = String.raw`(?:luego|despu[eé]s|m[aá]s\s+tarde|ma[ñn]ana|esta\s+(?:tarde|noche|semana)|en\s+(?:un\s+rato|breve|cuanto|unos\s+minutos)|pronto|el\s+(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo))`;
  const primera =
    String.raw`(?<!\bno\s)\b${PRON}\s+(?:llam(?:o|amos|ar[eé]|aremos)|escrib(?:imos|ir[eé]|iremos)|contact(?:o|amos|ar[eé]|aremos)|(?:decimos|diremos|digo|dir[eé])\s+algo)${FINP}` +
    String.raw`|(?<!\bno\s)\b${PRON}\s+escribo\s+${cuando}|\b${cuando}\s+${PRON}\s+escribo\b|\bnos\s+(?:pondremos|ponemos)\s+en\s+contacto`;
  // También en subjuntivo y en plural: «para que te escriba», «te llamen». «Te llamas» no cuenta.
  const avisaPersona =
    String.raw`\b${PRON} (?:escribe|escriben|escribir[áa]|escribir[áa]n|escriba|escriban|contacta|contactan|contactar[áa]n?|contacte|contacten|llama|llaman|llamar[áa]n?|llame|llamen)${FINP}` +
    String.raw`|\b(?:te|le|les|os|lo|la) paso con${FINP}|\bhe avisado a${FINP}|\baviso a (?:un|una|mi) compa[ñn]er[oa]s?${FINP}|\bse (?:pondr[áa]n?|pone|ponen) en contacto${FINP}|${primera}` +
    // Portugués: «a equipa vai ligar-te», «vamos escrever-te», «ligo-te depois», «alguém vai contactar-te»,
    // «já avisei a equipa», «passo-te para um colega», «entramos em contacto». Negado não é promessa.
    String.raw`|(?<!\bn[aã]o\s)\b(?:a equipa|a equipe|o colega|um colega|algu[eé]m) vai (?:ligar|escrever|contactar|falar)(?:-te| contigo)?${FINP}` +
    String.raw`|(?<!\bn[aã]o\s)\b(?:vamos|vou) (?:ligar|escrever|contactar)-te${FINP}|(?<!\bn[aã]o\s)\b(?:ligo|escrevo|contacto)-te (?:depois|amanh[aã]|mais tarde|em breve|j[aá])${FINP}` +
    String.raw`|\bj[aá] avisei (?:a equipa|a equipe|um colega|o colega)${FINP}|\bpasso-te para${FINP}|\b(?:entramos|entraremos|entro) em contacto${FINP}`;
  const cancela =
    String.raw`\b(?:he cancelado|he anulado|queda(?:n)? (?:cancelad|anulad)\w*|(?:${nombres}) (?:cancelad|anulad)[oa]s?)${FINP}` +
    String.raw`|\b(?:fica(?:m)? (?:cancelad|anulad)\w*|est[aá] (?:cancelad|anulad)\w*|entrega (?:cancelada|anulada)|j[aá] cancelei)${FINP}`;
  return {
    CONFIRMA: new RegExp(confirma, "i"),
    AVISA_PERSONA: new RegExp(avisaPersona, "i"),
    CANCELA: new RegExp(cancela, "i"),
    PIDE_PERSONA,
    PIDE_BAJA,
    PROMETE_RECORDATORIO: prometeRecordatorio(nombres),
    PIDE_BORRAR_DATOS,
  };
}

const memoriaControles = new WeakMap<Vocabulario, Controles>();

/** Las expresiones de control para un vocabulario; se construyen una vez por objeto. */
export function controles(v: Vocabulario = VOCABULARIO_REFORMAS): Controles {
  let c = memoriaControles.get(v);
  if (!c) {
    c = construirControles(v);
    memoriaControles.set(v, c);
  }
  return c;
}

/** Con el vocabulario de reformas («visita»). Las listas de casos están en lib/guion.test.ts. */
export const PROMETE_RECORDATORIO = controles().PROMETE_RECORDATORIO;

/** Si el cliente pide que no le escriban más. */
export function pideBaja(texto: string): boolean {
  return PIDE_BAJA.test(normalizar(texto));
}

/** Si el cliente pide que borren sus datos (o ejerce su derecho de supresión). */
export function pideBorrarDatos(texto: string): boolean {
  return controles().PIDE_BORRAR_DATOS.test(normalizar(texto));
}

const REGATEA =
  /\b(rebaj\w*|negoci\w*|[uú]ltimo precio|precio final|aceptar[ií]a(n)? menos|bajar(lo)? el precio|bajar(lo)? un poco|me lo (dej|pon|hac)\w* (en|por)|(ofrezco|ofrecer[ií]a|pagar[ií]a) \d)/i;

// Regateio em português: «está caro», «faz desconto», «baixa o preço»… A IA nunca inventa
// desconto: isto passa a conversa a uma pessoa (salvo «negociar: no» explícito na configuração).
const REGATEA_PT =
  /(?<![\p{L}\p{N}])((est[aá]|t[aá]|fica|ficou|muito|bem) caro|faz(er)?( um| algum)? desconto|tem desconto|desconto\?|baixa(r)? (o |um pouco o )?pre[cç]o|baixar um pouco|[uú]ltimo pre[cç]o|pre[cç]o final|aceita(s)? menos|consegue(s)? baixar|d[aá] para baixar|reduz(ir)? (o )?pre[cç]o|mais barato|ofere[cç]o \d|pago \d)/giu;

/** Se o cliente regateia em português, sem contar o negado («não está caro» não é regateio). */
export function regateaPt(texto: string): boolean {
  for (const m of texto.matchAll(REGATEA_PT)) {
    // Só o «caro» negado não é regateio («não está caro»); «não dá mais barato?» é um pedido.
    if (/caro/i.test(m[0])) {
      const antes = texto.slice(0, m.index).split(/[.,;:!?¿¡]/).pop() ?? "";
      if (/\b(n[aã]o|nem|nunca)\b(\s+\S+){0,2}\s*$/i.test(antes)) continue;
    }
    return true;
  }
  return false;
}

function seccionPersona(instrucciones: string): string {
  return instrucciones.match(/^##\s*(?:pasar a una persona|passar a uma pessoa)[^\n]*\n([\s\S]*?)(?=^##\s|$(?![\s\S]))/im)?.[1] ?? "";
}

export interface OpcionesPase { negociar?: TriEstado; pasarSiempre?: ReglaPase[]; excepciones?: string[]; moneda?: Moneda; vocabulario?: Vocabulario }

/** Una frase como palabra o frase entera, sin mayúsculas ni acentos: «recla» no coincide con «reclamación». */
function fraseEntera(frase: string): RegExp {
  return new RegExp(String.raw`(?<![\p{L}\p{N}])${escapar(frase)}(?![\p{L}\p{N}])`, "gu");
}

// «no me duele mucho», «sin dolor fuerte», «ni sangra ni nada»: la frase va negada en su oración.
const NEGADA = /\b(no|nada|ni|sin)\b(\s+\S+){0,2}\s*$/;

/** Si alguna aparición de la frase en el texto (ya normalizado) no va negada en su oración. */
function apareceSinNegar(texto: string, frase: string): boolean {
  for (const m of texto.matchAll(fraseEntera(frase))) {
    const oracion = texto.slice(0, m.index).split(/[.,;:!?¿¡]/).pop() ?? "";
    if (!NEGADA.test(oracion)) return true;
  }
  return false;
}

/** Si el cliente propone otra cifra o regatea. */
function regatea(textoCliente: string, instrucciones: string, moneda?: Moneda): boolean {
  const precios = new Set(importesCitados(instrucciones, moneda));
  const otraCifra = importesCitados(textoCliente, moneda).some((i) => !precios.has(i));
  return REGATEA.test(textoCliente) || regateaPt(textoCliente) || (otraCifra && /\b(por|en|pago|pagar\w*|ofrezco|ofrec\w*|ofere[cç]o)\b/i.test(textoCliente));
}

/**
 * Lo que el código no deja al criterio del modelo: si el cliente pide claramente una persona, si
 * escribe una de las frases de «Pásamelo siempre si escribe…» (o de otra regla de pase), o si
 * propone otra cifra y negociar va a una persona. La primera que se cumple gana.
 */
export function paseObligado(texto: string, instrucciones: string, o: OpcionesPase = {}): { motivo: string; respuesta?: string } | null {
  if (PIDE_PERSONA.test(texto)) return { motivo: "Pide hablar con una persona" };
  const reglas = o.pasarSiempre ?? [];
  if (reglas.length > 0) {
    let limpio = normalizar(texto);
    for (const excepcion of o.excepciones ?? []) {
      const e = normalizar(excepcion);
      if (e) limpio = limpio.replace(fraseEntera(e), " ");
    }
    for (const regla of reglas) {
      for (const frase of regla.frases ?? []) {
        const f = normalizar(frase);
        if (!f || !apareceSinNegar(limpio, f)) continue;
        const pase: { motivo: string; respuesta?: string } = { motivo: regla.motivo || `Ha escrito «${frase}»` };
        if (regla.respuesta) pase.respuesta = regla.respuesta;
        return pase;
      }
    }
  }
  const negociar = o.negociar ?? "auto";
  if (negociar !== "no" && regateaPt(texto)) return { motivo: "Quer negociar o preço (regateio)" };
  const toca = negociar === "si" || (negociar === "auto" && /negoci/i.test(seccionPersona(instrucciones)));
  if (toca && regatea(texto, instrucciones, o.moneda)) return { motivo: "Quiere negociar el precio" };
  return null;
}

/** El motivo del pase obligado, o null. */
export function motivoParaPersona(textoCliente: string, instrucciones: string, o?: OpcionesPase): string | null {
  return paseObligado(textoCliente, instrucciones, o)?.motivo ?? null;
}

// ---- Importes ----

const IMPORTE_EUR = /(\d{1,3}(?:[.\s  ]\d{3})+|\d+)(?:,\d+)?\s*(mil|k)?\s*(?:€|euros?\b|eur\b)/gi;
// Grupos de miles con «.», «,» o espacios; los decimales (1 o 2 cifras) se descartan; «mil» y «k» multiplican.
const NUMERO = String.raw`(?<!\d|\d[.,])(\d{1,3}(?:[.,\s  ]\d{3})+|\d+)(?:[.,]\d{1,2}(?!\d))?(?:\s*(mil|k)(?![\p{L}\p{N}]))?`;

interface Coincidencia { inicio: number; fin: number; valor: number }

function coincidencias(texto: string, re: RegExp, numero = 1, mil = 2): Coincidencia[] {
  return [...texto.matchAll(re)].map((m) => ({
    inicio: m.index,
    fin: m.index + m[0].length,
    valor: Number(m[numero].replace(/\D/g, "")) * (m[mil] ? 1000 : 1),
  }));
}

/** Las formas propias de una moneda que no es el euro: sus símbolos y sus palabras. */
function formasMoneda(moneda: Moneda): RegExp[] {
  const datos = MONEDAS[moneda];
  const res: RegExp[] = [];
  for (const simbolo of datos.simbolos) {
    if (/^[A-Z]$/.test(simbolo)) {
      // «Q500», «L1,200»: solo pegado a las cifras y en mayúscula («la Q de Quetzaltenango 2» no es un importe).
      res.push(new RegExp(String.raw`(?<![\p{L}\p{N}])${escapar(simbolo)}(?=\d)${NUMERO}`, "gu"));
      continue;
    }
    const s = escapar(simbolo);
    const antes = /^\p{L}/u.test(simbolo) ? String.raw`(?<![\p{L}\p{N}])` : "";
    const despues = /\p{L}$/u.test(simbolo) ? String.raw`(?![\p{L}])` : "";
    res.push(new RegExp(String.raw`${antes}${s}\s?${NUMERO}`, "giu")); //   «$20,000», «MX$ 15.500», «S/ 1,500»
    res.push(new RegExp(String.raw`${NUMERO}\s?${s}${despues}`, "giu")); // «20.000 $», «3.000 Bs.»
  }
  const palabras = datos.palabras.map(escapar).join("|");
  res.push(new RegExp(String.raw`${NUMERO}\s*(?:${palabras})(?![\p{L}\p{N}])`, "giu")); // «20 mil pesos», «1.500 soles»
  return res;
}

/**
 * Importes como número entero. En euros, como siempre: «465.000 €», «400 mil euros», «1.200,50€».
 * En otra moneda, además sus símbolos y sus palabras; lo que se solapa cuenta una vez.
 */
export function importesCitados(texto: string, moneda: Moneda = "EUR"): number[] {
  const euros = coincidencias(texto, IMPORTE_EUR);
  if (moneda === "EUR") return euros.map((c) => c.valor);
  const todas = [...euros, ...formasMoneda(moneda).flatMap((re) => coincidencias(texto, re))].sort(
    (a, b) => a.inicio - b.inicio || b.fin - a.fin,
  );
  const elegidas: Coincidencia[] = [];
  for (const c of todas) {
    const anterior = elegidas[elegidas.length - 1];
    if (anterior && c.inicio < anterior.fin) continue;
    elegidas.push(c);
  }
  return elegidas.map((c) => c.valor);
}

function porcentajesCitados(texto: string): number[] {
  return [...texto.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:%|por ?ciento)/gi)].map((m) => Number(m[1].replace(",", ".")));
}

const INFORMACION = "Información que puedes dar tal cual";

/** Frases largas de las instrucciones copiadas tal cual en la respuesta. */
function copiaInstrucciones(texto: string, instrucciones: string): boolean {
  const respuesta = normalizar(texto);
  return instrucciones
    .split(/\r?\n|(?<=[.:])\s/)
    .map((frase) => normalizar(frase.replace(/^[#\-*\d.|\s]+/, "")))
    .some((frase) => frase.length >= 45 && respuesta.includes(frase));
}

export function horasCitadas(texto: string): string[] {
  const horas = new Set<string>();
  for (const m of texto.matchAll(/\b(\d{1,2})[:.](\d{2})\b/g)) {
    if (Number(m[1]) < 24 && Number(m[2]) < 60) horas.add(`${m[1].padStart(2, "0")}:${m[2]}`);
  }
  for (const m of texto.matchAll(/\ba las (\d{1,2})\b(?![:.]\d)/gi)) {
    if (Number(m[1]) < 24) horas.add(`${m[1].padStart(2, "0")}:00`);
  }
  return [...horas];
}

export interface RevisionRespuesta {
  texto: string;
  /** Los huecos ofrecidos más la visita ya reservada. */
  validas: Hueco[];
  reservo: boolean;
  pasoAPersona: boolean;
  cancelo?: boolean;
  visita?: Hueco;
  /** Lo último que ha escrito el cliente: puede citar una hora para decir que no está libre. */
  textoCliente?: string;
  /** Todo lo que ha escrito el cliente: puede haber dado una cifra hace varios mensajes. */
  historialCliente?: string;
  /** agente.md: de ahí salen los precios que se pueden dar y las frases que no deben salir copiadas. */
  instrucciones?: string;
  /** Cuerpo de «Información que puedes dar tal cual». Sin valor, sale de las instrucciones. */
  informacion?: string;
  /** Toda la rejilla, cuando ver_huecos o reservar_visita devolvieron una nota en este intento. */
  horasExtra?: string[];
  /** Importes calculados por el código en este intento (entregas): precio, tasa y total. */
  importesExtra?: number[];
  moneda?: Moneda;
  vocabulario?: Vocabulario;
  /** Com o lembrete de entrega ligado, prometer o lembrete é verdade: o agendador envia-o. */
  permiteLembrete?: boolean;
}

/** Red de seguridad por si el modelo se sale del guion. Devuelve el problema o null. */
export function revisarRespuesta(r: RevisionRespuesta): string | null {
  const v = r.vocabulario ?? VOCABULARIO_REFORMAS;
  const c = controles(v);
  const fc = formas(v.cita);
  const instrucciones = r.instrucciones ?? "";
  // 1. Lo interno. Las frases de «Información que puedes dar tal cual» sí se pueden repetir tal cual.
  if (INTERNO.test(r.texto) || (r.instrucciones && copiaInstrucciones(r.texto, sinSeccion(r.instrucciones, INFORMACION)))) {
    return "Has citado tus instrucciones o tus herramientas. Eso es interno y no se cuenta: contesta como lo haría alguien del equipo, sin explicar cómo funcionas por dentro.";
  }
  // 2. Importes que no salen de las instrucciones ni del cliente.
  const delCliente = `${r.textoCliente ?? ""} ${r.historialCliente ?? ""}`;
  const importesValidos = new Set([
    ...importesCitados(instrucciones, r.moneda),
    ...importesCitados(delCliente, r.moneda),
    ...(r.importesExtra ?? []),
  ]);
  const importe = importesCitados(r.texto, r.moneda).find((i) => !importesValidos.has(i));
  if (importe !== undefined) {
    const cifra = !r.moneda || r.moneda === "EUR" ? `${importe} €` : formatoImporte(importe, r.moneda);
    return `Has dado una cifra (${cifra}) que no está en tus instrucciones ni la ha dicho el cliente. No inventes precios, rebajas ni ${v.importe.plural}.`;
  }
  // 3. Porcentajes.
  const porcentajesValidos = new Set([...porcentajesCitados(instrucciones), ...porcentajesCitados(delCliente)]);
  const porcentaje = porcentajesCitados(r.texto).find((p) => !porcentajesValidos.has(p));
  if (porcentaje !== undefined) {
    return `Has hablado de un ${porcentaje} % que nadie ha dicho. No ofrezcas descuentos ni condiciones: eso no lo decides tú.`;
  }
  // 4. Horas inventadas.
  const informacion = r.informacion ?? seccionDe(instrucciones, INFORMACION);
  const horasValidas = new Set([
    ...r.validas.map((h) => h.id.split("T")[1]),
    ...(r.visita ? [r.visita.id.split("T")[1]] : []),
    ...horasCitadas(r.textoCliente ?? ""),
    ...horasCitadas(informacion),
    ...(r.horasExtra ?? []),
  ]);
  const citadas = horasCitadas(r.texto);
  const inventada = citadas.find((h) => !horasValidas.has(h));
  if (inventada) {
    return `Has citado las ${inventada}, y esa hora no salió de ver_huecos. Ofrece solo los huecos que te devuelve la herramienta.`;
  }
  // 5. Confirmar sin reservar.
  const yaEstaba = r.visita ? citadas.includes(r.visita.id.split("T")[1]) : false;
  if (citadas.length > 0 && c.CONFIRMA.test(r.texto) && !r.reservo && !yaEstaba) {
    return `Has confirmado ${fc.un} ${v.cita.singular} sin usar reservar_visita. Si el cliente ha elegido hueco, usa la herramienta antes de confirmar; si no, vuelve a ofrecerle los huecos.`;
  }
  // 6. Prometer un aviso que nadie va a enviar, haya reservado o pasado a una persona o no.
  if (!r.permiteLembrete && c.PROMETE_RECORDATORIO.test(r.texto)) {
    return "Has prometido un aviso para más adelante y nadie lo va a enviar. No prometas recordatorios ni mensajes: si necesita cambiar algo, que escriba por aquí.";
  }
  // 7. Prometer que alguien le escribe sin pasarlo a una persona.
  if (c.AVISA_PERSONA.test(r.texto) && !r.pasoAPersona) {
    return "Has dicho que alguien del equipo le va a escribir sin usar pasar_a_persona, y así no se avisa a nadie. Usa la herramienta si toca pasarlo a una persona; si no, no lo prometas.";
  }
  // 8. Decir que queda anulada sin anularla.
  if (c.CANCELA.test(r.texto) && !r.cancelo && !r.reservo) {
    return `Has dicho que ${fc.el} ${v.cita.singular} queda ${fc.adj("cancelad")} sin usar cancelar_visita, así que sigue en la agenda. Si quiere otra hora, ofrece huecos y usa reservar_visita; si solo quiere anular${fc.lo}, usa cancelar_visita.`;
  }
  return null;
}

// ---- Presentación ----

/** Si ningún mensaje del asistente se ha presentado aún: con la frase de presentación o como «asistente virtual». */
export function necesitaPresentacion(mensajes: Mensaje[], frase = ""): boolean {
  const propia = normalizar(frase);
  return !mensajes.some((m) => m.de === "agente" && (diceAsistenteVirtual(m.texto) || (!!propia && normalizar(m.texto).includes(propia))));
}

// También los saludos en portugués (Angola): «Olá», «Oi», «Bom dia», «Boa tarde», «Boa noite».
const SALUDO = /^\s*¡?\s*(?:hola|buenas(?:\s+(?:tardes|noches))?|buenos\s+d[ií]as|ol[áa]|oi|bom\s+dia|boa\s+(?:tarde|noite))(?![\p{L}])[^.!?¿¡]*[.!?]?/iu;

const minuscula = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
/** La primera letra en mayúscula, también detrás de un «¿» o un «¡» de apertura. */
const mayuscula = (s: string): string => s.replace(/^([¿¡]*\s*)(\S)/u, (_, signos: string, letra: string) => signos + letra.toUpperCase());

/**
 * La presentación en la primera respuesta: tras el saludo si lo hay, si no, delante. Si el texto ya
 * dice «asistente virtual» o no hay frase, sale igual.
 */
export function conPresentacion(texto: string, frase: string): string {
  const presentacion = frase.trim();
  if (!presentacion || diceAsistenteVirtual(texto) || normalizar(texto).includes(normalizar(presentacion))) return texto;
  const m = SALUDO.exec(texto);
  if (!m) return [presentacion, mayuscula(texto.trim())].filter(Boolean).join(" ");
  const saludo = m[0].trim();
  const resto = mayuscula(texto.slice(m[0].length).trim());
  // Si la presentación ya saluda («Olá! Sou o Isaías…»), su saludo sustituye al de la respuesta.
  if (SALUDO.test(presentacion)) return [presentacion, resto].filter(Boolean).join(" ");
  const final = saludo.charAt(saludo.length - 1);
  const cabeza = /[.!?]/.test(final)
    ? `${saludo} ${presentacion}`
    : final === ","
      ? `${saludo} ${minuscula(presentacion)}`
      : `${saludo}, ${minuscula(presentacion)}`;
  return [cabeza, resto].filter(Boolean).join(" ");
}

// ---- Secciones de las instrucciones ----

const TITULO_SECCION = /^##(?!#)\s*(.+?)\s*$/;

/** Dónde empieza la sección «## <nombre>…» y dónde acaba su cuerpo (la siguiente «# » o «## »). */
function localizarSeccion(lineas: string[], nombre: string): { titulo: number; fin: number } | null {
  const buscado = normalizar(nombre);
  const titulo = lineas.findIndex((l) => {
    const m = l.match(TITULO_SECCION);
    return m !== null && normalizar(m[1]).startsWith(buscado);
  });
  if (titulo < 0) return null;
  let fin = titulo + 1;
  while (fin < lineas.length && !/^#{1,2} /.test(lineas[fin])) fin++;
  return { titulo, fin };
}

/** El cuerpo de la sección «## <nombre>…», sin mayúsculas ni acentos en la búsqueda. Sin sección, "". */
export function seccionDe(instrucciones: string, nombre: string): string {
  const lineas = instrucciones.split("\n");
  const s = localizarSeccion(lineas, nombre);
  return s ? lineas.slice(s.titulo + 1, s.fin).join("\n").trim() : "";
}

/** Las instrucciones sin esa sección. */
export function sinSeccion(instrucciones: string, nombre: string): string {
  const lineas = instrucciones.split("\n");
  const s = localizarSeccion(lineas, nombre);
  if (!s) return instrucciones;
  const resto = [...lineas.slice(0, s.titulo), ...lineas.slice(s.fin)].join("\n");
  if (s.fin < lineas.length) return resto;
  return resto.trimEnd() + (instrucciones.endsWith("\n") ? "\n" : "");
}

/**
 * Sustituye el cuerpo de la sección «## <nombre>…» y deja una línea en blanco antes del siguiente
 * título; el resto del texto, byte a byte. Si no existe, la añade al final.
 */
export function conSeccion(instrucciones: string, nombre: string, cuerpo: string): string {
  const texto = cuerpo.trimEnd();
  const lineas = instrucciones.split("\n");
  const s = localizarSeccion(lineas, nombre);
  if (!s) return `${instrucciones.trimEnd()}\n\n## ${nombre}\n${texto}\n`;
  const antes = lineas.slice(0, s.titulo + 1);
  if (s.fin < lineas.length) return [...antes, texto, "", ...lineas.slice(s.fin)].join("\n");
  return `${[...antes, texto].join("\n")}\n`;
}
