"use client";

import { Download } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

// «Instalar a app»: el panel y la página del entregador son apps web (PWA). En Android, Chrome avisa
// una vez con `beforeinstallprompt`; se guarda aquí, al cargar el módulo, para no perderlo, y el botón
// lo usa. Ya instalada (se abre sola, sin barra del navegador), el botón no sale.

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

function useInstalar() {
  const aviso = useSyncExternalStore(suscribir, () => guardado, () => null);
  const [ja, setJa] = useState(true);
  useEffect(() => {
    setJa(instalada());
    // Sin el service worker, Chrome no la ofrece para instalar.
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  }, []);
  const instalar = async () => {
    if (!guardado) return;
    await guardado.prompt();
    await guardado.userChoice.catch(() => null);
    guardado = null;
    avisar();
  };
  return { instalada: ja, pode: aviso !== null, instalar };
}

/** En el menú oscuro del panel. */
export function BotaoInstalarPainel({ grande }: { grande?: boolean }) {
  const { instalada: ja, pode, instalar } = useInstalar();
  if (ja || !pode) return null;
  return (
    <button
      type="button"
      onClick={() => void instalar()}
      className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 text-left text-white/65 transition-colors duration-150 ease-out hover:bg-white/5 hover:text-white ${grande ? "min-h-12 py-2 text-[15px] leading-5" : "min-h-9 py-1.5 text-[13px] leading-5"}`}
    >
      <Download aria-hidden className={`${grande ? "size-[17px]" : "size-4"} shrink-0 text-atencion`} strokeWidth={1.75} />
      Instalar a app no telemóvel
    </button>
  );
}

/** En la página del entregador. Si Chrome aún no lo ofrece, explica cómo hacerlo desde el menú. */
export function CartaoInstalarEntregador() {
  const { instalada: ja, pode, instalar } = useInstalar();
  if (ja) return null;
  return (
    <div className="mx-4 mt-3 flex flex-col gap-2 rounded-[12px] border border-linea bg-white px-4 py-3">
      <p className="text-[14px]">Instala a app das entregas: abre-se num toque, como as outras apps do telemóvel.</p>
      {pode ? (
        <button
          type="button"
          onClick={() => void instalar()}
          className="flex cursor-pointer items-center justify-center gap-2 rounded-[10px] bg-tinta px-4 py-3 text-[15px] font-medium text-white"
        >
          <Download className="size-5" aria-hidden />
          Instalar a app
        </button>
      ) : (
        <p className="text-[13px] text-secundario">No Chrome: toca nos três pontinhos (⋮) e depois em «Instalar app» ou «Adicionar ao ecrã principal».</p>
      )}
    </div>
  );
}
