"use client";

import { Bell, BellOff, BellRing } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

// «Avisos no telemóvel»: regista o service worker, pede licença ao navegador e guarda a inscrição no
// servidor. Serve ao painel (`/api/push`) e ao entregador (`/api/entregador/push`).

type Estado = "carregando" | "sem-suporte" | "iphone-instalar" | "bloqueado" | "inativo" | "ativo" | "a-ativar";

function chaveParaBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const bruto = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(new ArrayBuffer(bruto.length));
  for (let i = 0; i < bruto.length; i++) bytes[i] = bruto.charCodeAt(i);
  return bytes;
}

function eIphoneSemInstalar(): boolean {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const instalado = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  return ios && !instalado;
}

async function registo(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  return navigator.serviceWorker.ready;
}

export function useAvisosMovil(api: string) {
  const [estado, setEstado] = useState<Estado>("carregando");
  const [erro, setErro] = useState("");

  useEffect(() => {
    let vivo = true;
    (async () => {
      if (!("serviceWorker" in navigator)) return setEstado("sem-suporte");
      const reg = await registo().catch(() => null);
      if (!vivo) return;
      if (!("PushManager" in window) || !("Notification" in window) || !reg) return setEstado(eIphoneSemInstalar() ? "iphone-instalar" : "sem-suporte");
      if (Notification.permission === "denied") return setEstado("bloqueado");
      const sub = await reg.pushManager.getSubscription().catch(() => null);
      if (vivo) setEstado(sub && Notification.permission === "granted" ? "ativo" : "inativo");
    })();
    return () => {
      vivo = false;
    };
  }, []);

  const ativar = useCallback(async () => {
    setErro("");
    setEstado("a-ativar");
    try {
      const permissao = await Notification.requestPermission();
      if (permissao !== "granted") return setEstado(permissao === "denied" ? "bloqueado" : "inativo");
      const reg = await registo();
      const r = await fetch(api, { cache: "no-store" });
      const { clave } = (await r.json()) as { clave?: string };
      if (!r.ok || !clave) throw new Error("O servidor não deu a chave dos avisos");
      const antiga = await reg.pushManager.getSubscription();
      if (antiga) await antiga.unsubscribe().catch(() => undefined);
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveParaBytes(clave) });
      const g = await fetch(api, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
      const corpo = (await g.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!g.ok || !corpo?.ok) throw new Error(corpo?.error ?? `Erro ${g.status}`);
      setEstado("ativo");
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
      setEstado("inativo");
    }
  }, [api]);

  const desativar = useCallback(async () => {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await fetch(api, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => undefined);
      await sub.unsubscribe().catch(() => undefined);
    }
    setEstado("inativo");
  }, [api]);

  return { estado, erro, ativar, desativar };
}

const TEXTOS: Record<Estado, string> = {
  carregando: "Avisos no telemóvel",
  "sem-suporte": "Este navegador não recebe avisos",
  "iphone-instalar": "No iPhone: Partilhar → Adicionar ao ecrã principal, e abre daí",
  bloqueado: "Avisos bloqueados: permite-os nas definições do navegador",
  inativo: "Ativar avisos no telemóvel",
  "a-ativar": "A ativar…",
  ativo: "Avisos ativos neste aparelho",
};

/** Para a barra lateral escura do painel. */
export function BotaoAvisosPainel({ grande }: { grande?: boolean }) {
  const { estado, erro, ativar, desativar } = useAvisosMovil("/api/push");
  const Icone = estado === "ativo" ? BellRing : estado === "bloqueado" || estado === "sem-suporte" ? BellOff : Bell;
  const clicavel = estado === "inativo" || estado === "ativo";
  return (
    <>
      <button
        type="button"
        disabled={!clicavel}
        onClick={() => void (estado === "ativo" ? desativar() : ativar())}
        title={estado === "ativo" ? "Tocar para desligar neste aparelho" : undefined}
        className={`flex w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left text-white/65 transition-colors duration-150 ease-out enabled:cursor-pointer enabled:hover:bg-white/5 enabled:hover:text-white ${grande ? "min-h-12 py-2 text-[15px] leading-5" : "min-h-9 py-1.5 text-[13px] leading-5"}`}
      >
        <Icone aria-hidden className={`${grande ? "size-[17px]" : "size-4"} shrink-0 ${estado === "inativo" ? "text-atencion" : ""}`} strokeWidth={1.75} />
        {TEXTOS[estado]}
      </button>
      {erro && <p className="px-2.5 text-[12px] leading-4 text-error">{erro}</p>}
    </>
  );
}

/** Para a página do entregador. */
export function CartaoAvisosEntregador() {
  const { estado, erro, ativar, desativar } = useAvisosMovil("/api/entregador/push");
  if (estado === "carregando") return null;
  if (estado === "ativo") {
    return (
      <p className="mx-4 mt-3 flex items-center gap-2 text-[13px] text-secundario">
        <BellRing className="size-4 text-ok" aria-hidden />
        Avisos ativos.
        <button type="button" onClick={() => void desativar()} className="cursor-pointer underline">
          Desligar
        </button>
      </p>
    );
  }
  return (
    <div className="mx-4 mt-3 flex flex-col gap-2 rounded-[12px] border border-atencion/40 bg-atencion/10 px-4 py-3">
      <p className="text-[14px]">Liga os avisos para saberes logo quando há uma entrega nova.</p>
      {estado === "inativo" || estado === "a-ativar" ? (
        <button
          type="button"
          disabled={estado === "a-ativar"}
          onClick={() => void ativar()}
          className="flex cursor-pointer items-center justify-center gap-2 rounded-[10px] bg-tinta px-4 py-3 text-[15px] font-medium text-white disabled:opacity-60"
        >
          <Bell className="size-5" aria-hidden />
          {estado === "a-ativar" ? "A ativar…" : "Ativar avisos"}
        </button>
      ) : (
        <p className="text-[13px] text-secundario">{TEXTOS[estado]}</p>
      )}
      {erro && <p className="text-[13px] text-error">{erro}</p>}
    </div>
  );
}
