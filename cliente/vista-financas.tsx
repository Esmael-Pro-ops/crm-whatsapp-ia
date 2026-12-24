"use client";

import {
  Bike,
  Building2,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Coins,
  CreditCard,
  Landmark,
  type LucideIcon,
  Megaphone,
  Package,
  Pencil,
  Receipt,
  ShoppingCart,
  Sparkles,
  Trash2,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Bd } from "@/lib/tipos";
import { CATEGORIAS_DESPESA, dataCompleta, ehDataCompleta, somarDias, type CargaEntregador, type ConfigFinancas, type LinhaEntregador, type LinhaMeta, type Dashboard, type DespesaFixaEstado, type DespesaFixaPendente, type DinheiroLivre, type GanhosEntregador, type Lancamento, type LinhaStock, type MovimentoRedotPay, type TaxaAdicionalSemana, type TipoLancamentoManual } from "@/lib/financas";
import { formatoImporte } from "@/lib/regional";
import { Contador, GRADIENTE_H, GRADIENTE_V, Kpi, Painel } from "./pecas-dashboard";
import { useNegocio } from "./negocio";

// El dashboard: el beneficio real del mes (ventas − coste de producto − entregadores − anuncios −
// gastos), la caja, lo que se debe a cada entregador, el stock y los lanzamientos a mano.

