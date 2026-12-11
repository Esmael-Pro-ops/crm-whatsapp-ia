"use client";

import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Bd } from "@/lib/tipos";
import { CATEGORIAS_DESPESA, type CargaEntregador, type ConfigFinancas, type LinhaEntregador, type LinhaMeta, type Dashboard, type GanhosEntregador, type Lancamento, type LinhaStock, type TipoLancamento } from "@/lib/financas";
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
  graficos?: {
    metaHoje: LinhaMeta[];
    comEntregador: LinhaEntregador[];
    porProduto: { produto: string; valor: number; unidades: number }[];
    cargas: CargaEntregador[];
  };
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
              <p className="text-[12px] opacity-75">
                {d.config.acertoCaixa
                  ? `Acertado a ${new Date(d.config.acertoCaixa.em).toLocaleDateString("pt-PT")} com ${kz(d.config.acertoCaixa.valor)}; desde aí, cada entrada e saída.`
                  : "Tudo o que entrou menos tudo o que saiu, desde o início."}
              </p>
              <AcertarCaixa feito={carregar} />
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

          {d.graficos && (
            <div className="grid gap-3 lg:grid-cols-3">
              <Bloco titulo="Meta diária de hoje">
                <MetaGrafico linhas={d.graficos.metaHoje} />
              </Bloco>
              <Bloco titulo="Produtos com o entregador">
                <EntregadorGrafico linhas={d.graficos.comEntregador} repor={d.config.reporQuando} />
              </Bloco>
              <Bloco titulo={`Faturamento por produto · ${MESES[m - 1]}`}>
                <FaturamentoGrafico linhas={d.graficos.porProduto} kz={kz} />
              </Bloco>
            </div>
          )}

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
            <Bloco titulo="Stock disponível">
              <StockGrafico stock={d.stock} kz={kz} />
              <p className="text-[12px] leading-4 text-secundario">Cada compra soma ao stock e cada entrega entregue tira.</p>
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
          <Recolhivel id="cargas" titulo="Produtos dados ao entregador">
            <CargasEntregador cargas={d.graficos?.cargas ?? []} produtos={d.produtos} hoje={d.hoy} repor={d.config.reporQuando} feito={carregar} />
          </Recolhivel>
          <Recolhivel id="metas" titulo="Metas diárias por produto">
            <MetasDiarias metas={d.config.metasDiarias} produtos={d.produtos} feito={carregar} />
          </Recolhivel>
          <Recolhivel id="importar" titulo="Importar dados de uma planilha">
            <ImportarPlanilha feito={carregar} kz={kz} />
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

// ---- Gráficos ----

const VERDE_ESCURO = "#1f7a4f";
const VERDE_CLARO = "#5fbf8a";
const AMARELO = "var(--color-atencion)";
const VERMELHO = "var(--color-error)";

/** Una barra con fondo: `pct` de 0 a 1 (se corta en 1). */
function BarraPct({ pct, cor, etiqueta }: { pct: number; cor: string; etiqueta: string }) {
  return (
    <div className="relative h-6 overflow-hidden rounded-[6px] bg-lienzo">
      <div className="h-full rounded-[6px] transition-[width]" style={{ width: `${Math.max(0, Math.min(1, pct)) * 100}%`, background: cor }} />
      <span className="absolute inset-y-0 right-2 flex items-center text-[12px] font-medium tabular-nums">{etiqueta}</span>
    </div>
  );
}

function Legenda({ itens }: { itens: [string, string][] }) {
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-secundario">
      {itens.map(([cor, t]) => (
        <span key={t} className="inline-flex items-center gap-1">
          <span aria-hidden className="size-2.5 rounded-[2px]" style={{ background: cor }} />
          {t}
        </span>
      ))}
    </p>
  );
}

