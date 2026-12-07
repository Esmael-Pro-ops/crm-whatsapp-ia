"use client";

import { Download } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { APK_ENTREGAS, APK_PAINEL } from "@/lib/app-android";

// «Instalar a app»: el panel y la página del entregador son apps web (PWA). Un navegador no deja que
// una página se instale sola: en Chrome para Android, el botón usa el aviso de instalación
// (`beforeinstallprompt`), que se guarda aquí al cargar el módulo para no perderlo. Chrome solo lo da
// tras unos segundos de uso; mientras tanto, y en otros navegadores, el botón explica qué tocar o abre
// la misma página en Chrome. Ya instalada (se abre sin barra del navegador), no sale.

interface AvisoInstalar extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let guardado: AvisoInstalar | null = null;
const oyentes = new Set<() => void>();
const avisar = () => oyentes.forEach((f) => f());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    guardado = e as AvisoInstalar;
    avisar();
  });
  window.addEventListener("appinstalled", () => {
    guardado = null;
    avisar();
  });
}

function suscribir(f: () => void) {
  oyentes.add(f);
  return () => void oyentes.delete(f);
}

function instalada(): boolean {
  // Dentro de la app Android (abre el CRM con referrer «android-app://ao.eistore…»): se recuerda.
  try {
    if (document.referrer.startsWith("android-app://ao.eistore")) localStorage.setItem("app-android", "1");
    if (localStorage.getItem("app-android") === "1") return true;
  } catch {
    // Sin almacenamiento, se mira solo cómo se abrió.
  }
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

type Navegador = "chrome" | "dentro-de-app" | "outro" | "iphone" | "computador";

function navegador(): Navegador {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return "iphone";
  if (!/Android/i.test(ua)) return "computador";
  if (/FBAN|FBAV|Instagram|WhatsApp|; wv\)/i.test(ua)) return "dentro-de-app";
  if (/SamsungBrowser|OPR\/|Opera|OPiOS|EdgA|UCBrowser|PHX|Phoenix|MiuiBrowser|HeyTap|YaBrowser|Firefox/i.test(ua)) return "outro";
  return /Chrome\/\d+/.test(ua) ? "chrome" : "outro";
}


function useInstalar() {
  const aviso = useSyncExternalStore(suscribir, () => guardado, () => null);
  const [estado, setEstado] = useState<{ ja: boolean; nav: Navegador }>({ ja: true, nav: "computador" });
  useEffect(() => {
    setEstado({ ja: instalada(), nav: navegador() });
    // Sin el service worker, Chrome no la ofrece para instalar.
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  }, []);
  const instalar = async (): Promise<boolean> => {
    if (!guardado) return false;
    await guardado.prompt();
    await guardado.userChoice.catch(() => null);
    guardado = null;
    avisar();
    return true;
  };
  return { ja: estado.ja, nav: estado.nav, pode: aviso !== null, instalar };
}

/**
 * El botón. En Android descarga la app de verdad (.apk) y enseña qué tocar para instalarla; en el
 * iPhone, cómo añadirla al ecrã; en el ordenador, la instalación de Chrome si la ofrece.
 */
function useBotao(apk: string) {
  const i = useInstalar();
  const [ajuda, setAjuda] = useState(false);
  const android = i.nav === "chrome" || i.nav === "outro" || i.nav === "dentro-de-app";
  const mostrar = !i.ja && (android || i.nav === "iphone" || i.pode);
  const tocar = async () => {
    if (android) {
      window.location.href = apk;
      setAjuda(true);
      return;
    }
    if (await i.instalar()) return;
    setAjuda(true);
  };
  const texto = android ? "Descarregar a app" : "Instalar a app";
  return { mostrar, tocar, ajuda, fecharAjuda: () => setAjuda(false), nav: i.nav, texto, android };
}

