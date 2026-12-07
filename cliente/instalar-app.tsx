"use client";

import { Download, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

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

/** La misma página, abierta en la app de Chrome (Android). */
function abrirNoChrome() {
  const { host, pathname, search } = window.location;
  window.location.href = `intent://${host}${pathname}${search}#Intent;scheme=https;package=com.android.chrome;end`;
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

/** Lo que pasa al tocar «Instalar»: la instalación de verdad si Chrome la ofrece; si no, la ayuda. */
function useBotao() {
  const i = useInstalar();
  const [ajuda, setAjuda] = useState(false);
  const mostrar = !i.ja && (i.pode || i.nav !== "computador");
  const tocar = async () => {
    if (await i.instalar()) return;
    if (i.nav === "dentro-de-app" || i.nav === "outro") return abrirNoChrome();
    setAjuda(true);
  };
  return { mostrar, tocar, ajuda, fecharAjuda: () => setAjuda(false), nav: i.nav };
}

function Ajuda({ nav, fechar }: { nav: Navegador; fechar: () => void }) {
  return (
    <div role="dialog" aria-modal="true" aria-label="Instalar a app" className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center" onClick={fechar}>
      <div className="w-full max-w-[420px] rounded-[16px] bg-white p-5 text-tinta" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <p className="text-[17px] font-medium">Instalar a app</p>
          <button type="button" aria-label="Fechar" onClick={fechar} className="-mt-1 -mr-1 cursor-pointer rounded-[8px] p-1.5 text-secundario">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        {nav === "iphone" ? (
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-[15px] leading-6">
            <li>No Safari, toca no botão Partilhar (o quadrado com a seta para cima).</li>
            <li>Escolhe «Adicionar ao ecrã principal».</li>
          </ol>
        ) : (
          <>
            <p className="mt-2 text-[14px] text-secundario">O Chrome ainda não deixou instalar com um toque. Faz assim, é só uma vez:</p>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-[15px] leading-6">
              <li>Toca nos <b>três pontinhos (⋮)</b> no canto de cima, à direita do endereço.</li>
              <li>
                Procura <b>«Adicionar ao ecrã principal»</b> (ou «Instalar app»). Pode ser preciso deslizar o menu para baixo.
              </li>
              <li>Toca em <b>«Instalar»</b> ou <b>«Adicionar»</b>.</li>
            </ol>
            <p className="mt-3 text-[13px] text-secundario">Ou espera uns 30 segundos a usar a página e toca outra vez no botão: o Chrome costuma deixar instalar diretamente.</p>
          </>
        )}
        <button type="button" onClick={fechar} className="mt-4 w-full cursor-pointer rounded-[10px] bg-tinta py-3 text-[15px] font-medium text-white">
          Percebi
        </button>
      </div>
    </div>
  );
}

/** En el menú oscuro del panel. */
export function BotaoInstalarPainel({ grande }: { grande?: boolean }) {
  const b = useBotao();
  if (!b.mostrar) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => void b.tocar()}
        className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 text-left text-white/65 transition-colors duration-150 ease-out hover:bg-white/5 hover:text-white ${grande ? "min-h-12 py-2 text-[15px] leading-5" : "min-h-9 py-1.5 text-[13px] leading-5"}`}
      >
        <Download aria-hidden className={`${grande ? "size-[17px]" : "size-4"} shrink-0 text-atencion`} strokeWidth={1.75} />
        Instalar a app
      </button>
      {b.ajuda && <Ajuda nav={b.nav} fechar={b.fecharAjuda} />}
    </>
  );
}

/** En la página del entregador, arriba. */
export function CartaoInstalarEntregador() {
  const b = useBotao();
  if (!b.mostrar) return null;
  return (
    <div className="mx-4 mt-3">
      <button
        type="button"
        onClick={() => void b.tocar()}
        className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-[12px] bg-tinta px-4 py-3.5 text-[16px] font-medium text-white"
      >
        <Download className="size-5" aria-hidden />
        Instalar a app das entregas
      </button>
      {b.ajuda && <Ajuda nav={b.nav} fechar={b.fecharAjuda} />}
    </div>
  );
}