/** Lo vendido hoy de cada producto frente a su meta, con los colores de la hoja. */
function MetaGrafico({ linhas }: { linhas: LinhaMeta[] }) {
  if (linhas.length === 0) return <p className="text-[13px] text-secundario">Escreve a meta de cada produto em «Metas diárias», em baixo.</p>;
  const cor = (p: number) => (p >= 1 ? VERDE_ESCURO : p >= 0.9 ? VERDE_CLARO : p >= 0.7 ? AMARELO : VERMELHO);
  const meta = linhas.reduce((s, l) => s + l.meta, 0);
  const vendidas = linhas.reduce((s, l) => s + l.vendidas, 0);
  return (
    <div className="flex flex-col gap-2.5">
      <p className="text-[13px] tabular-nums">
        <strong className="text-[20px]">{vendidas}</strong> de {meta} vendidas hoje · faltam {Math.max(0, meta - vendidas)}
      </p>
      {linhas.map((l) => (
        <div key={l.produto} className="flex flex-col gap-1">
          <p className="flex justify-between text-[13px] tabular-nums">
            <span>{l.produto}</span>
            <span className="text-secundario">
              {l.vendidas}/{l.meta}
            </span>
          </p>
          <BarraPct pct={l.pct} cor={cor(l.pct)} etiqueta={`${Math.round(l.pct * 100)}%`} />
        </div>
      ))}
      <Legenda itens={[[VERMELHO, "< 70%"], [AMARELO, "70–89%"], [VERDE_CLARO, "90–99%"], [VERDE_ESCURO, "100%+"]]} />
    </div>
  );
}

/** Lo que tiene el entregador de cada producto, frente a lo que se le dio. */
function EntregadorGrafico({ linhas, repor }: { linhas: LinhaEntregador[]; repor: number }) {
  if (linhas.length === 0) return <p className="text-[13px] text-secundario">Regista em baixo os produtos que deste ao entregador.</p>;
  const cor = (l: LinhaEntregador) => (l.repor ? VERMELHO : l.pct >= 0.8 ? VERDE_ESCURO : l.pct >= 0.6 ? VERDE_CLARO : AMARELO);
  const total = linhas.reduce((s, l) => s + l.comEle, 0);
  return (
    <div className="flex flex-col gap-2.5">
      <p className="text-[13px] tabular-nums">
        <strong className="text-[20px]">{total}</strong> {total === 1 ? "unidade" : "unidades"} com o entregador
      </p>
      {linhas.map((l) => (
        <div key={l.produto} className="flex flex-col gap-1">
          <p className="flex justify-between text-[13px] tabular-nums">
            <span>{l.produto}</span>
            <span className={l.repor ? "font-medium text-error-texto" : "text-secundario"}>
              {l.comEle}/{l.carregado}
              {l.repor ? " · repor" : ""}
            </span>
          </p>
          <BarraPct pct={l.pct} cor={cor(l)} etiqueta={`${l.comEle} un`} />
        </div>
      ))}
      <Legenda itens={[[VERDE_ESCURO, "80%+"], [VERDE_CLARO, "60–79%"], [AMARELO, "< 60%"], [VERMELHO, `${repor} ou menos: repor`]]} />
    </div>
  );
}

function FaturamentoGrafico({ linhas, kz }: { linhas: { produto: string; valor: number; unidades: number }[]; kz: (n: number) => string }) {
  if (linhas.length === 0) return <p className="text-[13px] text-secundario">Ainda sem vendas entregues neste mês.</p>;
  const maximo = linhas[0].valor || 1;
  const total = linhas.reduce((s, l) => s + l.valor, 0);
  return (
    <div className="flex flex-col gap-2.5">
      {linhas.map((l) => (
        <div key={l.produto} className="flex flex-col gap-1">
          <p className="flex justify-between gap-2 text-[13px] tabular-nums">
            <span className="truncate">{l.produto}</span>
            <span className="shrink-0">
              <strong>{kz(l.valor)}</strong> <span className="text-secundario">· {l.unidades} un · {total > 0 ? Math.round((l.valor / total) * 100) : 0}%</span>
            </span>
          </p>
          <BarraPct pct={l.valor / maximo} cor="var(--color-marca)" etiqueta="" />
        </div>
      ))}
    </div>
  );
}

/** El stock de cada producto en barras: lo que queda frente a lo que se ha comprado. */
function StockGrafico({ stock, kz }: { stock: LinhaStock[]; kz: (n: number) => string }) {
  const linhas = stock.filter((s) => s.comprado > 0 || s.vendido > 0);
  if (linhas.length === 0) return <p className="text-[13px] text-secundario">Regista as compras para ver o stock.</p>;
  const maximo = Math.max(1, ...linhas.map((s) => Math.max(0, s.stock)));
  return (
    <div className="flex flex-col gap-2.5">
      {linhas.map((s) => (
        <div key={s.produto} className="flex flex-col gap-1">
          <p className="flex justify-between gap-2 text-[13px] tabular-nums">
            <span className="truncate">
              {s.produto}
              {s.custoMedio > 0 && <span className="text-[11px] text-secundario"> · custo {kz(s.custoMedio)}</span>}
            </span>
            <span className={`shrink-0 font-medium ${s.stock < 0 ? "text-error-texto" : s.stock <= 5 ? "text-atencion-texto" : ""}`}>{s.stock} un</span>
          </p>
          <BarraPct pct={Math.max(0, s.stock) / maximo} cor={s.stock <= 5 ? AMARELO : "var(--color-conversacion)"} etiqueta="" />
        </div>
      ))}
    </div>
  );
}

