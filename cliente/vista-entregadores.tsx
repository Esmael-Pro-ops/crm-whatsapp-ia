"use client";

import { useCallback, useEffect, useState } from "react";

// Aba Entregadores: quem tem acesso ao aplicativo do entregador (/entregador), com o seu código.
// Saiu do fundo da aba Entregas para ter aba própria no menu principal.

async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "content-type": "application/json", ...init?.headers }, cache: "no-store" });
  const cuerpo = (await r.json().catch(() => null)) as (T & { ok?: boolean; error?: string }) | null;
  if (!r.ok || !cuerpo || cuerpo.ok === false) throw new Error(cuerpo?.error ?? `Erro ${r.status}`);
  return cuerpo;
}

function Boton({ children, onClick, tono }: { children: React.ReactNode; onClick: () => unknown; tono?: "ok" | "mal" }) {
  const clase = tono === "ok" ? "border-ok/40 text-ok-texto hover:bg-ok/10" : tono === "mal" ? "border-error/30 text-error hover:bg-error/5" : "border-linea hover:bg-fondo";
  return (
    <button type="button" onClick={() => void onClick()} className={`cursor-pointer rounded-[8px] border bg-white px-3 py-1.5 text-[13px] leading-[18px] ${clase}`}>
      {children}
    </button>
  );
}

export function VistaEntregadores() {
  const [lista, setLista] = useState<{ id: string; nombre: string }[] | null>(null);
  const [nome, setNome] = useState("");
  const [codigo, setCodigo] = useState("");
  const [msg, setMsg] = useState("");
  const endereco = typeof window === "undefined" ? "/entregador" : `${window.location.origin}/entregador`;

  const carregar = useCallback(async () => {
    try {
      const r = await pedir<{ entregadores: { id: string; nombre: string }[] }>("/api/entregas/entregadores");
      setLista(r.entregadores);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const campo = "min-w-0 rounded-[8px] border border-linea px-3 py-1.5 text-[14px]";

  return (
    <section className="flex flex-col gap-4" aria-label="Entregadores">
      <div className="rounded-[12px] border border-linea bg-white">
        <p className="px-4 py-3 text-[15px] font-medium">
          Entregadores {lista && <span className="ml-2 text-[13px] font-normal text-secundario">{lista.length}</span>}
        </p>
        <div className="flex flex-col gap-4 border-t border-linea px-4 py-4">
          <p className="text-[13px] leading-[18px] text-secundario">
            O entregador abre <span className="font-medium text-tinta">{endereco}</span> no telemóvel e entra com o código que lhe deres. Só vê as entregas do dia; não vê o resto do CRM.
          </p>
          {lista && lista.length > 0 && (
            <ul className="flex flex-col gap-2">
              {lista.map((e) => (
                <li key={e.id} className="flex items-center gap-3 text-[14px]">
                  <span className="flex-1">{e.nombre}</span>
                  <Boton
                    tono="mal"
                    onClick={async () => {
                      if (!window.confirm(`Tirar o acesso a ${e.nombre}?`)) return;
                      await pedir(`/api/entregas/entregadores?id=${encodeURIComponent(e.id)}`, { method: "DELETE" }).catch(() => {});
                      await carregar();
                    }}
                  >
                    Tirar acesso
                  </Boton>
                </li>
              ))}
            </ul>
          )}
          <form
            className="flex flex-wrap gap-2"
            onSubmit={async (ev) => {
              ev.preventDefault();
              setMsg("");
              try {
                await pedir("/api/entregas/entregadores", { method: "POST", body: JSON.stringify({ nombre: nome, codigo }) });
                setMsg(`Pronto. Dá ao ${nome} o código ${codigo.toUpperCase()} e o endereço acima.`);
                setNome("");
                setCodigo("");
                await carregar();
              } catch (e) {
                setMsg(e instanceof Error ? e.message : String(e));
              }
            }}
          >
            <input className={`${campo} flex-1`} required placeholder="Nome do entregador" value={nome} onChange={(ev) => setNome(ev.target.value)} />
            <input className={`${campo} flex-1 uppercase`} required placeholder="Código (6 a 32 letras ou números)" value={codigo} onChange={(ev) => setCodigo(ev.target.value)} />
            <button type="submit" className="cursor-pointer rounded-[8px] bg-tinta px-4 py-1.5 text-[14px] font-medium text-white">
              Dar acesso
            </button>
          </form>
          {msg && <p className="text-[13px] text-secundario">{msg}</p>}
        </div>
      </div>
    </section>
  );
}