interface Dados {
  mes: string;
  dia: string | null;
  hoy: string;
  dashboard: Dashboard;
  saldoCaixa: number;
  comEntregadores: number;
  reparticao?: { comEntregadores: number; emMaoComigo: number; fechoPendente: number; naConta: number };
  ultimosDepositos?: { valor: number; ts: number }[];
  ultimosFechosTpa?: { valor: number; ts: number }[];
  dinheiroLivre?: DinheiroLivre;
  redotpay?: { saldoCentimos: number; cambioMedio: number; movimentos: MovimentoRedotPay[] };
  taxaAdicionalSemana?: TaxaAdicionalSemana;
  despesasFixasPendentes?: DespesaFixaPendente[];
  despesasFixas?: DespesaFixaEstado[];
  entregadores: GanhosEntregador[];
  lancamentos: Lancamento[];
  despesasLancadas?: Lancamento[];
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
    porDia: { dia: string; valor: number; entregas: number }[];
    cargas: CargaEntregador[];
  };
  meta?: {
    porPagar: { usd: number; kz: number } | null;
    cambioAtual: number;
    pagamentos: { id: string; dia: string; usd: number; kz: number; cambio: number; redotpay?: boolean }[];
  };
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** Cêntimos de dólar como «$20,00» (o saldo RedotPay vive em dólares, à parte da caixa). */
const dolar = (centimos: number) => `$${(centimos / 100).toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** «dezembro/2026» para o pagamento antigo de que só se sabe o mês, sem inventar o dia. */
function mesCompleto(mes: string): string {
  const nome = MESES[Number(mes.slice(5, 7)) - 1];
  return nome ? `${nome}/${mes.slice(0, 4)}` : mes;
}

/** A linha de datas de uma despesa fixa, sempre com a data completa (dd/mm/aaaa). */
function textoDatasDespesaFixa(e: DespesaFixaEstado, hoje: string): string {
  const ultimo = e.ultimoPagamentoDia
    ? `Último pagamento em ${dataCompleta(e.ultimoPagamentoDia)}`
    : e.ultimoPagamentoMes
      ? `Último pagamento em ${mesCompleto(e.ultimoPagamentoMes)} (registo antigo, sem dia exato)`
      : null;
  if (e.estado === "a_pagar") return [ultimo, `A pagar desde ${dataCompleta(e.dataDevida)}`].filter(Boolean).join(" · ");
  if (e.estado === "paga") {
    const pago = e.ultimoPagamentoDia
      ? `Pago em ${dataCompleta(e.ultimoPagamentoDia)}`
      : e.ultimoPagamentoMes
        ? `Pago em ${mesCompleto(e.ultimoPagamentoMes)} (registo antigo, sem dia exato)`
        : "Pago";
    return e.dataDevida > hoje ? `${pago} · Volta a pagar em ${dataCompleta(e.dataDevida)}` : pago;
  }
  return [ultimo, `Fica a pagar em ${dataCompleta(e.dataDevida)}`].filter(Boolean).join(" · ");
}
const TIPOS: { id: TipoLancamentoManual; texto: string }[] = [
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
  // Um dia em concreto (opcional): o básico é o mês.
  const [dia, setDia] = useState<string | null>(null);
  const [escolherDia, setEscolherDia] = useState(false);
  const [diaEscolhido, setDiaEscolhido] = useState("");
  const [d, setD] = useState<Dados | null>(null);
  const [saldoAberto, setSaldoAberto] = useState(false);
  const [empresaMinimizado, setEmpresaMinimizado] = useState(false);
  const [erro, setErro] = useState("");

  const carregar = useCallback(async () => {
    try {
      setD(await pedir<Dados>(dia ? `/api/financas?dia=${dia}` : `/api/financas?mes=${mes}`));
      setErro("");
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    }
  }, [mes, dia]);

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

  // Valor real inserido (total ou parcial): o servidor regista exatamente esse e o resto
  // fica a dever/em mão. A chave nasce ao abrir o formulário: duplo clique/retry não duplica.
  const pagar = async (nome: string, valorEsperado: number, chaveIdempotencia: string) => {
    await pedir("/api/financas/pagar", { method: "POST", body: JSON.stringify({ entregador: nome, valorEsperado, chaveIdempotencia }) });
    await carregar();
  };

  const depositar = async (valorEsperado: number, chaveIdempotencia: string) => {
    await pedir("/api/financas/deposito", { method: "POST", body: JSON.stringify({ valorEsperado, chaveIdempotencia }) });
    await carregar();
  };

  const [a, m] = mes.split("-").map(Number);
  const r = d?.dashboard;
  const titulo = dia ? `${Number(dia.slice(8, 10))} de ${MESES[Number(dia.slice(5, 7)) - 1]}` : `${MESES[m - 1]} ${a}`;
  const irMes = (n: number) => {
    setDia(null);
    setMes(mudarMes(mes, n));
  };
  // Só aplica quando ele acaba de escrever (Enter, sair do campo ou «Ver»): aplicar a cada
  // tecla fechava o campo no primeiro dígito — escrever 10 parava no dia 1.
  const aplicarDia = () => {
    if (!ehDataCompleta(diaEscolhido)) return;
    setDia(diaEscolhido);
    setMes(diaEscolhido.slice(0, 7));
    setEscolherDia(false);
  };
  return (
    <section className="flex flex-col gap-4" aria-label="Dashboard">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-full border border-linea bg-white p-1 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
          <button type="button" onClick={() => irMes(-1)} className="cursor-pointer rounded-full p-2 hover:bg-lienzo" aria-label="Mês anterior">
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <p className="min-w-36 text-center text-[15px] font-semibold capitalize">{titulo}</p>
          <button type="button" onClick={() => irMes(1)} className="cursor-pointer rounded-full p-2 hover:bg-lienzo" aria-label="Mês seguinte">
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
        {dia ? (
          <button type="button" onClick={() => setDia(null)} className="flex cursor-pointer items-center gap-1.5 rounded-full bg-tinta px-3 py-2 text-[13px] font-medium text-white">
            Ver o mês <X className="size-3.5" aria-hidden />
          </button>
        ) : escolherDia ? (
          <span className="flex items-center gap-1.5">
            <input
              type="date"
              autoFocus
              value={diaEscolhido}
              onChange={(e) => setDiaEscolhido(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") aplicarDia();
                if (e.key === "Escape") setEscolherDia(false);
              }}
              onBlur={() => (ehDataCompleta(diaEscolhido) ? aplicarDia() : setEscolherDia(false))}
              aria-label="Dia a ver"
              className="rounded-full border border-linea bg-white px-3 py-1.5 text-[14px]"
            />
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={aplicarDia}
              className="cursor-pointer rounded-full bg-tinta px-3 py-2 text-[13px] font-medium text-white"
            >
              Ver
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setEscolherDia(false)}
              aria-label="Cancelar escolha do dia"
              className="cursor-pointer rounded-full border border-linea bg-white p-2 hover:bg-lienzo"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => {
              setDiaEscolhido(d?.hoy ?? `${mes}-01`);
              setEscolherDia(true);
            }}
            className="flex cursor-pointer items-center gap-1.5 rounded-full border border-linea bg-white px-3 py-2 text-[13px] hover:bg-lienzo"
          >
            <CalendarDays className="size-4" aria-hidden /> Dia
          </button>
        )}
      </div>

      {erro && (
        <p role="alert" className="text-[13px] text-error-texto">
          {erro}
        </p>
      )}

      {d && r && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className={`dash-entra relative col-span-2 overflow-hidden rounded-[16px] bg-gradient-to-br from-[#14213d] to-[#0b1324] px-5 py-5 text-[#ffffff] shadow-[0_8px_24px_rgba(11,19,36,0.25)] ${saldoAberto ? "lg:col-span-4" : "lg:col-span-1"}`}>
              <div aria-hidden className="absolute -top-10 -right-10 size-32 rounded-full bg-[#f97316]/25 blur-2xl" />
              <div className="relative flex items-center gap-2 pr-8">
                <button type="button" aria-expanded={saldoAberto} onClick={() => setSaldoAberto(!saldoAberto)} className="flex cursor-pointer items-center gap-2 text-left">
                  <span className="flex items-center gap-2 text-[15px] font-bold tracking-wide text-[#ffffff]">
                    <span className="flex size-8 items-center justify-center rounded-[10px] bg-[#f97316] text-[#ffffff]">
                      <Wallet className="size-4" aria-hidden />
                    </span>
                    Saldo de caixa
                  </span>
                </button>
                <BotaoMinimizar titulo="Saldo de caixa" minimizado={!saldoAberto} alternar={() => setSaldoAberto(!saldoAberto)} claro />
              </div>
              <button type="button" aria-expanded={saldoAberto} onClick={() => setSaldoAberto(!saldoAberto)} className="relative mt-1 block cursor-pointer text-left">
                <span className="block text-[32px] leading-9 font-bold text-[#ffffff] tabular-nums">
                  <Contador valor={d.saldoCaixa} formato={kz} />
                </span>
                {!saldoAberto && <span className="mt-1 block text-[13px] text-[#ffffff]/80">Toca para ver onde está e o Dinheiro livre</span>}
              </button>
              {saldoAberto && (
                <>
                  <AcertarCaixa feito={carregar} />
                  <div className="zona-clara relative mt-4 grid gap-3 text-tinta sm:grid-cols-2 lg:grid-cols-3">
                    <CartaoEntregadores total={d.comEntregadores} kz={kz} feito={carregar} bd={bd} />
                    {d.reparticao && (
                      <>
              <div className="dash-entra rounded-[16px] border px-4 py-4 text-tinta shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:-translate-y-0.5 hover:shadow-[0_8px_20px_rgba(0,0,0,0.08)]" style={{ background: "color-mix(in oklab, #2f9e6e 13%, #ffffff)", borderColor: "color-mix(in oklab, #2f9e6e 38%, #ffffff)", animationDelay: "270ms" }}>
                <div className="flex items-center gap-2">
                  <span className="flex size-8 items-center justify-center rounded-[10px]" style={{ background: "color-mix(in oklab, #2f9e6e 16%, transparent)", color: "#2f9e6e" }}>
                    <Building2 className="size-4" aria-hidden />
                  </span>
                  <p className="text-[13px] font-semibold text-tinta">Com a empresa</p>
                  <BotaoMinimizar titulo="Com a empresa" minimizado={empresaMinimizado} alternar={() => setEmpresaMinimizado(!empresaMinimizado)} />
                </div>
                <p className="mt-2 text-[22px] leading-7 font-bold tabular-nums">
                  <Contador valor={d.reparticao.emMaoComigo} formato={kz} />
                </p>
                {!empresaMinimizado && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <BotaoValorReal
                    disabled={d.reparticao.emMaoComigo <= 0}
                    texto="Depositei"
                    pergunta="Quanto depositei?"
                    rotulo="Quanto depositei"
                    total={d.reparticao.emMaoComigo}
                    kz={kz}
                    acao={(valor, chave) => depositar(valor, chave)}
                  />
                  {d.ultimosDepositos?.[0] && (
                    <span className="text-[13px] text-secundario tabular-nums">
                      Último depósito: {kz(d.ultimosDepositos[0].valor)} ·{" "}
                      {new Date(d.ultimosDepositos[0].ts).toLocaleDateString("pt-PT", { day: "2-digit", month: "2-digit" })}
                    </span>
                  )}
                </div>
                )}
              </div>
                      <CartaoFechoPendente pendente={d.reparticao.fechoPendente} ultimo={d.ultimosFechosTpa?.[0]} kz={kz} feito={carregar} />
                      <Kpi icone={Landmark} titulo="Na conta bancária" valor={d.reparticao.naConta} kz={kz} cor="#3b82c4" atraso={300} minimizavel tituloForte fundoTintado />
                      </>
                    )}
                    {d.dinheiroLivre && <CartaoDinheiroLivre livre={d.dinheiroLivre} kz={kz} />}
                    {d.taxaAdicionalSemana && <CartaoTaxaAdicionalSemana taxa={d.taxaAdicionalSemana} kz={kz} />}
                  </div>
                </>
              )}
            </div>
            <Kpi icone={CreditCard} titulo="Saldo RedotPay" valor={dolar(d.redotpay?.saldoCentimos ?? 0)} cor="#7c6aae" atraso={90} />
            <Kpi icone={TrendingUp} titulo="Faturamento" valor={r.faturamento} kz={kz} cor="#f97316" atraso={60} />
            <Kpi icone={Coins} titulo={r.lucro < 0 ? "Prejuízo" : "Lucro líquido"} valor={r.lucro} kz={kz} cor={r.lucro < 0 ? "#e0584b" : "#2f9e6e"} atraso={120} destaque={r.lucro < 0 ? "mal" : "ok"} />
            <Kpi icone={Package} titulo="Entregas" valor={r.entregasEntregues} cor="#3b82c4" atraso={180} />
            <Kpi icone={Megaphone} titulo="Anúncios" valor={r.anuncios} kz={kz} cor="#3b82c4" atraso={300} />
            <Kpi icone={Receipt} titulo="Despesas" valor={r.despesas} kz={kz} cor="#a3a9b5" atraso={360} />
            {d.meta?.porPagar && d.meta.porPagar.kz > 0 ? (
              <Kpi icone={CircleAlert} titulo="Por pagar à Meta" valor={d.meta.porPagar.kz} kz={kz} cor="#e0584b" atraso={420} destaque="mal" />
            ) : (
              <Kpi icone={ShoppingCart} titulo="Compras" valor={r.compras} kz={kz} cor="#d9932f" atraso={420} />
            )}
          </div>

          {d.graficos && (
            <Painel titulo="Faturamento por dia" atraso={120}>
              <GraficoDiario
                dias={d.graficos.porDia}
                kz={kz}
                selecionado={dia}
                escolher={(x) => {
                  setDia(x === dia ? null : x);
                  setMes(x.slice(0, 7));
                }}
              />
            </Painel>
          )}

          {d.graficos && (
            <div className="grid gap-3 lg:grid-cols-3">
              <Painel titulo={dia ? "Meta diária do dia" : "Meta diária de hoje"} atraso={160}>
                <MetaGrafico linhas={d.graficos.metaHoje} />
              </Painel>
              <Painel titulo="Produtos com o entregador" atraso={200}>
                <EntregadorGrafico linhas={d.graficos.comEntregador} />
              </Painel>
              <Painel titulo="Faturamento por produto" atraso={240}>
                <FaturamentoGrafico linhas={d.graficos.porProduto} kz={kz} />
              </Painel>
            </div>
          )}

          <div className="grid gap-3 lg:grid-cols-2">
            <Painel titulo="Stock disponível" atraso={280}>
              <StockGrafico stock={d.stock} aoAjustar={carregar} />
            </Painel>
            <Painel titulo="Despesas por categoria" atraso={320}>
              {r.porCategoria.length === 0 ? (
                <p className="text-[13px] text-secundario">—</p>
              ) : (
                r.porCategoria.map((c) => <Barra key={c.categoria} nome={c.categoria} valor={c.valor} maximo={r.porCategoria[0].valor} kz={kz} />)
              )}
            </Painel>
          </div>

          <Recolhivel id="lancamentos" titulo={`Lançamentos de ${MESES[m - 1]} (${d.lancamentos.length})`}>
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
                      <p className="truncate text-[14px]">{l.tipo === "compra" ? `${l.quantidade > 0 ? `${l.quantidade}× ` : ""}${l.produto || l.descricao}` : l.tipo === "ajuste" ? l.produto : l.descricao}</p>
                      <p className="truncate text-[12px] text-secundario">
                        {l.tipo === "compra"
                          ? `Compra${l.fornecedor ? ` · ${l.fornecedor}` : ""}${l.produto && l.descricao ? ` · ${l.descricao}` : ""}`
                          : l.tipo === "ajuste" || l.tipo === "redotpay"
                            ? l.tipo === "redotpay"
                              ? l.categoria
                              : l.descricao
                            : l.tipo === "despesa"
                              ? `Despesa · ${l.categoria}${l.id.startsWith("fixa-") ? " · fixa" : ""}`
                              : `Entrada${l.categoria ? ` · ${l.categoria}` : ""}`}
                      </p>
                    </div>
                    <span className={`shrink-0 text-[14px] font-medium tabular-nums ${l.tipo === "entrada" ? "text-ok-texto" : ""}`}>
                      {l.tipo === "ajuste"
                        ? `${l.quantidade > 0 ? "+" : "−"}${Math.abs(l.quantidade)} un`
                        : l.tipo === "redotpay"
                          ? `${l.quantidade >= 0 ? "+" : "−"}${dolar(Math.abs(l.quantidade))}${l.valor > 0 ? ` · −${kz(l.valor)}` : ""}`
                          : `${l.tipo === "entrada" ? "+" : "−"}${kz(l.valor)}`}
                    </span>
                    {l.categoria === "Pagamento a entregadores" ? (
                      <span className="shrink-0 rounded-full bg-lienzo px-2 py-0.5 text-[11px] text-secundario" title="Nasceu do botão Paguei; não se apaga sozinha">
                        Paguei
                      </span>
                    ) : (
                      <button type="button" onClick={() => void apagar(l.id)} aria-label="Apagar lançamento" className="cursor-pointer rounded-[8px] p-1.5 text-secundario hover:bg-fondo hover:text-error-texto">
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Bloco>
          </Recolhivel>

          <Painel titulo="Pagamento dos entregadores">
            {d.entregadores.length === 0 ? (
              <p className="text-[13px] text-secundario">—</p>
            ) : (
              <ul className="flex flex-col">
                {d.entregadores.map((g) => (
                  <li key={g.entregador} className="flex items-center gap-3 border-t border-linea py-2.5 first:border-t-0">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-lienzo">
                      <Bike className="size-4" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-medium">{g.entregador}</p>
                      <p className="text-[12px] text-secundario tabular-nums">
                        {g.entregasSemana} {g.entregasSemana === 1 ? "entrega" : "entregas"}
                      </p>
                    </div>
                    <p className="text-[16px] font-semibold tabular-nums">{kz(g.aReceber)}</p>
                    <BotaoValorReal disabled={g.aReceber <= 0} texto="Paguei" pergunta={`Quanto já paguei a ${g.entregador}?`} rotulo={`Quanto já paguei a ${g.entregador}`} total={g.aReceber} kz={kz} acao={(valor, chave) => pagar(g.entregador, valor, chave)} />
                  </li>
                ))}
              </ul>
            )}
          </Painel>

          {(d.despesasFixas?.length || d.despesasFixasPendentes?.length || d.config.despesasFixas.length) ? (
            <Painel titulo="Despesas fixas">
              {!d.despesasFixas?.length && !d.despesasFixasPendentes?.length ? (
                <p className="text-[13px] text-secundario">Nada a pagar agora. Depois de pagares uma, ela volta a aparecer 25 dias depois.</p>
              ) : (
                <ul className="flex flex-col">
                  {(d.despesasFixas ?? []).map((e) => {
                    const pendente = e.estado === "a_pagar" ? d.despesasFixasPendentes?.find((p) => p.id === e.id) : undefined;
                    return pendente ? (
                      <LinhaDespesaFixaPendente key={`${e.id}-${e.ciclo}`} pendente={pendente} estado={e} hoje={d.hoy} cambioHoje={d.cambioHoje} kz={kz} feito={carregar} />
                    ) : (
                      <LinhaDespesaFixaEstado key={`${e.id}-${e.ciclo}`} estado={e} hoje={d.hoy} kz={kz} feito={carregar} />
                    );
                  })}
                  {!d.despesasFixas?.length &&
                    d.despesasFixasPendentes?.map((p) => <LinhaDespesaFixaPendente key={`${p.id}-${p.ciclo}`} pendente={p} hoje={d.hoy} cambioHoje={d.cambioHoje} kz={kz} feito={carregar} />)}
                </ul>
              )}
            </Painel>
          ) : null}

          {/* Em baixo: o que se regista. Abre e fecha como nas Entregas. */}
          <Recolhivel id="lancar" titulo="Registar compra, despesa ou entrada">
            <NovoLancamento produtos={d.produtos} fornecedores={d.fornecedores} hoje={d.hoy} despesas={d.despesasLancadas ?? []} kz={kz} apagar={apagar} feito={carregar} />
          </Recolhivel>
          <Recolhivel id="meta" titulo="Pagamentos à Meta (anúncios)" detalhe={d.meta?.porPagar && d.meta.porPagar.kz > 0 ? `Por pagar: ${kz(d.meta.porPagar.kz)}` : undefined}>
            <PagamentosMeta meta={d.meta} redotpay={d.redotpay} hoje={d.hoy} kz={kz} feito={carregar} />
          </Recolhivel>
          <Recolhivel id="redotpay" titulo="Saldo RedotPay" detalhe={dolar(d.redotpay?.saldoCentimos ?? 0)}>
            <SaldoRedotPay redotpay={d.redotpay} hoje={d.hoy} kz={kz} feito={carregar} />
          </Recolhivel>
          <Recolhivel id="historico-redotpay" titulo="Histórico RedotPay">
            <HistoricoRedotPay redotpay={d.redotpay} kz={kz} feito={carregar} />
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
            <Ajustes config={d.config} estadosFixas={d.despesasFixas} hoje={d.hoy} cambioHoje={d.cambioHoje} kz={kz} feito={carregar} />
          </Recolhivel>
        </>
      )}
    </section>
  );
}

