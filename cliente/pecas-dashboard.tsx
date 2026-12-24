"use client";

import { ChevronDown, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

// As peças visuais comuns: o número que sobe, o cartão com ícone e o painel com título.

// ---- Peças do dashboard ----

/** O número sobe até ao valor quando aparece ou muda. */
export function Contador({ valor, formato }: { valor: number; formato?: (n: number) => string }) {
  const [mostrado, setMostrado] = useState(valor);
  const anterior = useRef(0);
  useEffect(() => {
    const de = anterior.current;
    anterior.current = valor;
    if (typeof window === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || de === valor) {
      setMostrado(valor);
      return;
    }
    let raf = 0;
    const inicio = performance.now();
    const passo = (t: number) => {
      const p = Math.min(1, (t - inicio) / 700);
      const suave = 1 - Math.pow(1 - p, 3);
      setMostrado(de + (valor - de) * suave);
      if (p < 1) raf = requestAnimationFrame(passo);
    };
    raf = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(raf);
  }, [valor]);
  const n = Number.isInteger(valor) ? Math.round(mostrado) : Math.round(mostrado * 100) / 100;
  return <>{formato ? formato(n) : n.toLocaleString("pt-PT")}</>;
}

export function Kpi({
  icone: Icone,
  titulo,
  valor,
  kz,
  cor,
  atraso = 0,
  destaque,
  minimizavel = false,
  tituloForte = false,
  fundoTintado = false,
}: {
  icone: LucideIcon;
  titulo: string;
  valor: number | string;
  kz?: (n: number) => string;
  cor: string;
  atraso?: number;
  destaque?: "ok" | "mal";
  /** Cartões do dinheiro: setinha para minimizar (fica nome + valor). Só visual. */
  minimizavel?: boolean;
  /** Fragmentos do Saldo de caixa: título forte e legível nos dois temas. */
  tituloForte?: boolean;
  /** Fragmentos do Saldo de caixa: fundo tintado com a cor do indicador, nunca branco puro. */
  fundoTintado?: boolean;
}) {
  const [minimizado, setMinimizado] = useState(false);
  return (
    <div
      className={`dash-entra group rounded-[16px] border px-4 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:-translate-y-0.5 hover:shadow-[0_8px_20px_rgba(0,0,0,0.08)] ${fundoTintado ? "text-tinta" : "border-linea bg-white"}`}
      style={{
        animationDelay: `${atraso}ms`,
        ...(fundoTintado
          ? { background: `color-mix(in oklab, ${cor} 13%, #ffffff)`, borderColor: `color-mix(in oklab, ${cor} 38%, #ffffff)` }
          : {}),
      }}
    >
      <div className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-[10px]" style={{ background: `color-mix(in oklab, ${cor} 16%, transparent)`, color: cor }}>
          <Icone className="size-4" aria-hidden />
        </span>
        <p className={`text-[13px] ${tituloForte ? "font-semibold text-tinta" : "text-secundario"}`}>{titulo}</p>
        {minimizavel && (
          <button
            type="button"
            aria-expanded={!minimizado}
            aria-label={minimizado ? `Maximizar ${titulo}` : `Minimizar ${titulo}`}
            onClick={() => setMinimizado(!minimizado)}
            className="ml-auto cursor-pointer rounded-full p-1 hover:bg-lienzo"
          >
            <ChevronDown aria-hidden className={`size-5 text-secundario transition-transform ${minimizado ? "" : "rotate-180"}`} />
          </button>
        )}
      </div>
      <p className={`mt-2 text-[22px] leading-7 font-semibold tabular-nums ${destaque === "mal" ? "text-error-texto" : destaque === "ok" ? "text-ok-texto" : ""}`}>
        {typeof valor === "number" ? <Contador valor={valor} formato={kz} /> : valor}
      </p>
    </div>
  );
}

/** Um cartão com título para um gráfico. */
export function Painel({ titulo, atraso = 0, children, acao }: { titulo: string; atraso?: number; children: React.ReactNode; acao?: React.ReactNode }) {
  return (
    <div className="dash-entra flex flex-col gap-3 rounded-[16px] border border-linea bg-white px-4 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]" style={{ animationDelay: `${atraso}ms` }}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[15px] font-semibold">{titulo}</p>
        {acao}
      </div>
      {children}
    </div>
  );
}


// A cor dos gráficos (a do «Do anúncio à venda»): do azul ao verde.
export const GRADIENTE = "linear-gradient(135deg, #3b82f6, #2f9e6e)";
export const GRADIENTE_H = "linear-gradient(90deg, #3b82f6, #2f9e6e)";
export const GRADIENTE_V = "linear-gradient(180deg, #3b82f6, #2f9e6e)";
