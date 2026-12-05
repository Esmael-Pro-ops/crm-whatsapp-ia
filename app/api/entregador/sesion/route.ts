import { leerEntregadores } from "@/lib/bd";
import { ipDeCabecera } from "@/lib/freno";
import { comprobarClave, intentoLogin, olvidarIntentos } from "@/lib/sesion";
import { cabeceraCookieEntregador, cookieEntregadorCaducada, firmarSesionEntregador, normalizarCodigoEntregador } from "@/lib/sesion-entregador";

// El entregador entra con su código (5 intentos por IP cada 10 minutos) y sale.

export const dynamic = "force-dynamic";

const ERRO = "Código errado ou demasiadas tentativas. Espera uns minutos.";

export async function POST(request: Request) {
  const ip = `entregador:${ipDeCabecera(request.headers.get("x-forwarded-for")) ?? "sin-ip"}`;
  if (!intentoLogin(ip, Date.now()).permitido) return Response.json({ ok: false, error: ERRO }, { status: 429 });
  const c = (await request.json().catch(() => null)) as { codigo?: unknown } | null;
  const codigo = typeof c?.codigo === "string" ? normalizarCodigoEntregador(c.codigo) : "";
  if (!codigo || codigo.length > 32) return Response.json({ ok: false, error: ERRO }, { status: 401 });
  for (const e of await leerEntregadores()) {
    if (await comprobarClave(codigo, e.hash)) {
      olvidarIntentos(ip);
      let cookie: string;
      try {
        cookie = cabeceraCookieEntregador(firmarSesionEntregador(e, Date.now()));
      } catch {
        return Response.json({ ok: false, error: "O CRM não está em modo servidor: o entregador só entra pelo endereço do servidor." }, { status: 503 });
      }
      return Response.json({ ok: true, nombre: e.nombre }, { headers: { "Set-Cookie": cookie, "Cache-Control": "no-store" } });
    }
  }
  return Response.json({ ok: false, error: ERRO }, { status: 401 });
}

export async function DELETE() {
  return Response.json({ ok: true }, { headers: { "Set-Cookie": cookieEntregadorCaducada(), "Cache-Control": "no-store" } });
}