/**
 * Cartão Saldo RedotPay, sozinho: saldo em dólares à parte do Saldo de caixa, adicionar saldo
 * (desconta dólares × câmbio da caixa) e ajustar para o real da app. O pagamento à Meta vive
 * no sítio dos pagamentos e o histórico tem secção própria.
 */
function SaldoRedotPay({ redotpay, hoje, kz, feito }: { redotpay: Dados["redotpay"]; hoje: string; kz: (n: number) => string; feito: () => Promise<void> }) {
  const [dia, setDia] = useState(hoje);
  const [usdCarga, setUsdCarga] = useState("");
  const [cambio, setCambio] = useState("");
  const [saldoFinal, setSaldoFinal] = useState("");
  const [msg, setMsg] = useState("");
  const [aGuardar, setAGuardar] = useState(false);
  // Uma chave por formulário, nascida ao abrir: duplo clique/retry não duplica o movimento.
  const chaves = useRef({ carregamento: crypto.randomUUID(), ajuste: crypto.randomUUID() });
  const n = (s: string) => Number(s.replace(/\s/g, "").replace(",", "."));
  const saldoCentimos = redotpay?.saldoCentimos ?? 0;
  const kzCarga = n(usdCarga) > 0 && n(cambio) > 0 ? Math.round(n(usdCarga) * n(cambio)) : 0;
  const campo = "rounded-[8px] border border-linea bg-white px-3 py-2 text-[14px]";
  const enviar = async (acao: "carregamento" | "ajuste", corpo: Record<string, unknown>, ok: string, limpar: () => void) => {
    setMsg("");
    setAGuardar(true);
    try {
      await pedir("/api/financas/redotpay", { method: "POST", body: JSON.stringify({ acao, dia, chaveIdempotencia: chaves.current[acao], ...corpo }) });
      chaves.current[acao] = crypto.randomUUID();
      limpar();
      setMsg(ok);
      await feito();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setAGuardar(false);
    }
  };
  return (
    <Bloco titulo="Saldo RedotPay">
      <div className="rounded-[10px] bg-lienzo px-3 py-2.5">
        <p className="text-[13px] text-secundario">Saldo registado na RedotPay (à parte do Saldo de caixa)</p>
        <p className="text-[20px] font-medium tabular-nums">
          {dolar(saldoCentimos)}
          {redotpay && redotpay.cambioMedio > 0 && <span className="text-[14px] font-normal text-secundario"> · câmbio médio {kz(Math.round(redotpay.cambioMedio))}/USD</span>}
        </p>
        <p className="text-[12px] text-secundario">Adicionar saldo desconta os Kz da caixa. O pagamento à Meta regista-se em «Pagamentos à Meta» e sai deste saldo.</p>
      </div>

      <label className="flex flex-col gap-1 text-[12px] text-secundario">
        Dia
        <input type="date" value={dia} onChange={(e) => setDia(e.target.value)} className={`${campo} w-44`} />
      </label>

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!(n(usdCarga) > 0)) return setMsg("Escreve quantos dólares compraste");
          if (!(n(cambio) > 0)) return setMsg("Escreve o câmbio que pagaste (Kz por dólar)");
          void enviar("carregamento", { usd: n(usdCarga), cambio: n(cambio) }, "Saldo adicionado.", () => {
            setUsdCarga("");
            setCambio("");
          });
        }}
      >
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Adicionar saldo — dólares comprados
          <input inputMode="decimal" value={usdCarga} onChange={(e) => setUsdCarga(e.target.value)} placeholder="20" className={`${campo} w-32`} />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Câmbio que pagaste (Kz/$)
          <input inputMode="decimal" value={cambio} onChange={(e) => setCambio(e.target.value)} placeholder="1200" className={`${campo} w-32`} />
        </label>
        <button type="submit" disabled={aGuardar} className="cursor-pointer rounded-[8px] bg-tinta px-4 py-2 text-[14px] font-medium text-white disabled:opacity-50">
          Adicionar saldo
        </button>
        {kzCarga > 0 && <p className="w-full text-[12px] text-secundario">Sai do Saldo de caixa: {kz(kzCarga)}</p>}
      </form>


      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!(n(saldoFinal) >= 0) || saldoFinal.trim() === "") return setMsg("Escreve o saldo real que tens na app RedotPay, em dólares");
          void enviar("ajuste", { saldoFinalUsd: n(saldoFinal) }, "Saldo ajustado.", () => setSaldoFinal(""));
        }}
      >
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Ajustar saldo — saldo real na app (dólares)
          <input inputMode="decimal" value={saldoFinal} onChange={(e) => setSaldoFinal(e.target.value)} placeholder="17,50" className={`${campo} w-36`} />
        </label>
        <button type="submit" disabled={aGuardar} className="cursor-pointer rounded-[8px] border border-linea bg-white px-4 py-2 text-[14px] font-semibold disabled:opacity-50">
          Ajustar saldo
        </button>
        <p className="w-full text-[12px] text-secundario">Só corrige o registado para o real da app; não mexe na caixa nem é um carregamento.</p>
      </form>

      {msg && <p className="text-[12px] text-secundario">{msg}</p>}

    </Bloco>
  );
}

/**
 * Histórico próprio da RedotPay, à parte: carregamentos, pagamentos à Meta e ajustes, com
 * Apagar para erros (os totais recalculam; apagar saldo já gasto recusa no servidor).
 */
