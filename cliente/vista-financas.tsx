"use client";

import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Bd } from "@/lib/tipos";
import { CATEGORIAS_DESPESA, type ConfigFinancas, type Dashboard, type GanhosEntregador, type Lancamento, type LinhaStock, type TipoLancamento } from "@/lib/financas";
import { formatoImporte } from "@/lib/regional";
import { useNegocio } from "./negocio";

// El dashboard: el beneficio real del mes (ventas − coste de producto − entregadores − anuncios −
// gastos), la caja, lo que se debe a cada entregador, el stock y los lanzamientos a mano.

interface Dados {
  mes: string;
  hoy: string;
  dashboard: Dashboard;
  saldoCaixa: number;
  comEntregadores: number;
  entregadores: GanhosEntregador[];
  lancamentos: Lancamento[];
  stock: LinhaStock[];
  produtos: string[];
  fornecedores: string[];
  config: ConfigFinancas;
  cambioHoje: number;
  anunciosAtualizado: number | null;
  meta?: {
    porPagar: { usd: number; kz: number } | null;
    cambioAtual: number;
    pagamentos: { id: string; dia: string; usd: number; kz: number; cambio: number }[];
  };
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

  const pagar = async (nome: string) => {
    try {
      await pedir("/api/financas/pagar", { method: "POST", body: JSON.stringify({ entregador: nome }) });
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    }
  };

  const [a, m] = mes.split("-").map(Number);
  const r = d?.dashboard;
  const aPagar = (d?.entregadores ?? []).reduce((s, g) => s + Math.max(0, g.aReceber), 0);
  return (
    <section className="flex flex-col gap-4" aria-label="Dashboard">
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
          {/* Em cima: os números. */}
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <div className="col-span-2 rounded-[12px] bg-tinta px-4 py-4 text-white lg:col-span-1">
              <p className="text-[13px] opacity-75">Saldo de caixa</p>
              <p className="text-[28px] leading-9 font-medium tabular-nums">{kz(d.saldoCaixa)}</p>
              <p className="text-[12px] opacity-75">Tudo o que entrou menos tudo o que saiu, desde o início.</p>
            </div>
            <Cartao titulo="Com os entregadores" valor={kz(d.comEntregadores)} detalhe="Dinheiro em mão" />
            <Cartao titulo="A pagar aos entregadores" valor={kz(aPagar)} detalhe="No domingo" />
            {d.meta?.porPagar ? (
              <Cartao titulo="Por pagar à Meta" valor={kz(d.meta.porPagar.kz)} detalhe={`${d.meta.porPagar.usd.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD · estimado`} destaque="mal" />
            ) : (
              <Cartao titulo="Compras do mês" valor={kz(r.compras)} detalhe="Vão para o stock" />
            )}
          </div>

          <LucroLiquido r={r} kz={kz} mesNome={`${MESES[m - 1]} de ${a}`} semCambio={r.anuncios === 0 && d.cambioHoje === 0} />

          <Bloco titulo="Pagamentos aos entregadores">
            {d.entregadores.length === 0 ? (
              <p className="text-[13px] text-secundario">Ainda não tens entregadores.</p>
            ) : (
              <ul className="flex flex-col">
                {d.entregadores.map((g) => (
                  <li key={g.entregador} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-linea py-2 first:border-t-0">
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-medium">{g.entregador}</p>
                      <p className="text-[12px] text-secundario tabular-nums">
                        Esta semana: {g.entregasSemana} {g.entregasSemana === 1 ? "entrega" : "entregas"} · {kz(g.semana)}
                        {g.ultimoPagamento ? ` · último pagamento ${kz(g.ultimoPagamento.valor)} em ${new Date(g.ultimoPagamento.ts).toLocaleDateString("pt-PT")}` : ""}
                      </p>
                    </div>
                    <p className="text-[16px] font-medium tabular-nums">{kz(g.aReceber)}</p>
                    <BotaoConfirmar disabled={g.aReceber <= 0} texto="Paguei" confirmar={`Sim, paguei ${kz(g.aReceber)}`} acao={() => pagar(g.entregador)} />
                  </li>
                ))}
              </ul>
            )}
            <p className="text-[12px] leading-4 text-secundario">
              Cada entrega entregue vale {kz(d.config.pagamentoBaseEntregador)} + a taxa da zona + a taxa adicional. As que falham não contam. O valor conta no lucro logo no dia da entrega e sai da caixa quando carregas em «Paguei».
            </p>
          </Bloco>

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
              <p className="text-[12px] leading-4 text-secundario">Para começar, lança uma compra com o que tens hoje em armazém. Cada compra soma ao stock e cada entrega entregue tira.</p>
            </Bloco>

            <Bloco titulo="Despesas por categoria">
              {r.porCategoria.length === 0 ? (
                <p className="text-[13px] text-secundario">Sem despesas neste mês.</p>
              ) : (
                r.porCategoria.map((c) => <Barra key={c.categoria} nome={c.categoria} valor={c.valor} maximo={r.porCategoria[0].valor} kz={kz} />)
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
                      <p className="truncate text-[14px]">{l.tipo === "compra" ? `${l.quantidade > 0 ? `${l.quantidade}× ` : ""}${l.produto || l.descricao}` : l.descricao}</p>
                      <p className="truncate text-[12px] text-secundario">
                        {l.tipo === "compra"
                          ? `Compra${l.fornecedor ? ` · ${l.fornecedor}` : ""}${l.produto && l.descricao ? ` · ${l.descricao}` : ""}`
                          : l.tipo === "despesa"
                            ? `Despesa · ${l.categoria}${l.id.startsWith("fixa-") ? " · fixa" : ""}`
                            : `Entrada${l.categoria ? ` · ${l.categoria}` : ""}`}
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

          {/* Em baixo: o que se regista. Abre e fecha como nas Entregas. */}
          <Recolhivel id="lancar" titulo="Registar compra, despesa ou entrada">
            <NovoLancamento produtos={d.produtos} fornecedores={d.fornecedores} hoje={d.hoy} feito={carregar} />
          </Recolhivel>
          <Recolhivel id="meta" titulo="Pagamentos à Meta (anúncios)" detalhe={d.meta?.porPagar ? `Por pagar: ${kz(d.meta.porPagar.kz)}` : undefined}>
            <PagamentosMeta meta={d.meta} hoje={d.hoy} kz={kz} feito={carregar} />
          </Recolhivel>
          <Recolhivel id="ajustes" titulo="Ajustes: câmbio, entregadores e despesas fixas">
            <Ajustes config={d.config} hoje={d.hoy} cambioHoje={d.cambioHoje} kz={kz} feito={carregar} />
          </Recolhivel>
        </>
      )}
    </section>
  );
}

