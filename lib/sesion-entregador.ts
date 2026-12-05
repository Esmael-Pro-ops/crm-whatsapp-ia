// La sesión del entregador: entra con su código en /entregador y solo ve sus entregas. Es otra
// cookie, firmada con el mismo SESION_SECRETO que la del panel, que no abre nada más del CRM.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Entregador } from "./bd";

export const COOKIE_ENTREGADOR = "crm_entregador";
const TREINTA_DIAS_MS = 30 * 24 * 60 * 60 * 1000;

/** Un código de entregador: de 6 a 32 letras o números (se teclea en el móvil). */
export function errorDeCodigoEntregador(codigo: unknown): string | null {
  if (typeof codigo !== "string") return "Escreve o código";
  const c = normalizarCodigoEntregador(codigo);
  if (c.length < 6) return "O código precisa de pelo menos 6 letras ou números";
  if (c.length > 32) return "O código pode ter no máximo 32 letras ou números";
  if (!/^[A-Z0-9]+$/.test(c)) return "Só letras e números";
  return null;
}

export function normalizarCodigoEntregador(codigo: string): string {
  return codigo.trim().replace(/[\s-]+/g, "").toUpperCase();
}

function secreto(): string | null {
  return process.env.SESION_SECRETO || null;
}

function huella(hash: string): string {
  return createHash("sha256").update(hash).digest("hex").slice(0, 16);
}

function firma(payload: string, s: string): Buffer {
  return createHmac("sha256", s).update(payload).digest();
}

/** {e, v, exp} en base64url, un punto y su HMAC. Cambiar o borrar el código invalida la cookie. */
export function firmarSesionEntregador(e: Entregador, ahora: number): string {
  const s = secreto();
  if (!s) throw new Error("Falta SESION_SECRETO");
  const payload = Buffer.from(JSON.stringify({ e: e.id, v: huella(e.hash), exp: ahora + TREINTA_DIAS_MS })).toString("base64url");
  return `${payload}.${firma(payload, s).toString("base64url")}`;
}

/** El entregador de la cookie, si es válida, no ha caducado y su código sigue siendo el mismo. */
export function entregadorDeCookie(valor: string | null | undefined, entregadores: Entregador[], ahora: number): Entregador | null {
  try {
    const s = secreto();
    if (!valor || !s) return null;
    const [payload, recibida, ...resto] = valor.split(".");
    if (!payload || !recibida || resto.length) return null;
    const esperada = firma(payload, s);
    const dada = Buffer.from(recibida, "base64url");
    if (dada.length !== esperada.length || !timingSafeEqual(dada, esperada)) return null;
    const datos = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { e?: unknown; v?: unknown; exp?: unknown };
    if (typeof datos.exp !== "number" || datos.exp <= ahora) return null;
    const e = entregadores.find((x) => x.id === datos.e);
    return e && huella(e.hash) === datos.v ? e : null;
  } catch {
    return null;
  }
}

export function cabeceraCookieEntregador(valor: string): string {
  return `${COOKIE_ENTREGADOR}=${valor}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${TREINTA_DIAS_MS / 1000}`;
}

export function cookieEntregadorCaducada(): string {
  return `${COOKIE_ENTREGADOR}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;
}

/** El valor de una cookie en la cabecera Cookie. */
export function leerCookie(cabecera: string | null, nombre: string): string | null {
  if (!cabecera) return null;
  for (const parte of cabecera.split(";")) {
    const [k, ...v] = parte.trim().split("=");
    if (k === nombre) return v.join("=");
  }
  return null;
}