function HistoricoRedotPay({ redotpay, kz, feito }: { redotpay: Dados["redotpay"]; kz: (n: number) => string; feito: () => Promise<void> }) {
  const [msg, setMsg] = useState("");
  const apagarMovimento = async (id: string) => {
    setMsg("");
    try {
      await pedir(`/api/financas/redotpay?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      setMsg("Movimento apagado.");
      await feito();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };
  const rotuloMovimento = (m: MovimentoRedotPay) =>
    m.tipo === "carregamento" ? "Carregamento" : m.tipo === "pagamento" ? "Pagamento à Meta" : "Ajuste de saldo";
  return (
    <Bloco titulo="Histórico RedotPay">
      {redotpay && redotpay.movimentos.length > 0 ? (
        <ul className="flex flex-col text-[13px]">
          {redotpay.movimentos.map((m) => (
            <li key={m.id} className="flex items-center gap-3 border-t border-linea py-1.5 tabular-nums">
              <span className="w-20 shrink-0 text-secundario">
                {m.dia.slice(8, 10)}/{m.dia.slice(5, 7)}/{m.dia.slice(2, 4)}
              </span>
              <span className="min-w-0 flex-1">
                {rotuloMovimento(m)} · {m.usdCentimos >= 0 ? "+" : "−"}
                {dolar(Math.abs(m.usdCentimos))}
                {m.tipo === "carregamento" && (
                  <span className="text-secundario">
                    {" "}
                    a {kz(Math.round(m.cambio))}/$ · saiu {kz(m.kz)} da caixa
                  </span>
                )}
              </span>
              <BotaoConfirmar texto="Apagar" confirmar="Sim, apagar" acao={() => apagarMovimento(m.id)} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-secundario">Ainda sem movimentos. Adiciona saldo no cartão «Saldo RedotPay».</p>
      )}
      {msg && <p className="text-[12px] text-secundario">{msg}</p>}
    </Bloco>
  );
}

/**
 * Pagamentos à Meta (anúncios), no sítio deles — um só caminho: regista-se em dólares e o
 * valor sai automaticamente do saldo RedotPay, ao câmbio médio dos carregamentos, sem mexer
 * outra vez no Saldo de caixa. Sem saldo suficiente recusa: a dívida fica acumulada na Meta
 * até carregar a RedotPay. Pagamentos antigos (antes da RedotPay) continuam listados.
 */
function PagamentosMeta({ meta, redotpay, hoje, kz, feito }: { meta: Dados["meta"]; redotpay: Dados["redotpay"]; hoje: string; kz: (n: number) => string; feito: () => Promise<void> }) {
  const [dia, setDia] = useState(hoje);
  const [usd, setUsd] = useState("");
  const [msg, setMsg] = useState("");
  const [aGuardar, setAGuardar] = useState(false);
  const chave = useRef(crypto.randomUUID());
  const n = (s: string) => Number(s.replace(/\s/g, "").replace(",", "."));
  const usdN = n(usd);
  const saldoCentimos = redotpay?.saldoCentimos ?? 0;
  const cambioMedio = redotpay?.cambioMedio ?? 0;
  const custoKz = usdN > 0 && cambioMedio > 0 ? Math.round(usdN * cambioMedio) : 0;
  const dolarUsd = (v: number) => `${v.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;
  const campo = "rounded-[8px] border border-linea bg-white px-3 py-2 text-[14px]";
  const registar = async () => {
    setMsg("");
    if (!(usdN > 0)) return setMsg("Escreve quantos dólares pagaste à Meta");
    if (Math.round(usdN * 100) > saldoCentimos)
      return setMsg(`Saldo RedotPay insuficiente: tens ${dolar(saldoCentimos)} registados. Carrega primeiro ou ajusta o saldo para o real da app — a dívida fica acumulada na Meta até lá.`);
    setAGuardar(true);
    try {
      await pedir("/api/financas/redotpay", {
        method: "POST",
        body: JSON.stringify({ acao: "pagamento", dia, usd: usdN, chaveIdempotencia: chave.current }),
      });
      chave.current = crypto.randomUUID();
      setUsd("");
      setMsg("Pagamento registado — saiu do saldo RedotPay.");
      await feito();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setAGuardar(false);
    }
  };
  const apagar = async (p: NonNullable<Dados["meta"]>["pagamentos"][number]) => {
    setMsg("");
    try {
      // Pagamento RedotPay apaga-se pelo movimento (devolve os dólares e tira o custo);
      // pagamento antigo, de antes da RedotPay, apaga-se como sempre.
      if (p.redotpay) await pedir(`/api/financas/redotpay?id=${encodeURIComponent(p.id.replace(/^pm-/, ""))}`, { method: "DELETE" });
      else await pedir("/api/financas/config", { method: "POST", body: JSON.stringify({ apagarPagamentoMeta: p.id }) });
      setMsg("Pagamento apagado.");
      await feito();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Bloco titulo="Pagamentos à Meta (anúncios)">
      {meta?.porPagar ? (
        <div className="rounded-[10px] bg-lienzo px-3 py-2.5">
          <p className="text-[13px] text-secundario">Por pagar à Meta desde o último pagamento</p>
          <p className="text-[20px] font-medium tabular-nums">
            {dolarUsd(meta.porPagar.usd)} <span className="text-[14px] font-normal text-secundario">≈ {kz(meta.porPagar.kz)}</span>
          </p>
          <p className="text-[12px] text-secundario">Estimado ao câmbio do último pagamento ({kz(meta.cambioAtual)} por dólar). Passa a real quando registares o pagamento.</p>
        </div>
      ) : (
        <p className="text-[13px] leading-5 text-secundario">
          Quando pagares a Meta, regista aqui os dólares. Saem do saldo RedotPay ao câmbio médio dos teus carregamentos; a caixa não mexe outra vez.
        </p>
      )}

      <p className="text-[13px] text-secundario">
        Fonte: <strong>saldo RedotPay</strong> — tens {dolar(saldoCentimos)} registados
        {cambioMedio > 0 && <> · câmbio médio {kz(Math.round(cambioMedio))}/USD</>}.
      </p>

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(ev) => {
          ev.preventDefault();
          void registar();
        }}
      >
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Dia
          <input type="date" value={dia} onChange={(e) => setDia(e.target.value)} className={campo} />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Dólares pagos à Meta
          <input inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} placeholder="4" className={`${campo} w-32`} />
        </label>
        <button type="submit" disabled={aGuardar} className="cursor-pointer rounded-[8px] bg-tinta px-4 py-2 text-[14px] font-medium text-white disabled:opacity-50">
          Registar pagamento
        </button>
        <p className="w-full text-[12px] text-secundario">
          {custoKz > 0
            ? `Custo ao câmbio médio: ${kz(custoKz)} — sai do saldo RedotPay, a caixa não baixa outra vez.`
            : "Sai do saldo RedotPay; a caixa não baixa outra vez. Sem carregamento registado, carrega primeiro no cartão «Saldo RedotPay»."}
        </p>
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
                {p.usd > 0 ? `${dolarUsd(p.usd / 100)} · ` : ""}
                {kz(p.kz)} {p.cambio > 0 && <span className="text-secundario">({kz(p.cambio)}/USD)</span>}
                {p.redotpay && <span className="text-secundario"> · RedotPay</span>}
              </span>
              <BotaoConfirmar texto="Apagar" confirmar="Sim, apagar" acao={() => apagar(p)} />
            </li>
          ))}
        </ul>
      )}
    </Bloco>
  );
}

/** Setinha de minimizar/maximizar dos cartões do dinheiro (minimizado fica nome + valor). */
function BotaoMinimizar({ titulo, minimizado, alternar, claro = false }: { titulo: string; minimizado: boolean; alternar: () => void; claro?: boolean }) {
  return (
    <button
      type="button"
      aria-expanded={!minimizado}
      aria-label={minimizado ? `Maximizar ${titulo}` : `Minimizar ${titulo}`}
      onClick={alternar}
      className={`ml-auto cursor-pointer rounded-full p-1 ${claro ? "text-[#ffffff] hover:bg-[#ffffff]/15" : "hover:bg-lienzo"}`}
    >
      <ChevronDown aria-hidden strokeWidth={claro ? 2.75 : undefined} className={`size-5 transition-transform ${claro ? "text-[#ffffff]" : "text-secundario"} ${minimizado ? "" : "rotate-180"}`} />
    </button>
  );
}

