"use client";

import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Bd } from "@/lib/tipos";
import { CATEGORIAS_DESPESA, type Lancamento, type LinhaStock, type ResumoFinancas, type TipoLancamento } from "@/lib/financas";
import { formatoImporte } from "@/lib/regional";
import { useNegocio } from "./negocio";

// Finanças: saldo de caixa, lucro do mês, compras (com fornecedor), despesas, outras entradas e o stock
// de cada produto. As vendas vêm sozinhas das entregas entregues.

interface Dados {
  mes: string;
  resumo: ResumoFinancas;
  lancamentos: Lancamento[];
  saldoCaixa: number;
  comEntregadores: number;
  stock: LinhaStock[];
  produtos: string[];
  fornecedores: string[];
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const TIPOS: { id: TipoLancamento; texto: string }[] = [
  { id: "compra", texto: "Compra de produtos" },
  { id: "despesa", texto: "Despesa" },
  { id: "entrada", texto: "Entrada de dinheiro" },
];

async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: "no-store", ...init, headers: { "content-type": "application/json" } });
  const c = (await r.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
  if (!r.ok || c.ok === false) throw new Error(c.error ?? `Erro ${r.status}`);
  return c;
}

function mudarMes(mes: string, n: number): string {
  const [a, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export function VistaFinancas({ bd, ahora }: { bd: Bd; ahora: Date }) {
  const { moneda } = useNegocio();
  const kz = (n: number) => formatoImporte(n, moneda);
  const [mes, setMes] = useState(ahora.toISOString().slice(0, 7));
  const [d, setD] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");

  const carregar = useCallback(async () => {
    try {
      setD(await pedir<Dados>(`/api/financas?mes=${mes}`));
      setErro("");
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    }
  }, [mes]);

  useEffect(() => {
    void carregar();
  }, [carregar, bd]);

  const apagar = async (id: string) => {
    try {
      await pedir(`/api/financas?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    }
  };

  const [a, m] = mes.split("-").map(Number);
  const r = d?.resumo;
  return (
    <section className="flex flex-col gap-4" aria-label="Finanças">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setMes(mudarMes(mes, -1))} className="cursor-pointer rounded-[8px] border border-linea bg-white p-2 hover:bg-fondo" aria-label="Mês anterior">
          <ChevronLeft className="size-4" aria-hidden />
        </button>
        <p className="min-w-40 text-center text-[15px] font-medium capitalize">
          {MESES[m - 1]} de {a}
        </p>
        <button type="button" onClick={() => setMes(mudarMes(mes, 1))} className="cursor-pointer rounded-[8px] border border-linea bg-white p-2 hover:bg-fondo" aria-label="Mês seguinte">
          <ChevronRight className="size-4" aria-hidden />
        </button>
      </div>

      {erro && (
        <p role="alert" className="text-[13px] text-error-texto">
          {erro}
        </p>
      )}

      {d && r && (
        <>
          <div className="rounded-[12px] bg-tinta px-4 py-4 text-white">
            <p className="text-[13px] opacity-75">Saldo de caixa (desde o início)</p>
            <p className="text-[28px] leading-9 font-medium tabular-nums">{kz(d.saldoCaixa)}</p>
            <p className="text-[12px] opacity-75">
              Vendas e entradas menos compras e despesas.{d.comEntregadores > 0 ? ` Inclui ${kz(d.comEntregadores)} que ainda estão com os entregadores.` : ""}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
            <Cartao titulo="Vendas (entregues)" valor={kz(r.vendas)} detalhe={`${r.entregasEntregues} ${r.entregasEntregues === 1 ? "entrega" : "entregas"}`} />
            <Cartao titulo="Outras entradas" valor={kz(r.outrasEntradas)} detalhe="" />
            <Cartao titulo="Compras de produtos" valor={kz(r.compras)} detalhe="" />
            <Cartao titulo="Despesas" valor={kz(r.despesas)} detalhe="" />
            <Cartao titulo="Lucro líquido do mês" valor={kz(r.lucro)} detalhe={r.lucro < 0 ? "Prejuízo" : ""} destaque={r.lucro < 0 ? "mal" : "ok"} />
          </div>

          <NovoLancamento produtos={d.produtos} fornecedores={d.fornecedores} hoje={ahora.toISOString().slice(0, 10)} feito={carregar} />

          <div className="grid gap-3 lg:grid-cols-2">
            <Bloco titulo="Stock dos produtos">
              {d.stock.length === 0 ? (
                <p className="text-[13px] text-secundario">Sem produtos.</p>
              ) : (
                <table className="w-full text-[13px] tabular-nums">
                  <thead className="text-left text-secundario">
                    <tr>
                      <th className="py-1 font-normal">Produto</th>
                      <th className="py-1 text-right font-normal">Comprado</th>
                      <th className="py-1 text-right font-normal">Vendido</th>
                      <th className="py-1 text-right font-normal">Em stock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.stock.map((s) => (
                      <tr key={s.produto} className="border-t border-linea">
                        <td className="py-1.5">
                          {s.produto}
                          {s.custoMedio > 0 && <span className="block text-[11px] text-secundario">custo médio {kz(s.custoMedio)}</span>}
                        </td>
                        <td className="py-1.5 text-right">{s.comprado}</td>
                        <td className="py-1.5 text-right">{s.vendido}</td>
                        <td className={`py-1.5 text-right font-medium ${s.stock < 0 ? "text-error-texto" : s.stock <= 5 ? "text-atencion-texto" : ""}`}>{s.stock}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="text-[12px] leading-4 text-secundario">
                Para começar, lança uma compra com o que tens hoje em armazém (pode ser com valor 0). Cada compra soma ao stock e cada entrega entregue tira.
              </p>
            </Bloco>

            <Bloco titulo="Despesas por categoria">
              {r.porCategoria.length === 0 ? (
                <p className="text-[13px] text-secundario">Sem despesas neste mês.</p>
              ) : (
                r.porCategoria.map((c) => (
                  <p key={c.categoria} className="flex justify-between gap-3 text-[13px] tabular-nums">
                    <span>{c.categoria}</span>
                    <span className="font-medium">{kz(c.valor)}</span>
                  </p>
                ))
              )}
            </Bloco>
          </div>

          <Bloco titulo={`Lançamentos de ${MESES[m - 1]}`}>
            {d.lancamentos.length === 0 ? (
              <p className="text-[13px] text-secundario">Ainda não há lançamentos neste mês.</p>
            ) : (
              <ul className="flex flex-col">
                {d.lancamentos.map((l) => (
                  <li key={l.id} className="flex items-center gap-3 border-t border-linea py-2 first:border-t-0">
                    <span className="w-12 shrink-0 text-[12px] text-secundario tabular-nums">
                      {l.data.slice(8, 10)}/{l.data.slice(5, 7)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px]">
                        {l.tipo === "compra" ? `${l.quantidade > 0 ? `${l.quantidade}× ` : ""}${l.produto || l.descricao}` : l.descricao}
                      </p>
                      <p className="truncate text-[12px] text-secundario">
                        {l.tipo === "compra" ? `Compra${l.fornecedor ? ` · ${l.fornecedor}` : ""}${l.produto && l.descricao ? ` · ${l.descricao}` : ""}` : l.tipo === "despesa" ? `Despesa · ${l.categoria}` : `Entrada${l.categoria ? ` · ${l.categoria}` : ""}`}
                      </p>
                    </div>
                    <span className={`shrink-0 text-[14px] font-medium tabular-nums ${l.tipo === "entrada" ? "text-ok-texto" : ""}`}>
                      {l.tipo === "entrada" ? "+" : "−"}
                      {kz(l.valor)}
                    </span>
                    <button type="button" onClick={() => void apagar(l.id)} aria-label="Apagar lançamento" className="cursor-pointer rounded-[8px] p-1.5 text-secundario hover:bg-fondo hover:text-error-texto">
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Bloco>
        </>
      )}
    </section>
  );
}

function NovoLancamento({ produtos, fornecedores, hoje, feito }: { produtos: string[]; fornecedores: string[]; hoje: string; feito: () => Promise<void> }) {
  const [tipo, setTipo] = useState<TipoLancamento>("compra");
  const [data, setData] = useState(hoje);
  const [produto, setProduto] = useState("");
  const [quantidade, setQuantidade] = useState("");
  const [fornecedor, setFornecedor] = useState("");
  const [categoria, setCategoria] = useState<string>(CATEGORIAS_DESPESA[0]);
  const [descricao, setDescricao] = useState("");
  const [valor, setValor] = useState("");
  const [aGuardar, setAGuardar] = useState(false);
  const [msg, setMsg] = useState("");
  const campo = "rounded-[8px] border border-linea bg-white px-3 py-2 text-[14px]";

  const guardar = async () => {
    setAGuardar(true);
    setMsg("");
    try {
      await pedir("/api/financas", {
        method: "POST",
        body: JSON.stringify({
          tipo,
          data,
          produto,
          quantidade: Number(quantidade.replace(/\D/g, "")) || 0,
          fornecedor,
          categoria: tipo === "despesa" ? categoria : "",
          descricao,
          valor: Number(valor.replace(/\D/g, "")) || 0,
        }),
      });
      setProduto("");
      setQuantidade("");
      setDescricao("");
      setValor("");
      setMsg("Guardado.");
      await feito();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setAGuardar(false);
    }
  };

  return (
    <Bloco titulo="Novo lançamento">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipo">
        {TIPOS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={tipo === t.id}
            onClick={() => setTipo(t.id)}
            className={`cursor-pointer rounded-full border px-3 py-1.5 text-[13px] ${tipo === t.id ? "border-tinta bg-tinta text-white" : "border-linea bg-white"}`}
          >
            {t.texto}
          </button>
        ))}
      </div>
      <form
        className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          void guardar();
        }}
      >
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Data
          <input type="date" value={data} onChange={(e) => setData(e.target.value)} className={campo} />
        </label>
        {tipo === "compra" && (
          <>
            <label className="flex flex-col gap-1 text-[12px] text-secundario">
              Produto
              <input list="financas-produtos" value={produto} onChange={(e) => setProduto(e.target.value)} placeholder="Ex.: Sabão preto" className={campo} />
              <datalist id="financas-produtos">
                {produtos.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-secundario">
              Quantidade
              <input inputMode="numeric" value={quantidade} onChange={(e) => setQuantidade(e.target.value)} placeholder="Ex.: 50" className={campo} />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-secundario">
              Fornecedor
              <input list="financas-fornecedores" value={fornecedor} onChange={(e) => setFornecedor(e.target.value)} placeholder="A quem compraste" className={campo} />
              <datalist id="financas-fornecedores">
                {fornecedores.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
            </label>
          </>
        )}
        {tipo === "despesa" && (
          <label className="flex flex-col gap-1 text-[12px] text-secundario">
            Categoria
            <select value={categoria} onChange={(e) => setCategoria(e.target.value)} className={campo}>
              {CATEGORIAS_DESPESA.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        )}
        <label className={`flex flex-col gap-1 text-[12px] text-secundario ${tipo === "compra" ? "" : "lg:col-span-2"}`}>
          {tipo === "compra" ? "Notas (opcional)" : "Descrição"}
          <input
            value={descricao}
            onChange={(e) => setDescricao(e.target.value)}
            placeholder={tipo === "despesa" ? "Ex.: Anúncio no Facebook" : tipo === "entrada" ? "Ex.: Saldo inicial da caixa" : "Ex.: Pago em 2 vezes"}
            className={campo}
          />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          {tipo === "compra" ? "Total gasto (Kz)" : "Valor (Kz)"}
          <input inputMode="numeric" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="Ex.: 150000" className={campo} />
        </label>
        <div className="flex items-end">
          <button type="submit" disabled={aGuardar} className="w-full cursor-pointer rounded-[8px] bg-tinta px-4 py-2 text-[14px] font-medium text-white disabled:opacity-50">
            {aGuardar ? "A guardar…" : "Guardar"}
          </button>
        </div>
      </form>
      {msg && (
        <p role="status" className="text-[13px] text-secundario">
          {msg}
        </p>
      )}
    </Bloco>
  );
}

function Cartao({ titulo, valor, detalhe, destaque }: { titulo: string; valor: string; detalhe: string; destaque?: "ok" | "mal" }) {
  return (
    <div className="rounded-[12px] border border-linea bg-white px-4 py-3">
      <p className="text-[12px] leading-4 text-secundario">{titulo}</p>
      <p className={`text-[20px] leading-7 font-medium tabular-nums ${destaque === "mal" ? "text-error-texto" : destaque === "ok" ? "text-ok-texto" : ""}`}>{valor}</p>
      <p className="text-[12px] leading-4 text-secundario tabular-nums">{detalhe}</p>
    </div>
  );
}

function Bloco({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-[12px] border border-linea bg-white px-4 py-3">
      <p className="text-[14px] font-medium">{titulo}</p>
      {children}
    </div>
  );
}
