"use client";

import { useState } from "react";
import { buscarZona, type Entrega } from "@/lib/entregas";

export interface ZonaOpcao {
  nome: string;
  taxa: number | null;
  alias: string[];
}

/**
 * Trocar o local de uma entrega agendada (painel e app do entregador, o mesmo formulário):
 * local atual pré-preenchido, zona detetada pelo texto ou escolhida à mão — a taxa da zona
 * manda e o novo total aparece antes de guardar. Local vazio não guarda; Cancelar não altera.
 */
export function EditarLocal({
  e,
  zonas,
  kz,
  guardar,
  grande = false,
}: {
  e: Entrega;
  zonas: ZonaOpcao[];
  kz: (n: number) => string;
  guardar: (local: string, zona: string | null) => Promise<void>;
  grande?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const [local, setLocal] = useState(e.local);
  const [zonaEscolhida, setZonaEscolhida] = useState("");
  const [aGuardar, setAGuardar] = useState(false);

  const campo = grande
    ? "rounded-[10px] border border-linea bg-white px-3 py-3 text-[16px] text-tinta"
    : "h-10 rounded-[8px] border border-linea bg-white px-2.5 text-[14px] text-tinta";
  const botao = grande
    ? "cursor-pointer rounded-[10px] px-3 py-3 text-[15px] font-medium"
    : "cursor-pointer rounded-[8px] px-3 py-1.5 text-[13px]";

  if (!aberto) {
    return (
      <div>
        <button
          type="button"
          onClick={() => {
            setLocal(e.localPorConfirmar ? "" : e.local);
            setZonaEscolhida("");
            setAberto(true);
          }}
          className={`${botao} border border-linea hover:bg-lienzo`}
        >
          {e.localPorConfirmar ? "Confirmar local" : "Editar local"}
        </button>
      </div>
    );
  }

  const detetada = buscarZona(local, {
    productos: [],
    zonas: zonas.map((z) => ({ nombre: z.nome, taxa: z.taxa, alias: z.alias })),
    zonaGratisPorDefecto: null,
  });
  const zona = zonaEscolhida ? zonas.find((z) => z.nome === zonaEscolhida) ?? null : detetada ? { nome: detetada.nombre, taxa: detetada.taxa } : null;
  const valido = local.trim().length > 0 && zona !== null && zona.taxa !== null;
  const novoTotal = valido && zona.taxa !== null ? e.subtotal + zona.taxa : null;
  const igual = local.trim() === e.local && !e.localPorConfirmar && zona?.nome === e.zona && !(e.taxaExtra ?? 0);

  const submeter = async () => {
    if (!valido) return;
    setAGuardar(true);
    await guardar(local.trim(), zonaEscolhida || null);
    setAGuardar(false);
    setAberto(false);
  };

  return (
    <div className="flex max-w-xl flex-col gap-2 rounded-[10px] border border-linea p-3">
      <label className="flex flex-col gap-1 text-[12px] text-secundario">
        Novo local de entrega (bairro e referência)
        <input value={local} onChange={(ev) => setLocal(ev.target.value)} placeholder="Ex.: Lobito, perto do mercado" className={campo} />
      </label>
      <label className="flex flex-col gap-1 text-[12px] text-secundario">
        Zona (a taxa acompanha)
        <select value={zonaEscolhida} onChange={(ev) => setZonaEscolhida(ev.target.value)} className={campo}>
          <option value="">Detetar pelo local{detetada ? ` — ${detetada.nombre}` : ""}</option>
          {zonas.map((z) => (
            <option key={z.nome} value={z.nome} disabled={z.taxa === null}>
              {z.nome}
              {z.taxa === null ? " · sem entrega" : z.taxa === 0 ? " · grátis" : ` · taxa ${kz(z.taxa)}`}
            </option>
          ))}
        </select>
      </label>
      {local.trim() && !zona && <p className="text-[13px] text-atencion-texto">Não reconheci a zona nesse local — escolhe a zona acima.</p>}
      {zona && zona.taxa === null && <p className="text-[13px] text-error">Não fazemos entrega em {zona.nome}.</p>}
      <p className="text-[13px]">
        Novo total: <strong className="tabular-nums">{novoTotal === null ? "—" : kz(novoTotal)}</strong>
        {zona && zona.taxa !== null && zona.taxa > 0 && <span className="text-secundario"> (com taxa de {kz(zona.taxa)})</span>}
        {zona && zona.taxa === 0 && <span className="text-secundario"> (entrega grátis)</span>}
      </p>
      {(e.taxaExtra ?? 0) > 0 && (
        <p className="text-[13px] text-atencion-texto">
          A taxa adicional de {kz(e.taxaExtra ?? 0)} era do local anterior: sai do total e do resumo do entregador. Se ainda fizer falta no local novo, volta a pôr-se depois.
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={() => setAberto(false)} className={`${botao} text-secundario hover:bg-lienzo`}>
          Cancelar
        </button>
        <button
          type="button"
          disabled={!valido || igual || aGuardar}
          onClick={() => void submeter()}
          className={`${botao} bg-tinta font-medium text-white disabled:opacity-50`}
        >
          {aGuardar ? "A guardar…" : "Guardar local"}
        </button>
      </div>
    </div>
  );
}
