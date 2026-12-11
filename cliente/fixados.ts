"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { Mensaje } from "@/lib/tipos";

// Lo fijado en el CRM (como en el WhatsApp): las conversaciones que van arriba de la lista y el
// mensaje fijado de cada conversación. Y la respuesta que se está escribiendo (el mensaje citado).

interface Estado {
  conversas: Record<string, number>;
  mensagens: Record<string, string>;
}

let estado: Estado = { conversas: {}, mensagens: {} };
let respondendo: { leadId: string; mensagem: Mensaje } | null = null;
const oyentes = new Set<() => void>();
const avisar = () => {
  for (const o of oyentes) o();
};
const suscribir = (o: () => void) => {
  oyentes.add(o);
  return () => oyentes.delete(o);
};

let pedido: Promise<void> | null = null;

/** Vuelve a leer lo fijado del servidor. */
export function recarregarFixados(): Promise<void> {
  pedido ??= fetch("/api/mensagens?fixados=1", { cache: "no-store" })
    .then((r) => r.json() as Promise<Partial<Estado>>)
    .then((r) => {
      estado = { conversas: r.conversas ?? {}, mensagens: r.mensagens ?? {} };
      avisar();
    })
    .catch(() => undefined)
    .finally(() => {
      pedido = null;
    });
  return pedido;
}

const VAZIO: Estado = { conversas: {}, mensagens: {} };

/** Lo fijado; `chave` (por ejemplo, la versión de los datos) hace que se vuelva a leer al cambiar. */
export function useFixados(chave?: unknown): Estado {
  useEffect(() => {
    void recarregarFixados();
  }, [chave]);
  return useSyncExternalStore(
    suscribir,
    () => estado,
    () => VAZIO,
  );
}

export function responderA(leadId: string, mensagem: Mensaje | null): void {
  respondendo = mensagem ? { leadId, mensagem } : null;
  avisar();
}

/** El mensaje al que se está respondiendo en esta conversación, si hay. */
export function useRespondendo(leadId: string): Mensaje | null {
  const r = useSyncExternalStore(
    suscribir,
    () => respondendo,
    () => null,
  );
  return r && r.leadId === leadId ? r.mensagem : null;
}

// Um texto para pôr na caixa de escrever (editar e reenviar uma mensagem).
let rascunho: { leadId: string; texto: string; n: number } | null = null;

export function porNaCaixa(leadId: string, texto: string): void {
  rascunho = { leadId, texto, n: (rascunho?.n ?? 0) + 1 };
  avisar();
}

/** O último texto mandado para a caixa desta conversa (muda `n` a cada vez). */
export function useRascunho(leadId: string): { texto: string; n: number } | null {
  const r = useSyncExternalStore(
    suscribir,
    () => rascunho,
    () => null,
  );
  return r && r.leadId === leadId ? r : null;
}
