"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

// Tema claro o escuro del panel. Se guarda en este aparato (localStorage «tema»); app/layout.tsx lo
// aplica antes de pintar la página.

export function BotaoTema({ grande }: { grande?: boolean }) {
  const [escuro, setEscuro] = useState(false);
  useEffect(() => setEscuro(document.documentElement.classList.contains("escuro")), []);
  const trocar = () => {
    const novo = !escuro;
    document.documentElement.classList.toggle("escuro", novo);
    try {
      localStorage.setItem("tema", novo ? "escuro" : "claro");
    } catch {
      // Sin almacenamiento: vale solo hasta recargar.
    }
    setEscuro(novo);
  };
  const Icone = escuro ? Sun : Moon;
  return (
    <button
      type="button"
      onClick={trocar}
      className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 text-left text-white/65 transition-colors duration-150 ease-out hover:bg-white/5 hover:text-white ${grande ? "min-h-12 py-2 text-[15px] leading-5" : "min-h-9 py-1.5 text-[13px] leading-5"}`}
    >
      <Icone aria-hidden className={`${grande ? "size-[17px]" : "size-4"} shrink-0`} strokeWidth={1.75} />
      {escuro ? "Tema claro" : "Tema escuro"}
    </button>
  );
}
