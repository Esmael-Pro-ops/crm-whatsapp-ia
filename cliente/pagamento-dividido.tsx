"use client";

import { useState } from "react";
import { reparticaoDePagamento, type Entrega, type Pagamento } from "@/lib/entregas";

// Pagamento dividido: quanto entrou por cada método. A soma tem de bater com o total da
// entrega — o botão só guarda quando bate, e o servidor volta a validar. Serve o painel
// (pequeno) e a app do entregador (grande), ao marcar entregue e ao corrigir depois.

const METODOS: { id: Pagamento; texto: string }[] = [
  { id: "dinheiro", texto: "Dinheiro físico" },
  { id: "transferencia", texto: "Transferência" },
  { id: "tpa", texto: "TPA" },
];

export function textoPagamento(e: Pick<Entrega, "pagamento" | "pagamentos" | "total">, kz: (n: number) => string): string | null {
  const partes = reparticaoDePagamento(e);
  const comValor = METODOS.filter((m) => partes[m.id] > 0);
  if (comValor.length === 0) return null;
  if (comValor.length === 1 && !e.pagamentos) return comValor[0].texto.replace(" físico", "");
  return comValor.map((m) => `${m.texto.replace(" físico", "")} ${kz(partes[m.id])}`).join(" + ");
}

export function PagamentoDividido({
  e,
  kz,
  grande,
  guardar,
  cancelar,
}: {
  e: Entrega;
  kz: (n: number) => string;
  grande?: boolean;
  guardar: (pagamentos: Partial<Record<Pagamento, number>>) => Promise<void>;
  cancelar: () => void;
}) {
  const inicial = reparticaoDePagamento(e);
  const [valores, setValores] = useState<Record<Pagamento, string>>({
    dinheiro: inicial.dinheiro ? String(inicial.dinheiro) : "",
    transferencia: inicial.transferencia ? String(inicial.transferencia) : "",
    tpa: inicial.tpa ? String(inicial.tpa) : "",
  });
  const [aGuardar, setAGuardar] = useState(false);
  const numero = (v: string) => {
    const n = Number(v.replace(/[^\d]/g, ""));
    return Number.isInteger(n) && n >= 0 ? n : 0;
  };
  const soma = METODOS.reduce((s, m) => s + numero(valores[m.id]), 0);
  const falta = e.total - soma;
  const bate = soma === e.total && soma > 0;
  const campo = grande
    ? "w-full rounded-[10px] border border-linea px-3 py-3 text-[16px] tabular-nums"
    : "w-full rounded-[8px] border border-linea px-3 py-1.5 text-[14px] tabular-nums";
  const botao = grande
    ? "cursor-pointer rounded-[10px] px-3 py-3 text-[15px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
    : "cursor-pointer rounded-[8px] px-3 py-1.5 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="flex flex-col gap-2 rounded-[10px] border border-linea p-3">
      <p className={grande ? "text-[15px] font-medium" : "text-[13px] font-medium"}>
        Pagamento dividido de {kz(e.total)} <span className="font-normal text-secundario">(quanto entrou por cada método)</span>
      </p>
      <div className="grid grid-cols-3 gap-2">
        {METODOS.map((m) => (
          <label key={m.id} className="flex flex-col gap-1 text-[13px] text-secundario">
            {m.texto}
            <input
              inputMode="numeric"
              value={valores[m.id]}
              onChange={(ev) => setValores({ ...valores, [m.id]: ev.target.value.replace(/[^\d]/g, "") })}
              placeholder="0"
              aria-label={`${m.texto} em Kz`}
              className={campo}
            />
          </label>
        ))}
      </div>
      <p className={`text-[13px] tabular-nums ${bate ? "text-ok-texto" : "text-atencion-texto"}`} role="status">
        {bate
          ? `Soma ${kz(soma)}: bate com o total.`
          : falta > 0
            ? `Soma ${kz(soma)}: faltam ${kz(falta)} para o total de ${kz(e.total)}.`
            : `Soma ${kz(soma)}: passa ${kz(-falta)} do total de ${kz(e.total)}.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!bate || aGuardar}
          onClick={async () => {
            setAGuardar(true);
            try {
              const pagamentos: Partial<Record<Pagamento, number>> = {};
              for (const m of METODOS) if (numero(valores[m.id]) > 0) pagamentos[m.id] = numero(valores[m.id]);
              await guardar(pagamentos);
            } finally {
              setAGuardar(false);
            }
          }}
          className={`${botao} bg-ok text-white`}
        >
          {e.estado === "entregue" ? "Guardar pagamento dividido" : "Entregue · pagamento dividido"}
        </button>
        <button type="button" onClick={cancelar} className={`${botao} border border-linea`}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
