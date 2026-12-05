import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";

// Qué IA contesta a los clientes: Claude (lo de siempre) u OpenAI.
// OpenAI se usa si PROVEEDOR_IA=openai, o si no hay clave de Claude pero sí OPENAI_API_KEY.
// El panel sigue guardando «claude-haiku-5-5» / «claude-sonnet-5-5»: con OpenAI se traducen a
// OPENAI_MODELO_RAPIDO / OPENAI_MODELO_CUIDADOSO (o a los de por defecto de abajo).

export type ProveedorIA = "claude" | "openai";

const OPENAI_RAPIDO_POR_DEFECTO = "gpt-4.1-mini";
const OPENAI_CUIDADOSO_POR_DEFECTO = "gpt-4.1";

export function proveedorIA(): ProveedorIA {
  const elegido = (process.env.PROVEEDOR_IA ?? "").trim().toLowerCase();
  if (elegido === "openai") return "openai";
  if (elegido === "claude" || elegido === "anthropic") return "claude";
  if (!process.env.ANTHROPIC_API_KEY && process.env.OPENAI_API_KEY) return "openai";
  return "claude";
}

/** El nombre del modelo de OpenAI que corresponde a lo elegido en el panel. */
export function modeloOpenAI(idModelo: string): string {
  if (!idModelo.startsWith("claude-")) return idModelo;
  if (idModelo.includes("sonnet") || idModelo.includes("opus")) {
    return process.env.OPENAI_MODELO_CUIDADOSO || OPENAI_CUIDADOSO_POR_DEFECTO;
  }
  return process.env.OPENAI_MODELO_RAPIDO || OPENAI_RAPIDO_POR_DEFECTO;
}

export function modeloDeIA(idModelo: string): LanguageModel {
  return proveedorIA() === "openai" ? openai(modeloOpenAI(idModelo)) : anthropic(idModelo);
}

/** ¿Hay clave para la IA que va a contestar? */
export function hayClaveIA(): boolean {
  return proveedorIA() === "openai" ? !!process.env.OPENAI_API_KEY : !!process.env.ANTHROPIC_API_KEY;
}
