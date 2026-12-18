"use client";

import { useState } from "react";
import { itensDaEntrega, type Entrega, type ItemEntrega } from "@/lib/entregas";

export interface ProdutoOpcao {
  nome: string;
  preco: number;
}

type Linha = { produto: string; quantidade: number; preco: string };

/**
 * Editar os produtos de uma entrega ainda aberta (painel e app do entregador, o mesmo
 * formulário): trocar produto, mudar quantidades, adicionar adicionais e eliminar a linha
 * errada. Pelo menos 1 produto fica — o último não se elimina. O novo total aparece antes
 * de guardar, com as taxas intactas; Cancelar não altera nada.
 * No painel (`comPreco`) dá para escrever outro preço por unidade; no entregador, o preço
 * já combinado fica e o adicional entra ao preço do catálogo.
 */
export function EditarProdutos({
  e,
  produtos,
  kz,
  guardar,
  comPreco = false,
  grande = false,
}: {
  e: Entrega;
  produtos: ProdutoOpcao[];
  kz: (n: number) => string;
  guardar: (itens: { produto: string; quantidade: number; preco?: number }[]) => Promise<void>;
  comPreco?: boolean;
  grande?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [aGuardar, setAGuardar] = useState(false);

  const campo = grande
    ? "rounded-[10px] border border-linea bg-white px-3 py-3 text-[16px] text-tinta"
    : "h-10 rounded-[8px] border border-linea bg-white px-2.5 text-[14px] text-tinta";
  const botao = grande
    ? "cursor-pointer rounded-[10px] px-3 py-3 text-[15px] font-medium"
    : "cursor-pointer rounded-[8px] px-3 py-1.5 text-[13px]";

  const abrir = () => {
    setLinhas(itensDaEntrega(e).map((i) => ({ produto: i.producto, quantidade: i.cantidad, preco: String(i.precio) })));
    setAberto(true);
  };

  if (!aberto) {
    return (
      <div>
        <button type="button" onClick={abrir} className={`${botao} border border-linea hover:bg-lienzo`}>
          Editar produtos
        </button>
      </div>
    );
  }

  const precoDe = (l: Linha) => (/^\d+$/.test(l.preco.trim()) ? Number(l.preco.trim()) : NaN);
  const valido =
    linhas.length >= 1 &&
    linhas.every((l) => l.produto && l.quantidade >= 1 && l.quantidade <= 50 && Number.isInteger(precoDe(l)) && precoDe(l) >= 0);
  const subtotal = valido ? linhas.reduce((s, l) => s + precoDe(l) * l.quantidade, 0) : null;
  const novoTotal = subtotal === null ? null : subtotal + e.taxa + (e.taxaExtra ?? 0);
  const atuais: ItemEntrega[] = itensDaEntrega(e);
  const igual =
    linhas.length === atuais.length &&
    linhas.every((l, i) => l.produto === atuais[i].producto && l.quantidade === atuais[i].cantidad && precoDe(l) === atuais[i].precio);

  const mudar = (i: number, parte: Partial<Linha>) => setLinhas(linhas.map((l, j) => (j === i ? { ...l, ...parte } : l)));
  const adicionar = () => {
    const livre = produtos.find((p) => !linhas.some((l) => l.produto === p.nome)) ?? produtos[0];
    if (!livre) return;
    const existente = linhas.findIndex((l) => l.produto === livre.nome);
    if (existente >= 0) mudar(existente, { quantidade: Math.min(50, linhas[existente].quantidade + 1) });
    else setLinhas([...linhas, { produto: livre.nome, quantidade: 1, preco: String(livre.preco) }]);
  };

  const submeter = async () => {
    if (!valido) return;
    setAGuardar(true);
    try {
      await guardar(linhas.map((l) => ({ produto: l.produto, quantidade: l.quantidade, ...(comPreco ? { preco: precoDe(l) } : {}) })));
      setAberto(false);
    } finally {
      setAGuardar(false);
    }
  };

  return (
    <div className="flex max-w-xl flex-col gap-2 rounded-[10px] border border-linea p-3">
      {linhas.map((l, i) => (
        <div key={i} className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-[12px] text-secundario">
            Produto
            <select
              value={l.produto}
              onChange={(ev) => {
                const p = produtos.find((x) => x.nome === ev.target.value);
                const jaEstava = atuais.find((x) => x.producto === ev.target.value);
                mudar(i, { produto: ev.target.value, preco: String(jaEstava?.precio ?? p?.preco ?? l.preco) });
              }}
              className={campo}
            >
              {!produtos.some((p) => p.nome === l.produto) && <option value={l.produto}>{l.produto}</option>}
              {produtos.map((p) => (
                <option key={p.nome} value={p.nome}>
                  {p.nome} · {kz(p.preco)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-secundario">
            Quantidade
            <input
              type="number"
              min={1}
              max={50}
              value={l.quantidade}
              onChange={(ev) => mudar(i, { quantidade: Math.max(1, Math.min(50, Number(ev.target.value) || 1)) })}
              className={`${campo} w-20`}
            />
          </label>
          {comPreco && (
            <label className="flex flex-col gap-1 text-[12px] text-secundario">
              Preço por unidade (Kz)
              <input
                inputMode="numeric"
                value={l.preco}
                onChange={(ev) => mudar(i, { preco: ev.target.value.replace(/[^\d]/g, "") })}
                className={`${campo} w-32`}
              />
            </label>
          )}
          <button
            type="button"
            disabled={linhas.length <= 1}
            onClick={() => setLinhas(linhas.filter((_, j) => j !== i))}
            className={`${botao} border border-error/40 text-error disabled:opacity-40`}
            title={linhas.length <= 1 ? "A entrega tem de ficar com pelo menos 1 produto" : "Eliminar este produto da entrega"}
          >
            Eliminar
          </button>
        </div>
      ))}
      {linhas.length <= 1 && <p className="text-[12px] text-secundario">Tem de ficar pelo menos 1 produto. Para apagar a entrega toda, usa Eliminar entrega.</p>}
      <div>
        <button type="button" onClick={adicionar} disabled={produtos.length === 0} className={`${botao} border border-linea hover:bg-lienzo disabled:opacity-50`}>
          + Adicionar produto
        </button>
      </div>
      <p className="text-[13px]">
        Novo total: <strong className="tabular-nums">{novoTotal === null ? "—" : kz(novoTotal)}</strong>
        {e.taxa + (e.taxaExtra ?? 0) > 0 && <span className="text-secundario"> (com as taxas)</span>}
      </p>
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
          {aGuardar ? "A guardar…" : "Guardar produtos"}
        </button>
      </div>
    </div>
  );
}