function BotaoConfirmar({ texto, confirmar, acao, disabled, claro = false }: { texto: string; confirmar: string; acao: () => Promise<void>; disabled?: boolean; claro?: boolean }) {
  const [aberto, setAberto] = useState(false);
  const [aGuardar, setAGuardar] = useState(false);
  if (!aberto) {
    return (
      <button type="button" disabled={disabled} onClick={() => setAberto(true)} className={`cursor-pointer rounded-[8px] border px-3 py-1.5 text-[13px] disabled:cursor-default disabled:opacity-40 ${claro ? "border-white/35 text-white hover:bg-white/10" : "border-linea bg-white font-semibold hover:bg-fondo"}`}>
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
        className={`cursor-pointer rounded-[8px] px-3 py-1.5 text-[13px] disabled:opacity-50 ${claro ? "bg-white font-medium text-[#14213d]" : "bg-tinta text-white"}`}
      >
        {aGuardar ? "A guardar…" : confirmar}
      </button>
      <button type="button" onClick={() => setAberto(false)} className={`cursor-pointer rounded-[8px] border px-3 py-1.5 text-[13px] ${claro ? "border-white/35 text-white hover:bg-white/10" : "border-linea"}`}>
        Cancelar
      </button>
    </span>
  );
}

/**
 * Botão com valor real editável: abre pré-preenchido com o total, mas o dono põe quanto
 * pagou/depositou de verdade (parcial deixa o resto visível). Cancelar não guarda nada;
 * a chave de idempotência nasce ao abrir, por isso duplo clique/retry não regista duas vezes.
 */
function BotaoValorReal({ texto, pergunta, rotulo, total, kz, acao, disabled }: {
  texto: string;
  pergunta: string;
  rotulo: string;
  total: number;
  kz: (n: number) => string;
  acao: (valor: number, chaveIdempotencia: string) => Promise<void>;
  disabled?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState("");
  const [erro, setErro] = useState("");
  const [aGuardar, setAGuardar] = useState(false);
  const [chave, setChave] = useState("");
  const fechar = () => { setAberto(false); setValor(""); setErro(""); setChave(""); };
  const confirmar = async () => {
    const n = Number(valor.replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) { setErro("Põe um valor maior que zero"); return; }
    if (n > total) { setErro(`O máximo agora é ${kz(total)}`); return; }
    setAGuardar(true);
    setErro("");
    try {
      await acao(Math.round(n), chave);
      fechar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setAGuardar(false);
    }
  };
  if (!aberto) {
    return (
      <button type="button" disabled={disabled} onClick={() => { setAberto(true); setValor(String(Math.max(0, Math.round(total)))); setErro(""); setChave(crypto.randomUUID()); }} className="cursor-pointer rounded-[8px] border border-linea bg-white px-3 py-1.5 text-[13px] font-semibold hover:bg-fondo disabled:cursor-default disabled:opacity-40">
        {texto}
      </button>
    );
  }
  return (
    <span className="flex w-full flex-col gap-1.5">
      <span className="text-[13px] text-secundario">{pergunta} <span className="tabular-nums">(total {kz(total)})</span></span>
      <span className="flex flex-wrap gap-1.5">
        <input autoFocus inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} aria-label={rotulo} className="w-28 rounded-[8px] border border-linea bg-white px-2.5 py-1.5 text-[14px] font-semibold tabular-nums" />
        <button type="button" disabled={aGuardar || valor.trim() === ""} onClick={() => void confirmar()} className="cursor-pointer rounded-[8px] bg-tinta px-3 py-1.5 text-[13px] text-white disabled:opacity-50">
          {aGuardar ? "A guardar…" : "Confirmar"}
        </button>
        <button type="button" onClick={fechar} className="cursor-pointer rounded-[8px] border border-linea bg-white px-3 py-1.5 text-[13px] hover:bg-fondo">
          Cancelar
        </button>
      </span>
      {erro && <span role="alert" className="text-[13px] text-error-texto">{erro}</span>}
    </span>
  );
}

/** Pago por entrega, taxa de câmbio del dólar y gastos fijos. */
function Ajustes({ config, estadosFixas, hoje, cambioHoje, kz, feito }: { config: ConfigFinancas; estadosFixas?: DespesaFixaEstado[]; hoje: string; cambioHoje: number; kz: (n: number) => string; feito: () => Promise<void> }) {
  const [base, setBase] = useState(String(config.pagamentoBaseEntregador));
  const [taxa, setTaxa] = useState("");
  const [desde, setDesde] = useState(hoje);
  const [fixa, setFixa] = useState({ descricao: "", categoria: "Internet e telefone", valor: "", data: hoje, moeda: "KZ" as "KZ" | "USD" });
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
          <p className="text-[13px] font-medium">Pagamento ao entregador por produto entregue</p>
          <div className="flex gap-1.5">
            <input inputMode="numeric" value={base} onChange={(e) => setBase(e.target.value)} className={`${campo} w-32`} />
            <button type="button" onClick={() => void enviar({ pagamentoBaseEntregador: Number(base.replace(/\D/g, "")) }, "Guardado.")} className="cursor-pointer rounded-[8px] bg-tinta px-3 py-2 text-[13px] text-white">
              Guardar
            </button>
          </div>
          <p className="text-[12px] text-secundario">Mais a taxa da zona e a adicional de cada entrega.</p>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-[13px] font-medium">Despesas fixas (ficam a pagar até clicares «Paguei»)</p>
          {config.despesasFixas.map((f) => {
            const estado = estadosFixas?.find((e) => e.id === f.id);
            return (
              <div key={f.id} className="flex items-start justify-between gap-2 text-[13px]">
                <span className="min-w-0">
                  <span className="block">
                    {f.descricao} · {f.proximaData ? `fica a pagar em ${dataCompleta(f.proximaData)}` : `dia ${f.dia}`} · {f.categoria}
                  </span>
                  {estado && <span className="block text-[12px] text-secundario tabular-nums">{textoDatasDespesaFixa(estado, hoje)}</span>}
                </span>
                <span className="flex items-center gap-2 tabular-nums">
                  {f.moeda === "USD" ? dolarTexto(f.valorUsdCentimos ?? 0) : kz(f.valor)}
                  <BotaoConfirmar texto="Apagar" confirmar="Sim, apagar" acao={() => enviar({ apagarDespesaFixa: f.id }, "Apagada.")} />
                </span>
              </div>
            );
          })}
          <div className="grid grid-cols-2 gap-1.5">
            <input value={fixa.descricao} onChange={(e) => setFixa({ ...fixa, descricao: e.target.value })} placeholder="Ex.: Internet" className={`${campo} col-span-2`} />
            <select value={fixa.categoria} onChange={(e) => setFixa({ ...fixa, categoria: e.target.value })} className={`${campo} col-span-2`}>
              {CATEGORIAS_DESPESA.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <select value={fixa.moeda} onChange={(e) => setFixa({ ...fixa, moeda: e.target.value as "KZ" | "USD" })} className={campo} aria-label="Moeda da despesa fixa">
              <option value="KZ">Kz</option>
              <option value="USD">USD</option>
            </select>
            <input inputMode="decimal" value={fixa.valor} onChange={(e) => setFixa({ ...fixa, valor: e.target.value })} placeholder={fixa.moeda === "USD" ? "Valor (USD)" : "Valor (Kz)"} className={campo} />
            <label className="flex flex-col gap-1 text-[12px] text-secundario">
              Data em que fica a pagar
              <input type="date" value={fixa.data} onChange={(e) => setFixa({ ...fixa, data: e.target.value })} className={campo} />
            </label>
          </div>
          <button
            type="button"
            onClick={() =>
              void enviar(
                { despesaFixa: { descricao: fixa.descricao, categoria: fixa.categoria, moeda: fixa.moeda, valor: fixa.moeda === "KZ" ? Number(fixa.valor.replace(/\D/g, "")) : 0, valorUsd: fixa.moeda === "USD" ? numero(fixa.valor) : undefined, data: fixa.data } },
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

function NovoLancamento({ produtos, fornecedores, hoje, despesas, kz, apagar, feito }: { produtos: string[]; fornecedores: string[]; hoje: string; despesas: Lancamento[]; kz: (n: number) => string; apagar: (id: string) => Promise<void>; feito: () => Promise<void> }) {
  const [tipo, setTipo] = useState<TipoLancamentoManual>("compra");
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
      {despesas.length > 0 && (
        <ul className="flex flex-col text-[13px]">
          {despesas.map((l) => (
            <li key={l.id} className="flex items-center gap-3 border-t border-linea py-1.5 tabular-nums">
              <span className="w-20 shrink-0 text-secundario">
                {l.data.slice(8, 10)}/{l.data.slice(5, 7)}/{l.data.slice(2, 4)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{l.descricao || "Despesa"}</span>
                <span className="block truncate text-[12px] text-secundario">{l.categoria}</span>
              </span>
              <span className="shrink-0 font-medium">−{kz(l.valor)}</span>
              <BotaoConfirmar texto="Apagar" confirmar="Sim, apagar" acao={async () => void (await apagar(l.id))} />
            </li>
          ))}
        </ul>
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
        <div className="dash-barra-h h-full rounded-full" style={{ background: GRADIENTE_H, width: `${maximo > 0 ? Math.max(2, (valor / maximo) * 100) : 0}%` }} />
      </div>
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
      <div className="dash-barra-h h-full rounded-[6px] transition-[width] duration-500" style={{ width: `${Math.max(0, Math.min(1, pct)) * 100}%`, background: cor }} />
      <span className="absolute inset-y-0 right-2 flex items-center text-[12px] font-medium tabular-nums">{etiqueta}</span>
    </div>
  );
}


/** Lo vendido de cada producto frente a su meta, con los colores de la hoja. */
function MetaGrafico({ linhas }: { linhas: LinhaMeta[] }) {
  if (linhas.length === 0) return <p className="text-[13px] text-secundario">—</p>;
  const cor = (p: number) => (p >= 1 ? VERDE_ESCURO : p >= 0.9 ? VERDE_CLARO : p >= 0.7 ? AMARELO : VERMELHO);
  return (
    <div className="flex flex-col gap-3">
      {linhas.map((l) => (
        <div key={l.produto} className="flex flex-col gap-1">
          <p className="flex justify-between text-[13px] tabular-nums">
            <span>{l.produto}</span>
            <span className="font-medium">
              {l.vendidas}/{l.meta}
            </span>
          </p>
          <BarraPct pct={l.pct} cor={cor(l.pct)} etiqueta={`${Math.round(l.pct * 100)}%`} />
        </div>
      ))}
    </div>
  );
}

/** As unidades que o entregador tem: 10 é o ideal (barra cheia, verde). */
export const IDEAL_COM_ENTREGADOR = 10;

function EntregadorGrafico({ linhas }: { linhas: LinhaEntregador[] }) {
  if (linhas.length === 0) return <p className="text-[13px] text-secundario">—</p>;
  const cor = (l: LinhaEntregador) => (l.repor ? VERMELHO : l.comEle >= IDEAL_COM_ENTREGADOR ? VERDE_ESCURO : l.comEle >= 6 ? VERDE_CLARO : AMARELO);
  return (
    <div className="flex flex-col gap-3">
      {linhas.map((l) => (
        <div key={l.produto} className="flex flex-col gap-1">
          <p className="flex justify-between text-[13px] tabular-nums">
            <span>{l.produto}</span>
            <span className={`font-medium ${l.repor ? "text-error-texto" : ""}`}>{l.comEle} un</span>
          </p>
          <BarraPct pct={l.comEle / IDEAL_COM_ENTREGADOR} cor={cor(l)} etiqueta="" />
        </div>
      ))}
    </div>
  );
}

function FaturamentoGrafico({ linhas, kz }: { linhas: { produto: string; valor: number; unidades: number }[]; kz: (n: number) => string }) {
  if (linhas.length === 0) return <p className="text-[13px] text-secundario">—</p>;
  const maximo = linhas[0].valor || 1;
  const total = linhas.reduce((s, l) => s + l.valor, 0);
  return (
    <div className="flex flex-col gap-2.5">
      {linhas.map((l) => (
        <div key={l.produto} className="flex flex-col gap-1">
          <p className="flex justify-between gap-2 text-[13px] tabular-nums">
            <span className="truncate">{l.produto}</span>
            <span className="shrink-0">
              <strong>{kz(l.valor)}</strong> <span className="text-secundario">· {total > 0 ? Math.round((l.valor / total) * 100) : 0}%</span>
            </span>
          </p>
          <BarraPct pct={l.valor / maximo} cor={GRADIENTE_H} etiqueta="" />
        </div>
      ))}
    </div>
  );
}

/**
 * El stock de cada producto en barras, con ajuste direto: escreve-se a quantidade certa
 * (ex.: 0), vê-se o antes → depois e confirma-se; o servidor regista a diferença com o
 * sinal certo, sem dinheiro. Só o stock disponível — o do entregador não muda por aqui.
 */
function StockGrafico({ stock, aoAjustar }: { stock: LinhaStock[]; aoAjustar: () => Promise<void> }) {
  const linhas = stock.filter((s) => s.comprado > 0 || s.vendido > 0 || s.ajuste !== 0);
  const [aberto, setAberto] = useState<string | null>(null);
  const [final, setFinal] = useState("");
  const [msg, setMsg] = useState("");
  const [aGuardar, setAGuardar] = useState(false);
  if (linhas.length === 0) return <p className="text-[13px] text-secundario">—</p>;
  const maximo = Math.max(1, ...linhas.map((s) => Math.max(0, s.stock)));

  const confirmar = async (s: LinhaStock) => {
    const quantidadeFinal = Number(final);
    if (!Number.isInteger(quantidadeFinal) || quantidadeFinal < 0) {
      setMsg("Escreve a quantidade certa em stock (um número inteiro, 0 ou mais).");
      return;
    }
    setMsg("");
    setAGuardar(true);
    try {
      const r = await pedir<{ produto: string; antes: number; depois: number; registado: boolean }>("/api/financas/ajuste-stock", {
        method: "POST",
        body: JSON.stringify({ produto: s.produto, quantidadeFinal }),
      });
      setMsg(r.registado ? `${r.produto}: ${r.antes} → ${r.depois} un. Stock ajustado.` : `${r.produto} já estava em ${r.depois} un. Nada mudou.`);
      setAberto(null);
      setFinal("");
      await aoAjustar();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setAGuardar(false);
    }
  };

  return (
    <div className="flex flex-col gap-2.5">
      {linhas.map((s) => {
        const quantidadeFinal = Number(final);
        const valido = final.trim() !== "" && Number.isInteger(quantidadeFinal) && quantidadeFinal >= 0;
        return (
          <div key={s.produto} className="flex flex-col gap-1">
            <p className="flex items-center justify-between gap-2 text-[13px] tabular-nums">
              <span className="truncate">{s.produto}</span>
              <span className="flex shrink-0 items-center gap-2">
                <span className={`font-medium ${s.stock < 0 ? "text-error-texto" : s.stock <= 5 ? "text-atencion-texto" : ""}`}>{s.stock} un</span>
                <button
                  type="button"
                  onClick={() => {
                    setAberto(aberto === s.produto ? null : s.produto);
                    setFinal(String(Math.max(0, s.stock)));
                    setMsg("");
                  }}
                  className="cursor-pointer rounded-[8px] border border-linea px-2 py-0.5 text-[12px] text-secundario hover:text-inherit"
                >
                  Ajustar
                </button>
              </span>
            </p>
            <BarraPct pct={Math.max(0, s.stock) / maximo} cor={s.stock <= 5 ? AMARELO : GRADIENTE_H} etiqueta="" />
            {aberto === s.produto && (
              <div className="mt-1 flex flex-wrap items-center gap-2 rounded-[8px] bg-lienzo px-3 py-2">
                <label className="text-[13px]" htmlFor={`ajuste-${s.produto}`}>
                  Quantidade certa:
                </label>
                <input
                  id={`ajuste-${s.produto}`}
                  type="number"
                  min={0}
                  step={1}
                  inputMode="numeric"
                  value={final}
                  onChange={(e) => setFinal(e.target.value)}
                  className="w-20 rounded-[8px] border border-linea bg-white px-2 py-1 text-[14px] tabular-nums"
                />
                <span className="text-[13px] text-secundario tabular-nums">
                  {valido ? `${s.stock} → ${quantidadeFinal} un${quantidadeFinal === s.stock ? " (sem mudança)" : quantidadeFinal < s.stock ? ` (saem ${s.stock - quantidadeFinal})` : ` (entram ${quantidadeFinal - s.stock})`}` : "número inteiro, 0 ou mais"}
                </span>
                <button
                  type="button"
                  disabled={aGuardar || !valido}
                  onClick={() => void confirmar(s)}
                  className="cursor-pointer rounded-[8px] bg-lienzo px-3 py-1 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {aGuardar ? "A guardar…" : "Confirmar ajuste"}
                </button>
                <button
                  type="button"
                  disabled={aGuardar}
                  onClick={() => setAberto(null)}
                  className="cursor-pointer rounded-[8px] px-2 py-1 text-[13px] text-secundario"
                >
                  Cancelar
                </button>
              </div>
            )}
          </div>
        );
      })}
      {msg && <p className="text-[13px] text-secundario">{msg}</p>}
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

/**
 * «Dinheiro livre»: saldo de caixa menos as reservas (entregadores, custo dos produtos vendidos
 * do mês para repor, anúncios por pagar e despesas fixas a pagar), com a conta à vista.
 */
function CartaoDinheiroLivre({ livre, kz }: { livre: DinheiroLivre; kz: (n: number) => string }) {
  const [minimizado, setMinimizado] = useState(false);
  const linha = (nome: string, valor: number, sinal: string) => (
    <p className="flex justify-between gap-3 text-[13px] tabular-nums">
      <span className="text-secundario">{nome}</span>
      <span className="font-medium">{sinal}{kz(valor)}</span>
    </p>
  );
  return (
    <div className="dash-entra rounded-[16px] border px-4 py-4 text-tinta shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:-translate-y-0.5 hover:shadow-[0_8px_20px_rgba(0,0,0,0.08)]" style={{ background: "color-mix(in oklab, #1f8a70 13%, #ffffff)", borderColor: "color-mix(in oklab, #1f8a70 38%, #ffffff)", animationDelay: "330ms" }}>
      <div className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-[10px]" style={{ background: "color-mix(in oklab, #2f9e6e 16%, transparent)", color: "#2f9e6e" }}>
          <Sparkles className="size-4" aria-hidden />
        </span>
        <p className="text-[13px] font-semibold text-tinta">Dinheiro livre</p>
        <BotaoMinimizar titulo="Dinheiro livre" minimizado={minimizado} alternar={() => setMinimizado(!minimizado)} />
      </div>
      <p className={`mt-2 text-[22px] leading-7 font-bold tabular-nums ${livre.valor < 0 ? "text-error-texto" : ""}`}>
        <Contador valor={livre.valor} formato={kz} />
      </p>
      {!minimizado && (
        <div className="mt-2 flex flex-col gap-1 border-t border-linea pt-2">
          {linha("Saldo de caixa", livre.saldoCaixa, "")}
          {linha("Entregadores a pagar", livre.entregadores, "−")}
          {linha("Custo dos produtos vendidos (mês)", livre.custoProdutos, "−")}
          {linha("Anúncios a pagar", livre.anunciosPorPagar, "−")}
          {linha("Despesas fixas a pagar", livre.despesasFixasPorPagar, "−")}
          <p className="pt-1 text-[12px] leading-4 text-secundario">O que podes gastar sem preocupação: o resto já tem destino.</p>
        </div>
      )}
    </div>
  );
}

/**
 * «Taxa adicional da semana»: soma das taxas adicionais das entregas entregues de segunda a
 * domingo. Só informativa — a taxa já está nos ganhos do entregador, por isso não muda o
 * Saldo de caixa, o lucro nem o «Dinheiro livre».
 */
function CartaoTaxaAdicionalSemana({ taxa, kz }: { taxa: TaxaAdicionalSemana; kz: (n: number) => string }) {
  const [minimizado, setMinimizado] = useState(false);
  return (
    <div className="dash-entra rounded-[16px] border px-4 py-4 text-tinta shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:-translate-y-0.5 hover:shadow-[0_8px_20px_rgba(0,0,0,0.08)]" style={{ background: "color-mix(in oklab, #d9932f 13%, #ffffff)", borderColor: "color-mix(in oklab, #d9932f 38%, #ffffff)", animationDelay: "360ms" }}>
      <div className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-[10px]" style={{ background: "color-mix(in oklab, #d9932f 16%, transparent)", color: "#d9932f" }}>
          <Bike className="size-4" aria-hidden />
        </span>
        <p className="text-[13px] font-semibold text-tinta">Taxa adicional da semana</p>
        <BotaoMinimizar titulo="Taxa adicional da semana" minimizado={minimizado} alternar={() => setMinimizado(!minimizado)} />
      </div>
      <p className="mt-2 text-[22px] leading-7 font-bold tabular-nums">
        <Contador valor={taxa.valor} formato={kz} />
      </p>
      {!minimizado && (
        <p className="mt-2 border-t border-linea pt-2 text-[12px] leading-4 text-secundario tabular-nums">
          {taxa.entregas === 0
            ? "Nenhuma entrega entregue com taxa adicional esta semana."
            : `${taxa.entregas} ${taxa.entregas === 1 ? "entrega entregue" : "entregas entregues"} com taxa adicional, de segunda a domingo.`}
        </p>
      )}
    </div>
  );
}

const numero = (s: string) => Number(s.replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
const dolarTexto = (centimos: number) => `${(centimos / 100).toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;

/**
 * Uma despesa fixa a pagar: «Paguei» confirma o mês e o valor real (em USD, os dólares e o
 * câmbio); só aí ela entra nas despesas pagas e sai da caixa. Cancelar não guarda nada.
 */
/** Uma despesa fixa paga ou ainda por começar: datas completas e, se já foi lançada, Apagar
 * esse pagamento (com confirmação) para o lançar outra vez já com a data. Cancelar não mexe. */
function LinhaDespesaFixaEstado({ estado: e, hoje, kz, feito }: { estado: DespesaFixaEstado; hoje: string; kz: (n: number) => string; feito: () => Promise<void> }) {
  return (
    <li className="border-t border-linea py-2.5 first:border-t-0">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-lienzo">
          <Receipt className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-medium">{e.descricao}</p>
          <p className="text-[12px] text-secundario tabular-nums">
            {textoDatasDespesaFixa(e, hoje)} · {e.categoria}
          </p>
        </div>
        <p className="text-[16px] font-semibold tabular-nums">
          {e.moeda === "USD" ? dolarTexto(e.usdCentimos) : kz(e.valorKzEstimado)}
          {e.moeda === "USD" && e.valorKzEstimado > 0 && <span className="block text-right text-[12px] font-normal text-secundario">≈ {kz(e.valorKzEstimado)}</span>}
        </p>
        {e.estado === "paga" && e.ultimoLancamentoId && (
          <BotaoConfirmar
            texto="Apagar"
            confirmar="Sim, apagar"
            acao={async () => {
              await pedir(`/api/financas/despesa-fixa?id=${encodeURIComponent(e.id)}&lancamentoId=${encodeURIComponent(e.ultimoLancamentoId as string)}`, { method: "DELETE" });
              await feito();
            }}
          />
        )}
      </div>
    </li>
  );
}

function LinhaDespesaFixaPendente({ pendente: p, estado, hoje, cambioHoje, kz, feito }: {
  pendente: DespesaFixaPendente;
  estado?: DespesaFixaEstado;
  hoje: string;
  cambioHoje: number;
  kz: (n: number) => string;
  feito: () => Promise<void>;
}) {
  const [aberto, setAberto] = useState(false);
  const [dataPagamento, setDataPagamento] = useState(hoje);
  const [mes, setMes] = useState(hoje.slice(0, 7));
  const [valor, setValor] = useState("");
  const [emUsd, setEmUsd] = useState(p.moeda === "USD");
  const [usd, setUsd] = useState("");
  const [cambio, setCambio] = useState("");
  const [erro, setErro] = useState("");
  const [aGuardar, setAGuardar] = useState(false);
  const [chave, setChave] = useState("");
  const campo = "rounded-[8px] border border-linea bg-white px-2.5 py-1.5 text-[14px] font-semibold tabular-nums";
  const abrir = () => {
    setAberto(true);
    setDataPagamento(hoje);
    setMes(hoje.slice(0, 7));
    setValor(p.valorKzEstimado > 0 ? String(p.valorKzEstimado) : "");
    setEmUsd(p.moeda === "USD");
    setUsd(p.usdCentimos > 0 ? String(p.usdCentimos / 100).replace(".", ",") : "");
    setCambio(cambioHoje > 0 ? String(Math.round(cambioHoje * 100) / 100).replace(".", ",") : "");
    setErro("");
    setChave(crypto.randomUUID());
  };
  const fechar = () => { setAberto(false); setErro(""); setChave(""); };
  const usdN = numero(usd);
  const cambioN = numero(cambio);
  const calculado = emUsd && usdN > 0 && cambioN > 0 ? Math.round(usdN * cambioN) : 0;
  const confirmar = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dataPagamento)) { setErro("Escolhe a data completa do pagamento (dia, mês e ano)"); return; }
    if (!/^\d{4}-\d{2}$/.test(mes)) { setErro("Confirma o mês da despesa"); return; }
    const valorKz = emUsd ? calculado : Math.round(numero(valor));
    if (!(valorKz > 0)) { setErro(emUsd ? "Põe os dólares e o câmbio a que pagaste" : "Põe quanto pagaste de verdade"); return; }
    setAGuardar(true);
    setErro("");
    try {
      await pedir("/api/financas/despesa-fixa", {
        method: "POST",
        body: JSON.stringify({
          id: p.id,
          ciclo: p.ciclo,
          mes,
          diaPagamento: dataPagamento,
          valorKz,
          ...(emUsd ? { usdCentimos: Math.round(usdN * 100), cambio: cambioN } : {}),
          chaveIdempotencia: chave,
        }),
      });
      fechar();
      await feito();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setAGuardar(false);
    }
  };
  return (
    <li className="border-t border-linea py-2.5 first:border-t-0">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-lienzo">
          <Receipt className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-medium">{p.descricao}</p>
          <p className="text-[12px] text-secundario tabular-nums">
            {estado ? textoDatasDespesaFixa(estado, hoje) : `A pagar desde ${dataCompleta(p.dataDevida)}`} · {p.categoria}
          </p>
        </div>
        <p className="text-[16px] font-semibold tabular-nums">
          {p.moeda === "USD" ? dolarTexto(p.usdCentimos) : kz(p.valorKzEstimado)}
          {p.moeda === "USD" && p.valorKzEstimado > 0 && <span className="block text-right text-[12px] font-normal text-secundario">≈ {kz(p.valorKzEstimado)}</span>}
        </p>
        {!aberto && (
          <button type="button" onClick={abrir} className="cursor-pointer rounded-[8px] border border-linea bg-white px-3 py-1.5 text-[13px] font-semibold hover:bg-fondo">
            Paguei
          </button>
        )}
      </div>
      {aberto && (
        <div className="mt-2 flex flex-col gap-2">
          <p className="text-[13px] text-secundario tabular-nums">
            Pagamento em {dataCompleta(dataPagamento)} · Volta a pagar em {dataCompleta(somarDias(dataPagamento, 25))}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-[12px] text-secundario">
              Data do pagamento
              <input
                type="date"
                value={dataPagamento}
                onChange={(e) => {
                  setDataPagamento(e.target.value);
                  if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) setMes(e.target.value.slice(0, 7));
                }}
                className={campo}
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-secundario">
              Mês da despesa
              <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} className={campo} />
            </label>
            {emUsd ? (
              <>
                <label className="flex flex-col gap-1 text-[12px] text-secundario">
                  Dólares pagos
                  <input autoFocus inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} placeholder="20" className={`${campo} w-28`} />
                </label>
                <label className="flex flex-col gap-1 text-[12px] text-secundario">
                  Câmbio (Kz por 1 USD)
                  <input inputMode="decimal" value={cambio} onChange={(e) => setCambio(e.target.value)} placeholder="1400" className={`${campo} w-32`} />
                </label>
                <p className="pb-2 text-[14px] font-semibold tabular-nums">{calculado > 0 ? `= ${kz(calculado)}` : ""}</p>
              </>
            ) : (
              <label className="flex flex-col gap-1 text-[12px] text-secundario">
                Quanto paguei (Kz)
                <input autoFocus inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} className={`${campo} w-32`} />
              </label>
            )}
            <button type="button" disabled={aGuardar} onClick={() => void confirmar()} className="cursor-pointer rounded-[8px] bg-tinta px-3 py-1.5 text-[13px] text-white disabled:opacity-50">
              {aGuardar ? "A guardar…" : "Confirmar"}
            </button>
            <button type="button" onClick={fechar} className="cursor-pointer rounded-[8px] border border-linea bg-white px-3 py-1.5 text-[13px] hover:bg-fondo">
              Cancelar
            </button>
          </div>
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={emUsd} onChange={(e) => setEmUsd(e.target.checked)} className="size-4" />
            Paguei em dólares (guardo dólares, câmbio e Kz)
          </label>
          {erro && <p role="alert" className="text-[13px] text-error-texto">{erro}</p>}
        </div>
      )}
    </li>
  );
}

interface DinheiroEntregadorUi { entregador: string; emMao: number }

/**
 * «Com os entregadores»: o total e, por entregador, quanto traz em mão. «Ele deu-me» regista
 * uma entrega parcial (desconta dele, soma a «Com a empresa»); Cancelar não mexe em nada.
 */
function CartaoEntregadores({ total, kz, feito, bd }: { total: number; kz: (n: number) => string; feito: () => Promise<void>; bd: Bd }) {
  const [lista, setLista] = useState<DinheiroEntregadorUi[]>([]);
  const [aberto, setAberto] = useState<string | null>(null);
  const [valor, setValor] = useState("");
  const [erro, setErro] = useState("");
  const [aGuardar, setAGuardar] = useState(false);
  const [chave, setChave] = useState("");
  const [minimizado, setMinimizado] = useState(false);
  useEffect(() => {
    let vivo = true;
    pedir<{ entregadores: DinheiroEntregadorUi[] }>("/api/vendas/dinheiro")
      .then((c) => vivo && setLista(c.entregadores.filter((e) => e.emMao > 0)))
      .catch(() => {});
    return () => { vivo = false; };
  }, [bd, total]);
  const fechar = () => { setAberto(null); setValor(""); setErro(""); setChave(""); };
  const confirmar = async (nome: string, emMao: number) => {
    const n = Number(valor.replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) { setErro("Põe um valor maior que zero"); return; }
    if (n > emMao) { setErro(`Ele só tem ${kz(emMao)} em mão`); return; }
    setAGuardar(true);
    setErro("");
    try {
      const c = await pedir<{ entregadores: DinheiroEntregadorUi[] }>("/api/vendas/dinheiro", { method: "POST", body: JSON.stringify({ entregador: nome, valor: n, chaveIdempotencia: chave }) });
      setLista(c.entregadores.filter((e) => e.emMao > 0));
      fechar();
      await feito();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setAGuardar(false);
    }
  };
  return (
    <div className="dash-entra rounded-[16px] border px-4 py-4 text-tinta shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:-translate-y-0.5 hover:shadow-[0_8px_20px_rgba(0,0,0,0.08)]" style={{ background: "color-mix(in oklab, #d97706 13%, #ffffff)", borderColor: "color-mix(in oklab, #d97706 38%, #ffffff)", animationDelay: "240ms" }}>
      <div className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-[10px]" style={{ background: "color-mix(in oklab, #d97706 16%, transparent)", color: "#d97706" }}>
          <Bike className="size-4" aria-hidden />
        </span>
        <p className="text-[13px] font-semibold text-tinta">Com os entregadores</p>
        <BotaoMinimizar titulo="Com os entregadores" minimizado={minimizado} alternar={() => setMinimizado(!minimizado)} />
      </div>
      <p className="mt-2 text-[22px] leading-7 font-bold tabular-nums">
        <Contador valor={total} formato={kz} />
      </p>
      {!minimizado && lista.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1.5">
          {lista.map((e) => (
            <li key={e.entregador} className="text-[14px]">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-medium">{e.entregador} · <span className="font-bold tabular-nums">{kz(e.emMao)}</span></span>
                {aberto !== e.entregador && (
                  <button type="button" onClick={() => { setAberto(e.entregador); setValor(""); setErro(""); setChave(crypto.randomUUID()); }} className="cursor-pointer rounded-full border border-linea bg-white px-3 py-1.5 text-[13px] font-medium hover:bg-lienzo">
                    Ele deu-me
                  </button>
                )}
              </div>
              {aberto === e.entregador && (
                <div className="mt-1.5 flex flex-col gap-1.5">
                  <p className="text-[13px] text-secundario">Quanto é que ele já te deu?</p>
                  <div className="flex flex-wrap gap-1.5">
                    <input autoFocus inputMode="decimal" value={valor} onChange={(ev) => setValor(ev.target.value)} placeholder="12 000" aria-label={`Quanto ${e.entregador} já deu`} className="w-28 rounded-[8px] border border-linea bg-white px-2.5 py-1.5 text-[14px] font-semibold tabular-nums" />
                    <button type="button" disabled={aGuardar || valor.trim() === ""} onClick={() => void confirmar(e.entregador, e.emMao)} className="cursor-pointer rounded-full bg-tinta px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-50">
                      {aGuardar ? "A guardar…" : "Confirmar"}
                    </button>
                    <button type="button" onClick={fechar} className="cursor-pointer rounded-full border border-linea bg-white px-3 py-1.5 text-[13px] font-medium hover:bg-lienzo">
                      Cancelar
                    </button>
                  </div>
                  {erro && <p role="alert" className="text-[13px] text-error-texto">{erro}</p>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * «Fecho pendente»: o TPA entregue que ainda não caiu na conta. «Fecho realizado» regista
 * quanto caiu no fecho do terminal (sai do pendente para a conta); «Ajustar pendente» diz
 * quanto do caixa está pendente agora. Os dois com Confirmar/Cancelar.
 */
function CartaoFechoPendente({ pendente, ultimo, kz, feito }: { pendente: number; ultimo?: { valor: number; ts: number }; kz: (n: number) => string; feito: () => Promise<void> }) {
  const [minimizado, setMinimizado] = useState(false);
  const [modo, setModo] = useState<"fecho" | "ajuste" | null>(null);
  const [valor, setValor] = useState("");
  const [erro, setErro] = useState("");
  const [aGuardar, setAGuardar] = useState(false);
  const [chaveFecho, setChaveFecho] = useState("");
  const fechar = () => { setModo(null); setValor(""); setErro(""); setChaveFecho(""); };
  const abrir = (m: "fecho" | "ajuste") => { setModo(m); setValor(String(Math.max(0, pendente))); setErro(""); setChaveFecho(crypto.randomUUID()); };
  const confirmar = async () => {
    const n = Number(valor.replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
    if (modo === "fecho") {
      if (!Number.isFinite(n) || n <= 0) { setErro("Põe quanto caiu na conta"); return; }
      if (n > pendente) { setErro(`O pendente é só ${kz(pendente)}`); return; }
    } else if (!Number.isFinite(n) || n < 0) { setErro("Põe um valor válido (zero ou mais)"); return; }
    setAGuardar(true);
    setErro("");
    try {
      await pedir("/api/financas/fecho-tpa", { method: "POST", body: JSON.stringify(modo === "fecho" ? { valor: n, chaveIdempotencia: chaveFecho } : { ajustePendente: n }) });
      fechar();
      await feito();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setAGuardar(false);
    }
  };
  return (
    <div className="dash-entra rounded-[16px] border px-4 py-4 text-tinta shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:-translate-y-0.5 hover:shadow-[0_8px_20px_rgba(0,0,0,0.08)]" style={{ background: "color-mix(in oklab, #7c5cbf 13%, #ffffff)", borderColor: "color-mix(in oklab, #7c5cbf 38%, #ffffff)", animationDelay: "285ms" }}>
      <div className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-[10px]" style={{ background: "color-mix(in oklab, #7c5cbf 16%, transparent)", color: "#7c5cbf" }}>
          <CreditCard className="size-4" aria-hidden />
        </span>
        <p className="text-[13px] font-semibold text-tinta">Fecho pendente</p>
        <BotaoMinimizar titulo="Fecho pendente" minimizado={minimizado} alternar={() => setMinimizado(!minimizado)} />
      </div>
      <p className={`mt-2 text-[22px] leading-7 font-bold tabular-nums ${pendente < 0 ? "text-error-texto" : ""}`}>
        <Contador valor={pendente} formato={kz} />
      </p>
      {!minimizado && pendente < 0 && <p className="mt-1 text-[13px] text-error-texto">Pendente negativo (correção depois do fecho). Acerta em «Ajustar pendente».</p>}
      {minimizado ? null : modo === null ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" disabled={pendente <= 0} onClick={() => abrir("fecho")} className="cursor-pointer rounded-full border border-linea bg-white px-3 py-1.5 text-[13px] font-semibold hover:bg-lienzo disabled:cursor-default disabled:opacity-40">
            Fecho realizado
          </button>
          <button type="button" onClick={() => abrir("ajuste")} className="cursor-pointer rounded-full border border-linea bg-white px-3 py-1.5 text-[13px] font-medium hover:bg-lienzo">
            Ajustar pendente
          </button>
          {ultimo && (
            <span className="text-[13px] text-secundario tabular-nums">
              Último fecho: {kz(ultimo.valor)} · {new Date(ultimo.ts).toLocaleDateString("pt-PT", { day: "2-digit", month: "2-digit" })}
            </span>
          )}
        </div>
      ) : (
        <div className="mt-2 flex flex-col gap-1.5">
          <p className="text-[13px] text-secundario">{modo === "fecho" ? "Quanto caiu na conta neste fecho do TPA?" : "Quanto do caixa está pendente de fecho agora?"}</p>
          <div className="flex flex-wrap gap-1.5">
            <input autoFocus inputMode="decimal" value={valor} onChange={(ev) => setValor(ev.target.value)} placeholder="7 000" aria-label={modo === "fecho" ? "Quanto caiu na conta" : "Quanto está pendente"} className="w-28 rounded-[8px] border border-linea bg-white px-2.5 py-1.5 text-[14px] font-semibold tabular-nums" />
            <button type="button" disabled={aGuardar || valor.trim() === ""} onClick={() => void confirmar()} className="cursor-pointer rounded-full bg-tinta px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-50">
              {aGuardar ? "A guardar…" : "Confirmar"}
            </button>
            <button type="button" onClick={fechar} className="cursor-pointer rounded-full border border-linea bg-white px-3 py-1.5 text-[13px] font-medium hover:bg-lienzo">
              Cancelar
            </button>
          </div>
          {erro && <p role="alert" className="text-[13px] text-error-texto">{erro}</p>}
        </div>
      )}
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
      <button type="button" onClick={() => setAberto(true)} aria-label="Acertar com o dinheiro real" title="Acertar com o dinheiro real" className="absolute top-3 right-3 cursor-pointer rounded-full p-2 text-[#ffffff]/70 hover:bg-[#ffffff]/10 hover:text-[#ffffff]">
        <Pencil className="size-4" aria-hidden />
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
      <p className="text-[12px] opacity-75">Dinheiro real hoje</p>
      <div className="flex gap-2">
        <input
          autoFocus
          inputMode="decimal"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          placeholder="39 720,08"
          className="w-36 rounded-[8px] border border-[#ffffff]/30 bg-transparent px-2.5 py-1.5 text-[14px] text-[#ffffff] placeholder:text-[#ffffff]/40"
        />
        <button type="button" disabled={!Number.isFinite(n) || valor.trim() === ""} onClick={() => void guardar()} className="cursor-pointer rounded-[8px] bg-[#ffffff] px-3 py-1.5 text-[13px] font-medium text-[#141414] disabled:opacity-50">
          Guardar
        </button>
        <button
          type="button"
          onClick={() => {
            setAberto(false);
            setValor("");
            setErro("");
          }}
          className="cursor-pointer rounded-[8px] border border-[#ffffff]/35 px-3 py-1.5 text-[13px] text-[#ffffff] hover:bg-[#ffffff]/10"
        >
          Cancelar
        </button>
      </div>
      {erro && <p className="text-[12px] text-error">{erro}</p>}
    </div>
  );
}

/** O faturamento de cada dia do mês em barras. Passar o rato mostra o valor; tocar escolhe o dia. */
function GraficoDiario({
  dias,
  kz,
  selecionado,
  escolher,
}: {
  dias: { dia: string; valor: number; entregas: number }[];
  kz: (n: number) => string;
  selecionado: string | null;
  escolher: (dia: string) => void;
}) {
  const [foco, setFoco] = useState<string | null>(null);
  const maximo = Math.max(1, ...dias.map((d) => d.valor));
  const ativo = dias.find((d) => d.dia === (foco ?? selecionado)) ?? null;
  const total = dias.reduce((s, d) => s + d.valor, 0);
  const media = dias.filter((d) => d.valor > 0).length ? total / dias.filter((d) => d.valor > 0).length : 0;
  return (
    <div className="flex flex-col gap-2">
      <p className="h-6 text-[14px] tabular-nums">
        {ativo ? (
          <>
            <span className="text-secundario">
              {ativo.dia.slice(8, 10)}/{ativo.dia.slice(5, 7)} ·{" "}
            </span>
            <strong>{kz(ativo.valor)}</strong>
            <span className="text-secundario"> · {ativo.entregas} {ativo.entregas === 1 ? "entrega" : "entregas"}</span>
          </>
        ) : (
          <>
            <span className="text-secundario">Média por dia com vendas · </span>
            <strong>{kz(Math.round(media))}</strong>
          </>
        )}
      </p>
      <div className="relative flex h-40 items-end gap-[3px]" onMouseLeave={() => setFoco(null)}>
        {media > 0 && <div aria-hidden className="pointer-events-none absolute inset-x-0 border-t border-dashed border-linea" style={{ bottom: `${(media / maximo) * 100}%` }} />}
        {dias.map((d, i) => {
          const sel = d.dia === selecionado;
          const altura = d.valor > 0 ? Math.max(3, (d.valor / maximo) * 100) : 1.5;
          return (
            <button
              key={d.dia}
              type="button"
              aria-label={`${d.dia.slice(8, 10)}/${d.dia.slice(5, 7)}: ${kz(d.valor)}`}
              onMouseEnter={() => setFoco(d.dia)}
              onFocus={() => setFoco(d.dia)}
              onClick={() => escolher(d.dia)}
              className="group relative flex h-full min-w-0 flex-1 cursor-pointer items-end"
            >
              <span
                className="dash-barra block w-full rounded-t-[4px] transition-[filter,opacity] group-hover:brightness-110"
                style={{
                  height: `${altura}%`,
                  animationDelay: `${i * 12}ms`,
                  background: sel ? "var(--color-tinta)" : d.valor > 0 ? GRADIENTE_V : "var(--color-linea)",
                  opacity: selecionado && !sel ? 0.45 : 1,
                }}
              />
            </button>
          );
        })}
      </div>
      <div className="flex justify-between text-[11px] text-secundario tabular-nums">
        <span>{dias[0]?.dia.slice(8, 10)}</span>
        <span>{dias[Math.floor(dias.length / 2)]?.dia.slice(8, 10)}</span>
        <span>{dias.at(-1)?.dia.slice(8, 10)}</span>
      </div>
    </div>
  );
}