// ---- Lo que se registra para los gráficos ----

function useEnviar(feito: () => Promise<void>) {
  const [msg, setMsg] = useState("");
  const [aGuardar, setAGuardar] = useState(false);
  const enviar = async (corpo: unknown, ok: string) => {
    setMsg("");
    setAGuardar(true);
    try {
      await pedir("/api/financas/config", { method: "POST", body: JSON.stringify(corpo) });
      setMsg(ok);
      await feito();
      return true;
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setAGuardar(false);
    }
  };
  return { msg, aGuardar, enviar };
}

const CAMPO = "rounded-[8px] border border-linea bg-white px-3 py-2 text-[14px]";

/** Los productos que se dan al entregador (o que devuelve). Lo que tiene sale de restar lo entregado. */
function CargasEntregador({ cargas, produtos, hoje, repor, feito }: { cargas: CargaEntregador[]; produtos: string[]; hoje: string; repor: number; feito: () => Promise<void> }) {
  const [dia, setDia] = useState(hoje);
  const [produto, setProduto] = useState(produtos[0] ?? "");
  const [qtd, setQtd] = useState("");
  const [devolucao, setDevolucao] = useState(false);
  const [limite, setLimite] = useState(String(repor));
  const { msg, aGuardar, enviar } = useEnviar(feito);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] leading-5 text-secundario">
        Quando dás produtos ao entregador, regista quantos. Cada entrega entregue desconta sozinha e o gráfico mostra quantos ainda tem. Se ele te devolver, marca «Devolução».
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(ev) => {
          ev.preventDefault();
          const n = Number(qtd);
          if (!Number.isInteger(n) || n <= 0) return;
          void enviar({ cargaEntregador: { dia, produto, quantidade: devolucao ? -n : n } }, devolucao ? "Devolução registada." : "Registado.").then((ok) => ok && setQtd(""));
        }}
      >
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Dia
          <input type="date" value={dia} onChange={(e) => setDia(e.target.value)} className={CAMPO} />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Produto
          <select value={produto} onChange={(e) => setProduto(e.target.value)} className={CAMPO}>
            {produtos.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Unidades
          <input inputMode="numeric" value={qtd} onChange={(e) => setQtd(e.target.value.replace(/\D/g, ""))} placeholder="5" className={`${CAMPO} w-24`} />
        </label>
        <label className="flex items-center gap-2 py-2 text-[13px]">
          <input type="checkbox" checked={devolucao} onChange={(e) => setDevolucao(e.target.checked)} className="size-4" />
          Devolução
        </label>
        <button type="submit" disabled={aGuardar || !produto || !qtd} className="cursor-pointer rounded-[8px] bg-tinta px-4 py-2 text-[14px] font-medium text-white disabled:opacity-50">
          Registar
        </button>
      </form>
      {msg && <p className="text-[12px] text-secundario">{msg}</p>}
      {cargas.length > 0 && (
        <ul className="flex flex-col text-[13px]">
          {cargas.map((c) => (
            <li key={c.id} className="flex items-center gap-3 border-t border-linea py-1.5 tabular-nums">
              <span className="w-20 text-secundario">
                {c.dia.slice(8, 10)}/{c.dia.slice(5, 7)}
              </span>
              <span className="flex-1">
                {c.quantidade > 0 ? "Deste" : "Devolveu"} {Math.abs(c.quantidade)}× {c.produto}
              </span>
              <BotaoConfirmar texto="Apagar" confirmar="Sim, apagar" acao={async () => void (await enviar({ apagarCarga: c.id }, "Apagado."))} />
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-wrap items-end gap-2 border-t border-linea pt-3"
        onSubmit={(ev) => {
          ev.preventDefault();
          void enviar({ reporQuando: Number(limite) || 0 }, "Guardado.");
        }}
      >
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Avisar para repor com
          <input inputMode="numeric" value={limite} onChange={(e) => setLimite(e.target.value.replace(/\D/g, ""))} className={`${CAMPO} w-24`} />
        </label>
        <span className="pb-2 text-[13px] text-secundario">unidades ou menos</span>
        <button type="submit" className="cursor-pointer rounded-[8px] border border-linea px-3 py-2 text-[13px] hover:bg-lienzo">
          Guardar
        </button>
      </form>
    </div>
  );
}

/** Las metas de unidades por día de cada producto. */
function MetasDiarias({ metas, produtos, feito }: { metas: ConfigFinancas["metasDiarias"]; produtos: string[]; feito: () => Promise<void> }) {
  const atual = (p: string) => metas.find((m) => m.produto.toLowerCase() === p.toLowerCase())?.meta ?? 0;
  const [valores, setValores] = useState<Record<string, string>>(() => Object.fromEntries(produtos.map((p) => [p, String(atual(p) || "")])));
  const { msg, aGuardar, enviar } = useEnviar(feito);
  const guardar = async () => {
    for (const p of produtos) {
      const n = Number(valores[p] || 0);
      if (n !== atual(p)) await enviar({ metaDiaria: { produto: p, meta: n } }, "Metas guardadas.");
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-secundario">Quantas unidades de cada produto queres vender por dia. Vazio ou 0: sem meta.</p>
      <div className="flex flex-wrap gap-3">
        {produtos.map((p) => (
          <label key={p} className="flex flex-col gap-1 text-[12px] text-secundario">
            {p}
            <input inputMode="numeric" value={valores[p] ?? ""} onChange={(e) => setValores({ ...valores, [p]: e.target.value.replace(/\D/g, "") })} className={`${CAMPO} w-24`} />
          </label>
        ))}
      </div>
      <div>
        <button type="button" disabled={aGuardar} onClick={() => void guardar()} className="cursor-pointer rounded-[8px] bg-tinta px-4 py-2 text-[14px] font-medium text-white disabled:opacity-50">
          Guardar metas
        </button>
      </div>
      {msg && <p className="text-[12px] text-secundario">{msg}</p>}
    </div>
  );
}

interface ItemImportacao {
  chave: string;
  grupo: "venda" | "compra" | "stock" | "despesa" | "meta" | "carga" | "metas";
  dia: string;
  texto: string;
  valor: number | null;
  jaExiste: boolean;
  marcado: boolean;
  precisaUsd?: boolean;
  nota?: string;
}

const GRUPOS: { id: ItemImportacao["grupo"]; nome: string }[] = [
  { id: "venda", nome: "Vendas (entram como entregas entregues)" },
  { id: "compra", nome: "Compras" },
  { id: "stock", nome: "Stock que já havia" },
  { id: "despesa", nome: "Despesas" },
  { id: "meta", nome: "Pagamentos à Meta" },
  { id: "carga", nome: "Produtos com o entregador" },
  { id: "metas", nome: "Metas diárias" },
];

/** Abre o ficheiro preparado da planilha, mostra o que entraria e grava só o que marcares. */
function ImportarPlanilha({ feito, kz }: { feito: () => Promise<void>; kz: (n: number) => string }) {
  const [dados, setDados] = useState<unknown>(null);
  const [itens, setItens] = useState<ItemImportacao[] | null>(null);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [usd, setUsd] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [aGuardar, setAGuardar] = useState(false);

  const abrir = async (f: File | undefined) => {
    setMsg("");
    setItens(null);
    if (!f) return;
    try {
      const json = JSON.parse(await f.text()) as unknown;
      const r = await pedir<{ itens: ItemImportacao[] }>("/api/financas/importar", { method: "POST", body: JSON.stringify({ dados: json }) });
      setDados(json);
      setItens(r.itens);
      setMarcados(new Set(r.itens.filter((i) => i.marcado).map((i) => i.chave)));
    } catch (e) {
      setMsg(e instanceof SyntaxError ? "Esse ficheiro não é o que preparei (tem de ser .json)" : e instanceof Error ? e.message : String(e));
    }
  };

  const importar = async () => {
    setAGuardar(true);
    setMsg("");
    try {
      const dolares = Object.fromEntries(Object.entries(usd).map(([k, v]) => [k, Number(v.replace(",", "."))]));
      const r = await pedir<{ feitos: number; saltados: string[] }>("/api/financas/importar", {
        method: "POST",
        body: JSON.stringify({ dados, aplicar: true, escolhidos: [...marcados], usd: dolares }),
      });
      setMsg(`Importados ${r.feitos} registos.${r.saltados.length ? ` Ficaram de fora: ${r.saltados.join("; ")}.` : ""}`);
      setItens(null);
      await feito();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setAGuardar(false);
    }
  };

  const alternar = (k: string) => {
    const n = new Set(marcados);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    setMarcados(n);
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] leading-5 text-secundario">
        Escolhe o ficheiro .json que preparei a partir da tua planilha. Primeiro vês tudo o que entraria; o que já está no CRM fica desmarcado para não duplicar.
      </p>
      <input type="file" accept=".json,application/json" onChange={(e) => void abrir(e.target.files?.[0])} className="text-[13px]" />
      {itens && (
        <>
          {GRUPOS.map((g) => {
            const lista = itens.filter((i) => i.grupo === g.id);
            if (lista.length === 0) return null;
            return (
              <div key={g.id} className="flex flex-col">
                <p className="pb-1 text-[13px] font-medium">
                  {g.nome} <span className="font-normal text-secundario">({lista.length})</span>
                </p>
                <ul className="flex flex-col">
                  {lista.map((i) => (
                    <li key={i.chave} className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-linea py-1.5 text-[13px] ${i.jaExiste ? "opacity-55" : ""}`}>
                      <input type="checkbox" checked={marcados.has(i.chave)} disabled={i.jaExiste} onChange={() => alternar(i.chave)} className="size-4" aria-label={i.texto} />
                      <span className="w-12 shrink-0 text-secundario tabular-nums">{i.dia ? `${i.dia.slice(8, 10)}/${i.dia.slice(5, 7)}` : ""}</span>
                      <span className="min-w-0 flex-1">
                        {i.texto}
                        {(i.nota || i.jaExiste) && <span className="block text-[11px] text-secundario">{i.jaExiste ? (i.nota ?? "Já está no CRM") : i.nota}</span>}
                      </span>
                      {i.precisaUsd && !i.jaExiste && (
                        <input
                          inputMode="decimal"
                          placeholder="USD"
                          aria-label="Dólares pagos"
                          value={usd[i.chave] ?? ""}
                          onChange={(e) => setUsd({ ...usd, [i.chave]: e.target.value })}
                          className="w-20 rounded-[6px] border border-linea bg-white px-2 py-1 text-[13px]"
                        />
                      )}
                      {i.valor !== null && <span className="shrink-0 font-medium tabular-nums">{kz(i.valor)}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={aGuardar || marcados.size === 0}
              onClick={() => void importar()}
              className="cursor-pointer rounded-[8px] bg-tinta px-4 py-2 text-[14px] font-medium text-white disabled:opacity-50"
            >
              {aGuardar ? "A importar…" : `Importar ${marcados.size} ${marcados.size === 1 ? "registo" : "registos"}`}
            </button>
            <span className="text-[12px] text-secundario">Podes importar o mesmo ficheiro outra vez: o que já entrou não se duplica.</span>
          </div>
        </>
      )}
      {msg && <p className="text-[13px]">{msg}</p>}
    </div>
  );
}

/** Escrever o dinheiro que há de verdade na caixa: o CRM guarda a diferença e segue daí. */
function AcertarCaixa({ feito }: { feito: () => Promise<void> }) {
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState("");
  const [erro, setErro] = useState("");
  if (!aberto) {
    return (
      <button type="button" onClick={() => setAberto(true)} className="mt-2 cursor-pointer rounded-[8px] border border-white/30 px-2.5 py-1 text-[12px] hover:bg-white/10">
        Acertar com o dinheiro real
      </button>
    );
  }
  const n = Number(valor.replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
  const guardar = async () => {
    setErro("");
    try {
      await pedir("/api/financas/config", { method: "POST", body: JSON.stringify({ saldoCaixaReal: n }) });
      setAberto(false);
      setValor("");
      await feito();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <p className="text-[12px] opacity-75">Quanto dinheiro tens hoje, de verdade? (faz isto depois de importar a planilha)</p>
      <div className="flex gap-2">
        <input
          autoFocus
          inputMode="decimal"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          placeholder="39 720,08"
          className="w-36 rounded-[8px] border border-white/30 bg-transparent px-2.5 py-1.5 text-[14px] text-white placeholder:text-white/40"
        />
        <button type="button" disabled={!Number.isFinite(n) || valor.trim() === ""} onClick={() => void guardar()} className="cursor-pointer rounded-[8px] bg-white px-3 py-1.5 text-[13px] font-medium text-tinta disabled:opacity-50">
          Guardar
        </button>
        <button type="button" onClick={() => setAberto(false)} className="cursor-pointer px-2 text-[13px] opacity-75">
          Cancelar
        </button>
      </div>
      {erro && <p className="text-[12px] text-error">{erro}</p>}
    </div>
  );
}