/**
 * Los pagos a Meta: cada vez que la cuenta se bloquea al límite, compras dólares al cambio del día y
 * pagas. Aquí se apunta cuánto (USD) y cuánto costó (Kz); el coste de los anuncios sale de eso.
 */
function PagamentosMeta({ meta, hoje, kz, feito }: { meta: Dados["meta"]; hoje: string; kz: (n: number) => string; feito: () => Promise<void> }) {
  const [dia, setDia] = useState(hoje);
  const [usd, setUsd] = useState("");
  const [valorKz, setValorKz] = useState("");
  const [msg, setMsg] = useState("");
  const [aGuardar, setAGuardar] = useState(false);
  const n = (s: string) => Number(s.replace(/\s/g, "").replace(",", "."));
  const usdN = n(usd);
  const kzN = n(valorKz);
  const cambio = usdN > 0 && kzN > 0 ? kzN / usdN : 0;
  const dolar = (v: number) => `${v.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;
  const enviar = async (corpo: unknown, ok: string) => {
    setMsg("");
    setAGuardar(true);
    try {
      await pedir("/api/financas/config", { method: "POST", body: JSON.stringify(corpo) });
      setMsg(ok);
      await feito();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setAGuardar(false);
    }
  };
  const campo = "rounded-[8px] border border-linea bg-white px-3 py-2 text-[14px]";
  return (
    <Bloco titulo="Pagamentos à Meta (anúncios)">
      {meta?.porPagar ? (
        <div className="rounded-[10px] bg-lienzo px-3 py-2.5">
          <p className="text-[13px] text-secundario">Por pagar à Meta desde o último pagamento</p>
          <p className="text-[20px] font-medium tabular-nums">
            {dolar(meta.porPagar.usd)} <span className="text-[14px] font-normal text-secundario">≈ {kz(meta.porPagar.kz)}</span>
          </p>
          <p className="text-[12px] text-secundario">Estimado ao câmbio do último pagamento ({kz(meta.cambioAtual)} por dólar). Passa a real quando registares o pagamento.</p>
        </div>
      ) : (
        <p className="text-[13px] leading-5 text-secundario">
          Quando pagares a Meta, regista aqui os dólares e quanto te custaram em Kz. Cada dólar gasto passa a contar ao câmbio do pagamento que o pagou: o lucro mostra o que saiu mesmo do teu bolso.
        </p>
      )}

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!(usdN > 0 && kzN > 0)) return setMsg("Escreve os dólares e os Kz");
          void enviar({ pagamentoMeta: { dia, usd: usdN, kz: kzN } }, "Pagamento registado.").then(() => {
            setUsd("");
            setValorKz("");
          });
        }}
      >
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Dia
          <input type="date" value={dia} onChange={(e) => setDia(e.target.value)} className={campo} />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Dólares pagos
          <input inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} placeholder="13" className={`${campo} w-28`} />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Custou (Kz)
          <input inputMode="numeric" value={valorKz} onChange={(e) => setValorKz(e.target.value)} placeholder="18200" className={`${campo} w-32`} />
        </label>
        <button type="submit" disabled={aGuardar} className="cursor-pointer rounded-[8px] bg-tinta px-4 py-2 text-[14px] font-medium text-white disabled:opacity-50">
          Registar pagamento
        </button>
        {cambio > 0 && <p className="w-full text-[12px] text-secundario">Câmbio deste pagamento: {kz(Math.round(cambio * 100) / 100)} por dólar</p>}
      </form>
      {msg && <p className="text-[12px] text-secundario">{msg}</p>}

      {meta && meta.pagamentos.length > 0 && (
        <ul className="flex flex-col text-[13px]">
          {meta.pagamentos.map((p) => (
            <li key={p.id} className="flex items-center gap-3 border-t border-linea py-1.5 tabular-nums">
              <span className="w-20 text-secundario">
                {p.dia.slice(8, 10)}/{p.dia.slice(5, 7)}/{p.dia.slice(2, 4)}
              </span>
              <span className="flex-1">
                {dolar(p.usd / 100)} · {kz(p.kz)} <span className="text-secundario">({kz(p.cambio)}/USD)</span>
              </span>
              <BotaoConfirmar texto="Apagar" confirmar="Sim, apagar" acao={() => enviar({ apagarPagamentoMeta: p.id }, "Pagamento apagado.")} />
            </li>
          ))}
        </ul>
      )}
    </Bloco>
  );
}

function BotaoConfirmar({ texto, confirmar, acao, disabled }: { texto: string; confirmar: string; acao: () => Promise<void>; disabled?: boolean }) {
  const [aberto, setAberto] = useState(false);
  const [aGuardar, setAGuardar] = useState(false);
  if (!aberto) {
    return (
      <button type="button" disabled={disabled} onClick={() => setAberto(true)} className="cursor-pointer rounded-[8px] border border-linea px-3 py-1.5 text-[13px] hover:bg-fondo disabled:cursor-default disabled:opacity-40">
        {texto}
      </button>
    );
  }
  return (
    <span className="flex gap-1.5">
      <button
        type="button"
        disabled={aGuardar}
        onClick={async () => {
          setAGuardar(true);
          await acao();
          setAGuardar(false);
          setAberto(false);
        }}
        className="cursor-pointer rounded-[8px] bg-tinta px-3 py-1.5 text-[13px] text-white disabled:opacity-50"
      >
        {aGuardar ? "A guardar…" : confirmar}
      </button>
      <button type="button" onClick={() => setAberto(false)} className="cursor-pointer rounded-[8px] border border-linea px-3 py-1.5 text-[13px]">
        Cancelar
      </button>
    </span>
  );
}

/** Pago por entrega, taxa de câmbio del dólar y gastos fijos. */
function Ajustes({ config, hoje, cambioHoje, kz, feito }: { config: ConfigFinancas; hoje: string; cambioHoje: number; kz: (n: number) => string; feito: () => Promise<void> }) {
  const [base, setBase] = useState(String(config.pagamentoBaseEntregador));
  const [taxa, setTaxa] = useState("");
  const [desde, setDesde] = useState(hoje);
  const [fixa, setFixa] = useState({ descricao: "", categoria: "Internet e telefone", valor: "", dia: "1" });
  const [msg, setMsg] = useState("");
  const campo = "rounded-[8px] border border-linea bg-white px-3 py-2 text-[14px]";
  const enviar = async (corpo: unknown, ok: string) => {
    setMsg("");
    try {
      await pedir("/api/financas/config", { method: "POST", body: JSON.stringify(corpo) });
      setMsg(ok);
      await feito();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Bloco titulo="Ajustes do dashboard">
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-2">
          <p className="text-[13px] font-medium">Câmbio de referência do dólar</p>
          <p className="text-[12px] leading-4 text-secundario">Só se usa nos dias de anúncios sem pagamento à Meta registado. O custo real vem dos pagamentos.</p>
          <p className="text-[12px] text-secundario">Hoje: {cambioHoje > 0 ? `1 USD = ${kz(cambioHoje)}` : "ainda não escreveste nenhuma"}</p>
          <div className="flex flex-wrap gap-1.5">
            <input inputMode="decimal" value={taxa} onChange={(e) => setTaxa(e.target.value)} placeholder="Kz por 1 USD" className={`${campo} w-32`} />
            <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className={campo} aria-label="A partir de" />
            <button type="button" onClick={() => void enviar({ cambio: { desde, kz: Number(taxa.replace(",", ".")) } }, "Taxa guardada.")} className="cursor-pointer rounded-[8px] bg-tinta px-3 py-2 text-[13px] text-white">
              Guardar
            </button>
          </div>
          {config.cambio.length > 0 && (
            <ul className="text-[12px] text-secundario">
              {[...config.cambio].reverse().map((c) => (
                <li key={c.desde} className="flex items-center gap-2">
                  A partir de {c.desde.slice(8, 10)}/{c.desde.slice(5, 7)}/{c.desde.slice(0, 4)}: {kz(c.kz)}
                  <button type="button" onClick={() => void enviar({ apagarCambio: c.desde }, "Apagada.")} className="cursor-pointer text-error-texto" aria-label="Apagar">
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-[13px] font-medium">Pagamento fixo por entrega</p>
          <div className="flex gap-1.5">
            <input inputMode="numeric" value={base} onChange={(e) => setBase(e.target.value)} className={`${campo} w-32`} />
            <button type="button" onClick={() => void enviar({ pagamentoBaseEntregador: Number(base.replace(/\D/g, "")) }, "Guardado.")} className="cursor-pointer rounded-[8px] bg-tinta px-3 py-2 text-[13px] text-white">
              Guardar
            </button>
          </div>
          <p className="text-[12px] text-secundario">Mais a taxa da zona e a adicional de cada entrega.</p>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-[13px] font-medium">Despesas fixas (entram sozinhas todos os meses)</p>
          {config.despesasFixas.map((f) => (
            <p key={f.id} className="flex items-center justify-between gap-2 text-[13px]">
              <span>
                {f.descricao} · dia {f.dia} · {f.categoria}
              </span>
              <span className="flex items-center gap-2 tabular-nums">
                {kz(f.valor)}
                <button type="button" onClick={() => void enviar({ apagarDespesaFixa: f.id }, "Apagada.")} className="cursor-pointer text-error-texto" aria-label="Apagar">
                  ×
                </button>
              </span>
            </p>
          ))}
          <div className="grid grid-cols-2 gap-1.5">
            <input value={fixa.descricao} onChange={(e) => setFixa({ ...fixa, descricao: e.target.value })} placeholder="Ex.: Internet" className={`${campo} col-span-2`} />
            <select value={fixa.categoria} onChange={(e) => setFixa({ ...fixa, categoria: e.target.value })} className={`${campo} col-span-2`}>
              {CATEGORIAS_DESPESA.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <input inputMode="numeric" value={fixa.valor} onChange={(e) => setFixa({ ...fixa, valor: e.target.value })} placeholder="Valor (Kz)" className={campo} />
            <input inputMode="numeric" value={fixa.dia} onChange={(e) => setFixa({ ...fixa, dia: e.target.value })} placeholder="Dia (1-28)" className={campo} />
          </div>
          <button
            type="button"
            onClick={() =>
              void enviar(
                { despesaFixa: { descricao: fixa.descricao, categoria: fixa.categoria, valor: Number(fixa.valor.replace(/\D/g, "")), dia: Number(fixa.dia), desde: hoje.slice(0, 7) } },
                "Despesa fixa guardada.",
              )
            }
            className="cursor-pointer rounded-[8px] bg-tinta px-3 py-2 text-[13px] text-white"
          >
            Juntar despesa fixa
          </button>
        </div>
      </div>
      {msg && (
        <p role="status" className="text-[13px] text-secundario">
          {msg}
        </p>
      )}
    </Bloco>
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

function Linha({ a, b, fraco }: { a: string; b: string; fraco?: boolean }) {
  return (
    <p className={`flex justify-between gap-3 text-[13px] tabular-nums ${fraco ? "text-secundario" : ""}`}>
      <span>{a}</span>
      <span className="font-medium">{b}</span>
    </p>
  );
}

const DentroDeRecolhivel = createContext(false);

function Bloco({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  // Dentro de uma secção que abre e fecha, o título já está no cabeçalho: sem moldura nem título.
  if (useContext(DentroDeRecolhivel)) return <div className="flex flex-col gap-2">{children}</div>;
  return (
    <div className="flex flex-col gap-2 rounded-[12px] border border-linea bg-white px-4 py-3">
      <p className="text-[14px] font-medium">{titulo}</p>
      {children}
    </div>
  );
}

/** Uma secção que abre e fecha; lembra-se de como a deixaste neste navegador. */
function Recolhivel({ id, titulo, detalhe, children }: { id: string; titulo: string; detalhe?: string; children: React.ReactNode }) {
  const chave = `dashboard-aberto-${id}`;
  const [aberto, setAberto] = useState(false);
  useEffect(() => {
    try {
      setAberto(localStorage.getItem(chave) === "1");
    } catch {
      /* sem armazenamento: fica fechado */
    }
  }, [chave]);
  return (
    <details
      open={aberto}
      onToggle={(ev) => {
        const v = (ev.target as HTMLDetailsElement).open;
        setAberto(v);
        try {
          localStorage.setItem(chave, v ? "1" : "0");
        } catch {
          /* nada */
        }
      }}
      className="rounded-[12px] border border-linea bg-white"
    >
      <summary className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-[15px] font-medium">
        <span>{titulo}</span>
        {detalhe && <span className="text-[13px] font-normal text-error-texto tabular-nums">{detalhe}</span>}
      </summary>
      <div className="border-t border-linea px-4 py-3">
        <DentroDeRecolhivel.Provider value={true}>{children}</DentroDeRecolhivel.Provider>
      </div>
    </details>
  );
}

/** Uma barra horizontal com o nome e o valor (despesas por categoria). */
function Barra({ nome, valor, maximo, kz }: { nome: string; valor: number; maximo: number; kz: (n: number) => string }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="flex justify-between gap-3 text-[13px] tabular-nums">
        <span>{nome}</span>
        <span className="font-medium">{kz(valor)}</span>
      </p>
      <div className="h-2 overflow-hidden rounded-full bg-lienzo">
        <div className="h-full rounded-full bg-atencion" style={{ width: `${maximo > 0 ? Math.max(2, (valor / maximo) * 100) : 0}%` }} />
      </div>
    </div>
  );
}

const CORES_CUSTO = {
  produtos: "#8b6fd6",
  entregadores: "var(--color-atencion)",
  anuncios: "#3b82c4",
  despesas: "#a3a9b5",
  lucro: "var(--color-ok)",
};

/**
 * O lucro líquido do mês, em imagem: o número grande e a margem, e uma barra com o que se vendeu
 * dividida em para onde foi o dinheiro (produtos, entregadores, anúncios, despesas) e o que ficou.
 */
function LucroLiquido({ r, kz, mesNome, semCambio }: { r: Dashboard; kz: (n: number) => string; mesNome: string; semCambio: boolean }) {
  const entrou = r.faturamento + r.outrasEntradas;
  const partes = [
    { id: "produtos", nome: "Custo dos produtos", valor: r.custoProdutos },
    { id: "entregadores", nome: "Entregadores", valor: r.entregadores },
    { id: "anuncios", nome: r.anunciosEstimados > 0 ? "Anúncios Meta (parte estimada)" : "Anúncios Meta", valor: r.anuncios },
    { id: "despesas", nome: "Despesas da empresa", valor: r.despesas },
  ] as const;
  const custos = partes.reduce((s, p) => s + p.valor, 0);
  const prejuizo = r.lucro < 0;
  // A barra tem a largura do maior: o que entrou, ou os custos se houve prejuízo.
  const total = Math.max(entrou, custos, 1);
  const pct = (v: number) => `${Math.round((v / total) * 1000) / 10}%`;
  const margem = entrou > 0 ? Math.round((r.lucro / entrou) * 100) : 0;
  const porVenda = r.entregasEntregues > 0 ? Math.round(r.lucro / r.entregasEntregues) : null;
  return (
    <div className="flex flex-col gap-4 rounded-[12px] border border-linea bg-white px-4 py-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <p className="text-[13px] text-secundario">{prejuizo ? "Prejuízo" : "Lucro líquido"} de {mesNome}</p>
          <p className={`text-[34px] leading-10 font-semibold tabular-nums ${prejuizo ? "text-error-texto" : "text-ok-texto"}`}>{kz(r.lucro)}</p>
        </div>
        <div className="flex gap-6 text-right">
          <div>
            <p className="text-[12px] text-secundario">Vendeste</p>
            <p className="text-[18px] font-medium tabular-nums">{kz(entrou)}</p>
            <p className="text-[12px] text-secundario">{r.entregasEntregues} {r.entregasEntregues === 1 ? "entrega" : "entregas"}</p>
          </div>
          <div>
            <p className="text-[12px] text-secundario">Margem</p>
            <p className={`text-[18px] font-medium tabular-nums ${prejuizo ? "text-error-texto" : ""}`}>{entrou > 0 ? `${margem}%` : "—"}</p>
            <p className="text-[12px] text-secundario">{porVenda !== null ? `${kz(porVenda)} por entrega` : ""}</p>
          </div>
        </div>
      </div>

      <div className="flex h-5 w-full overflow-hidden rounded-full bg-lienzo" role="img" aria-label="Para onde foi o dinheiro">
        {partes.map((p) => (p.valor > 0 ? <div key={p.id} title={`${p.nome}: ${kz(p.valor)}`} style={{ width: pct(p.valor), background: CORES_CUSTO[p.id] }} /> : null))}
        {!prejuizo && r.lucro > 0 && <div title={`Lucro: ${kz(r.lucro)}`} style={{ width: pct(r.lucro), background: CORES_CUSTO.lucro }} />}
      </div>

      <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {partes.map((p) => (
          <li key={p.id} className="flex items-center gap-2 text-[13px] tabular-nums">
            <span aria-hidden className="size-3 shrink-0 rounded-[3px]" style={{ background: CORES_CUSTO[p.id] }} />
            <span className="flex-1 text-secundario">{p.nome}</span>
            <span className="font-medium">{kz(p.valor)}</span>
            <span className="w-12 text-right text-[12px] text-secundario">{entrou > 0 ? `${Math.round((p.valor / entrou) * 100)}%` : ""}</span>
          </li>
        ))}
        <li className="flex items-center gap-2 text-[13px] font-medium tabular-nums">
          <span aria-hidden className="size-3 shrink-0 rounded-[3px]" style={{ background: prejuizo ? "var(--color-error)" : CORES_CUSTO.lucro }} />
          <span className="flex-1">{prejuizo ? "Prejuízo" : "Ficou para a empresa"}</span>
          <span className={prejuizo ? "text-error-texto" : "text-ok-texto"}>{kz(r.lucro)}</span>
          <span className="w-12 text-right text-[12px] text-secundario">{entrou > 0 ? `${margem}%` : ""}</span>
        </li>
      </ul>

      {entrou > 0 && !prejuizo && (
        <p className="rounded-[8px] bg-lienzo px-3 py-2 text-[13px] leading-5">
          De cada <strong className="tabular-nums">{kz(1000)}</strong> que vendes, ficam <strong className="tabular-nums text-ok-texto">{kz(Math.round((r.lucro / entrou) * 1000))}</strong> de lucro para a empresa.
        </p>
      )}
      {r.outrasEntradas > 0 && <p className="text-[12px] text-secundario">Inclui {kz(r.outrasEntradas)} de outras entradas.</p>}
      {r.retiradas > 0 && <p className="text-[12px] text-secundario">Retiraste {kz(r.retiradas)} para ti (pessoal) neste mês — não conta no lucro.</p>}
      {r.semCusto > 0 && (
        <p className="text-[12px] leading-4 text-atencion-texto">
          {r.semCusto} {r.semCusto === 1 ? "venda sem custo conhecido" : "vendas sem custo conhecido"}: regista as compras desses produtos com o valor pago, para o lucro ficar certo.
        </p>
      )}
      {semCambio && <p className="text-[12px] leading-4 text-secundario">Para contar os anúncios, liga a conta no separador Anúncios e regista os pagamentos à Meta em baixo.</p>}
    </div>
  );
}