/** Por encima de todo: una flecha hacia el menú ⋮ de Chrome y lo que hay que tocar allí. */
function Ajuda({ nav, fechar }: { nav: Navegador; fechar: () => void }) {
  if (nav !== "iphone") {
    return (
      <div role="dialog" aria-modal="true" aria-label="Instalar a app" className="fixed inset-0 z-50 flex items-end bg-black/70 p-4 text-white sm:items-center sm:justify-center" onClick={fechar}>
        <div className="w-full max-w-[420px]" onClick={(e) => e.stopPropagation()}>
          <p className="text-[22px] leading-7 font-medium">A app está a descarregar</p>
          <ol className="mt-3 list-decimal space-y-2 pl-6 text-[17px] leading-6">
            <li>Quando terminar, toca em <b>Abrir</b> (ou no ficheiro, nas notificações).</li>
            <li>
              Se o Android pedir, toca em <b>Definições</b> e ativa <b>«Permitir desta fonte»</b>. Depois volta atrás.
            </li>
            <li>
              Toca em <b>Instalar</b>.
            </li>
          </ol>
          <p className="mt-3 text-[14px] leading-5 text-white/80">Fica um ícone no ecrã do telemóvel. A partir daí, abres sempre por ele.</p>
          <button type="button" onClick={fechar} className="mt-5 w-full cursor-pointer rounded-[12px] bg-white py-3.5 text-[16px] font-medium text-tinta">
            Percebi
          </button>
        </div>
      </div>
    );
  }
  return (
    <div role="dialog" aria-modal="true" aria-label="Adicionar ao ecrã principal" className="fixed inset-0 z-50 bg-black/70 text-white" onClick={fechar}>
      {nav === "iphone" ? (
        <div className="absolute inset-x-4 bottom-24 text-center">
          <p className="text-[20px] leading-7 font-medium">Toca em Partilhar ⬆️ em baixo</p>
          <p className="mt-2 text-[17px] leading-6">e depois em «Adicionar ao ecrã principal»</p>
          <p className="mt-6 text-[40px] leading-none">↓</p>
        </div>
      ) : (
        <>
          <p className="absolute top-1 right-3 text-[44px] leading-none" aria-hidden>
            ↑
          </p>
          <div className="absolute top-16 right-4 left-4 text-right">
            <p className="text-[20px] leading-7 font-medium">1. Toca nos três pontinhos ⋮ aqui em cima</p>
            <p className="mt-3 text-[20px] leading-7 font-medium">2. Toca em «Adicionar ao ecrã principal»</p>
            <p className="mt-3 text-[20px] leading-7 font-medium">3. Toca em «Adicionar»</p>
            <p className="mt-5 text-[15px] leading-5 text-white/80">Fica um ícone no ecrã do telemóvel que abre a app direto.</p>
          </div>
        </>
      )}
      <button type="button" onClick={fechar} className="absolute inset-x-4 bottom-6 cursor-pointer rounded-[12px] bg-white py-3.5 text-[16px] font-medium text-tinta">
        Percebi
      </button>
    </div>
  );
}

/** En el menú oscuro del panel. */
export function BotaoInstalarPainel({ grande }: { grande?: boolean }) {
  const b = useBotao(APK_PAINEL);
  if (!b.mostrar) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => void b.tocar()}
        className={`flex w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left text-white/65 transition-colors duration-150 ease-out enabled:cursor-pointer enabled:hover:bg-white/5 enabled:hover:text-white disabled:opacity-60 ${grande ? "min-h-12 py-2 text-[15px] leading-5" : "min-h-9 py-1.5 text-[13px] leading-5"}`}
      >
        <Download aria-hidden className={`${grande ? "size-[17px]" : "size-4"} shrink-0 text-atencion`} strokeWidth={1.75} />
        {b.texto}
      </button>
      {b.ajuda && <Ajuda nav={b.nav} fechar={b.fecharAjuda} />}
    </>
  );
}

/** En la página del entregador, arriba. */
export function CartaoInstalarEntregador() {
  const b = useBotao(APK_ENTREGAS);
  if (!b.mostrar) return null;
  return (
    <div className="mx-4 mt-3">
      <button
        type="button"
        onClick={() => void b.tocar()}
        className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-[12px] bg-tinta px-4 py-3.5 text-[16px] font-medium text-white disabled:cursor-wait disabled:opacity-60"
      >
        <Download className="size-5" aria-hidden />
        {b.android ? "Descarregar a app das entregas" : "Instalar a app das entregas"}
      </button>
      {b.ajuda && <Ajuda nav={b.nav} fechar={b.fecharAjuda} />}
    </div>
  );
}
