"use client";

import { ArrowDown, ArrowUp, CircleDollarSign, Eye, MessageCircle, MousePointerClick, Percent, ShoppingBag, Target, TrendingUp, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Bd } from "@/lib/tipos";
import { formatoImporte } from "@/lib/regional";
import { CampoClave } from "./campo-clave";
import { useNegocio } from "./negocio";

// Los anuncios de Meta: lo gastado (en dólares y en Kz), las campañas y los anuncios activos e
// inactivos, y lo que cada anuncio ha traído al CRM (clientes, entregas, coste por venda). El gasto
// entra solo en el dashboard como gasto de publicidad.

interface Linha {
  id: string;
  nome: string;
  campanha?: string;
  estado: string;
  ativo: boolean;
  gasto: number;
  impressoes: number;
  cliques: number;
  alcance?: number;
  conversas: number;
  crm?: { clientes: number; vendas: number; faturamento: number };
}

interface Dia {
  dia: string;
  gasto: number;
  impressoes: number;
  cliques: number;
  conversas: number;
  clientes: number;
  vendas: number;
  faturamento: number;
}

interface Dados {
  ligado: boolean;
  conta?: string | null;
  contas?: { id: string; nome: string; moeda: string; ativa: boolean }[];
  moeda?: string;
  periodo?: string;
  cambioHoje?: number;
  gastoMoeda?: number;
  gastoKz?: number;
  crm?: { clientes: number; vendas: number; faturamento: number };
  campanhas?: Linha[];
  anuncios?: Linha[];
  totais?: { gasto: number; impressoes: number; cliques: number; alcance: number; frequencia: number; conversas: number } | null;
  diario?: Dia[];
  erro?: string | null;
}

const PERIODOS = [
  { id: "hoje", texto: "Hoje" },
  { id: "ontem", texto: "Ontem" },
  { id: "7d", texto: "7 dias" },
  { id: "30d", texto: "30 dias" },
  { id: "mes", texto: "Este mês" },
  { id: "data", texto: "Data" },
] as const;

const ESTADOS: Record<string, string> = {
  ACTIVE: "Ativo",
  PAUSED: "Pausado",
  CAMPAIGN_PAUSED: "Campanha pausada",
  ADSET_PAUSED: "Conjunto pausado",
  ARCHIVED: "Arquivado",
  DELETED: "Apagado",
  IN_PROCESS: "Em análise",
  PENDING_REVIEW: "Em análise",
  DISAPPROVED: "Recusado",
  WITH_ISSUES: "Com problemas",
};

async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: "no-store", ...init, headers: { "content-type": "application/json" } });
  const c = (await r.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
  if (!r.ok || c.ok === false) throw new Error(c.error ?? `Erro ${r.status}`);
  return c;
}

export function VistaAnuncios(_: { bd: Bd }) {
  const { moneda } = useNegocio();
  const kz = (n: number) => formatoImporte(n, moneda);
  const [periodo, setPeriodo] = useState<(typeof PERIODOS)[number]["id"]>("hoje");
  const hojeLocal = new Date().toLocaleDateString("en-CA");
  const [desde, setDesde] = useState(hojeLocal);
  const [ate, setAte] = useState(hojeLocal);
  const [d, setD] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [aCarregar, setACarregar] = useState(false);

  const carregar = useCallback(async () => {
    if (periodo === "data" && (!desde || !ate || ate < desde)) {
      setErro("Escolhe as duas datas, com a final igual ou depois da inicial.");
      return;
    }
    setACarregar(true);
    try {
      const q = periodo === "data" ? `periodo=data&desde=${desde}&ate=${ate}` : `periodo=${periodo}`;
      setD(await pedir<Dados>(`/api/anuncios?${q}`));
      setErro("");
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setACarregar(false);
    }
  }, [periodo, desde, ate]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const escolherConta = async (id: string) => {
    try {
      await pedir("/api/financas/config", { method: "POST", body: JSON.stringify({ contaAnuncios: id }) });
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    }
  };

  const usd = (n: number) => `${d?.moeda === "AOA" ? "" : "$"}${n.toLocaleString("pt-PT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${d?.moeda === "AOA" ? " Kz" : ""}`;
  const emKz = (n: number) => (d?.moeda === "AOA" ? n : n * (d?.cambioHoje ?? 0));

  if (d && !d.ligado) {
    return (
      <section className="flex max-w-2xl flex-col gap-3 rounded-[12px] border border-linea bg-white px-5 py-4">
        <p className="text-[16px] font-medium">Ligar a tua conta de anúncios da Meta</p>
        <p className="text-[13px] text-secundario">Cola aqui o token do utilizador do sistema com a permissão ads_read (só leitura: o CRM vê os anúncios, não os muda nem gasta dinheiro).</p>
        <CampoClave nombre="META_ADS_TOKEN" etiqueta="Token dos anúncios da Meta" alGuardar={() => void carregar()} />
      </section>
    );
  }
  if (d && d.ligado && !d.conta) {
    return (
      <section className="flex max-w-2xl flex-col gap-2 rounded-[12px] border border-linea bg-white px-5 py-4">
        <p className="text-[16px] font-medium">Escolhe a tua conta de anúncios</p>
        {d.erro && <p className="text-[13px] text-error-texto">{d.erro}</p>}
        {(d.contas ?? []).map((c) => (
          <button key={c.id} type="button" onClick={() => void escolherConta(c.id)} className="cursor-pointer rounded-[8px] border border-linea px-3 py-2 text-left text-[14px] hover:bg-fondo">
            {c.nome} · {c.moeda} {c.ativa ? "" : "· inativa"}
          </button>
        ))}
      </section>
    );
  }

  const t = d?.totais;
  const gasto = t?.gasto ?? d?.gastoMoeda ?? 0;
  const conversas = t?.conversas ?? (d?.campanhas ?? []).reduce((s, c) => s + c.conversas, 0);
  const vendas = d?.crm?.vendas ?? 0;
  const faturamento = d?.crm?.faturamento ?? 0;
  const gastoKz = d?.gastoKz ?? emKz(gasto);
  const custoVenda = vendas ? gasto / vendas : 0;
  const retorno = gastoKz > 0 ? faturamento / gastoKz : 0;
  const ctr = t && t.impressoes ? (t.cliques / t.impressoes) * 100 : 0;
  const cpc = t && t.cliques ? gasto / t.cliques : 0;
  const cpm = t && t.impressoes ? (gasto / t.impressoes) * 1000 : 0;
  const n = (x: number) => x.toLocaleString("pt-PT");

  return (
    <section className="flex flex-col gap-4" aria-label="Anúncios">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-full border border-linea bg-white p-1">
          {PERIODOS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={periodo === p.id}
              onClick={() => setPeriodo(p.id)}
              className={`cursor-pointer rounded-full px-3.5 py-1.5 text-[13px] transition ${periodo === p.id ? "bg-tinta font-medium text-white" : "hover:bg-lienzo"}`}
            >
              {p.texto}
            </button>
          ))}
        </div>
        {periodo === "data" && (
          <span className="flex flex-wrap items-center gap-1.5 text-[13px] text-secundario">
            <label className="flex items-center gap-1.5">
              De
              <input type="date" value={desde} max={ate || undefined} onChange={(e) => setDesde(e.target.value)} className="rounded-full border border-linea bg-white px-2.5 py-1.5 text-[13px] text-tinta" />
            </label>
            <label className="flex items-center gap-1.5">
              até
              <input type="date" value={ate} min={desde || undefined} max={hojeLocal} onChange={(e) => setAte(e.target.value)} className="rounded-full border border-linea bg-white px-2.5 py-1.5 text-[13px] text-tinta" />
            </label>
          </span>
        )}
        {aCarregar && <span className="animate-pulse text-[12px] text-secundario">A ler a Meta…</span>}
      </div>

      {(erro || d?.erro) && (
        <p role="alert" className="text-[13px] text-error-texto">
          {erro || `A Meta respondeu: ${d?.erro}`}
        </p>
      )}

      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="dash-entra relative col-span-2 overflow-hidden rounded-[16px] bg-gradient-to-br from-[#1d3b8b] to-[#0b1324] px-5 py-5 text-[#ffffff] shadow-[0_8px_24px_rgba(11,19,36,0.25)] lg:col-span-1">
              <div aria-hidden className="absolute -top-10 -right-10 size-32 rounded-full bg-[#3b82f6]/30 blur-2xl" />
              <p className="flex items-center gap-2 text-[13px] opacity-80">
                <CircleDollarSign className="size-4" aria-hidden /> Gasto
              </p>
              <p className="mt-1 text-[30px] leading-9 font-semibold tabular-nums">{usd(gasto)}</p>
              {d.moeda !== "AOA" && gastoKz > 0 && <p className="text-[13px] opacity-75 tabular-nums">≈ {kz(gastoKz)}</p>}
            </div>
            <Kpi icone={MessageCircle} titulo="Conversas" valor={n(conversas)} cor="#25d366" atraso={60} />
            <Kpi icone={Target} titulo="Custo por conversa" valor={conversas ? usd(gasto / conversas) : "—"} cor="#f97316" atraso={120} />
            <Kpi icone={ShoppingBag} titulo="Vendas" valor={n(vendas)} cor="#2f9e6e" atraso={180} />
            <Kpi icone={CircleDollarSign} titulo="Custo por venda" valor={vendas ? usd(custoVenda) : "—"} cor="#e0584b" atraso={240} />
            <Kpi icone={TrendingUp} titulo="Retorno" valor={retorno ? `${retorno.toLocaleString("pt-PT", { maximumFractionDigits: 1 })}×` : "—"} cor="#2f9e6e" atraso={300} />
            <Kpi icone={Users} titulo="Clientes no CRM" valor={n(d.crm?.clientes ?? 0)} cor="#8b6fd6" atraso={360} />
            <Kpi icone={Eye} titulo="Alcance" valor={t ? n(t.alcance) : "—"} cor="#3b82c4" atraso={420} />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <Mini icone={Percent} titulo="CTR" valor={t ? `${ctr.toLocaleString("pt-PT", { maximumFractionDigits: 2 })}%` : "—"} />
            <Mini icone={MousePointerClick} titulo="CPC" valor={cpc ? usd(cpc) : "—"} />
            <Mini icone={Eye} titulo="CPM" valor={cpm ? usd(cpm) : "—"} />
          </div>

          {(d.diario ?? []).length > 1 && <GraficoDiario dias={d.diario ?? []} usd={usd} kz={kz} />}

          {t && <Funil passos={[["Impressões", t.impressoes], ["Cliques", t.cliques], ["Conversas", conversas], ["Clientes no CRM", d.crm?.clientes ?? 0], ["Vendas", vendas]]} />}

          <Tabela titulo="Campanhas" linhas={d.campanhas ?? []} usd={usd} />
          <Tabela titulo="Anúncios" linhas={(d.anuncios ?? []).filter((a) => a.ativo || a.gasto > 0)} usd={usd} crm kz={kz} />
        </>
      )}
    </section>
  );
}

function Kpi({ icone: Icone, titulo, valor, cor, atraso = 0 }: { icone: typeof Eye; titulo: string; valor: string; cor: string; atraso?: number }) {
  return (
    <div
      className="dash-entra rounded-[16px] border border-linea bg-white px-4 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:-translate-y-0.5 hover:shadow-[0_8px_20px_rgba(0,0,0,0.08)]"
      style={{ animationDelay: `${atraso}ms` }}
    >
      <div className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-[10px]" style={{ background: `color-mix(in oklab, ${cor} 16%, transparent)`, color: cor }}>
          <Icone className="size-4" aria-hidden />
        </span>
        <p className="text-[13px] text-secundario">{titulo}</p>
      </div>
      <p className="mt-2 text-[22px] leading-7 font-semibold tabular-nums">{valor}</p>
    </div>
  );
}

function Mini({ icone: Icone, titulo, valor }: { icone: typeof Eye; titulo: string; valor: string }) {
  return (
    <div className="dash-entra flex items-center gap-2 rounded-[12px] border border-linea bg-white px-3 py-2.5">
      <Icone className="size-4 shrink-0 text-secundario" aria-hidden />
      <span className="text-[12px] text-secundario">{titulo}</span>
      <span className="ml-auto text-[15px] font-semibold tabular-nums">{valor}</span>
    </div>
  );
}

const METRICAS = [
  { id: "gasto", nome: "Gasto", cor: "#3b82f6" },
  { id: "conversas", nome: "Conversas", cor: "#25d366" },
  { id: "cliques", nome: "Cliques", cor: "#8b6fd6" },
  { id: "vendas", nome: "Vendas", cor: "#2f9e6e" },
] as const;

/** Um gráfico dia a dia; escolhes o que ver. Passar o rato (ou tocar) mostra o dia. */
function GraficoDiario({ dias, usd, kz }: { dias: Dia[]; usd: (n: number) => string; kz: (n: number) => string }) {
  const [metrica, setMetrica] = useState<(typeof METRICAS)[number]["id"]>("gasto");
  const [foco, setFoco] = useState<string | null>(null);
  const cor = METRICAS.find((m) => m.id === metrica)!.cor;
  const valor = (d: Dia) => d[metrica];
  const maximo = Math.max(1e-9, ...dias.map(valor));
  const ativo = dias.find((d) => d.dia === foco);
  const fmt = (d: Dia) => (metrica === "gasto" ? usd(d.gasto) : metrica === "vendas" ? `${d.vendas} · ${kz(d.faturamento)}` : String(d[metrica]));
  return (
    <div className="dash-entra flex flex-col gap-3 rounded-[16px] border border-linea bg-white px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[15px] font-semibold">Evolução diária</p>
        <div className="flex flex-wrap gap-1">
          {METRICAS.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={metrica === m.id}
              onClick={() => setMetrica(m.id)}
              className={`cursor-pointer rounded-full px-3 py-1 text-[12px] transition ${metrica === m.id ? "text-[#ffffff]" : "bg-lienzo hover:brightness-95"}`}
              style={metrica === m.id ? { background: m.cor } : undefined}
            >
              {m.nome}
            </button>
          ))}
        </div>
      </div>
      <p className="h-5 text-[13px] tabular-nums">
        {ativo ? (
          <>
            <span className="text-secundario">
              {ativo.dia.slice(8, 10)}/{ativo.dia.slice(5, 7)} ·{" "}
            </span>
            <strong>{fmt(ativo)}</strong>
          </>
        ) : null}
      </p>
      <div className="flex h-40 items-end gap-[3px]" onMouseLeave={() => setFoco(null)}>
        {dias.map((d, i) => (
          <button
            key={`${metrica}-${d.dia}`}
            type="button"
            aria-label={`${d.dia.slice(8, 10)}/${d.dia.slice(5, 7)}: ${fmt(d)}`}
            onMouseEnter={() => setFoco(d.dia)}
            onFocus={() => setFoco(d.dia)}
            onClick={() => setFoco(d.dia)}
            className="group flex h-full min-w-0 flex-1 cursor-pointer items-end"
          >
            <span
              className="dash-barra block w-full rounded-t-[4px] group-hover:brightness-110"
              style={{ height: `${valor(d) > 0 ? Math.max(3, (valor(d) / maximo) * 100) : 1.5}%`, background: valor(d) > 0 ? cor : "var(--color-linea)", animationDelay: `${i * 12}ms`, opacity: foco && foco !== d.dia ? 0.5 : 1 }}
            />
          </button>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-secundario tabular-nums">
        <span>{dias[0]?.dia.slice(8, 10)}/{dias[0]?.dia.slice(5, 7)}</span>
        <span>{dias.at(-1)?.dia.slice(8, 10)}/{dias.at(-1)?.dia.slice(5, 7)}</span>
      </div>
    </div>
  );
}

/** Do anúncio à venda: quantos passam de cada passo para o seguinte. */
function Funil({ passos }: { passos: [string, number][] }) {
  const maximo = Math.max(1, passos[0][1]);
  return (
    <div className="dash-entra flex flex-col gap-2 rounded-[16px] border border-linea bg-white px-4 py-4">
      <p className="text-[15px] font-semibold">Do anúncio à venda</p>
      {passos.map(([nome, v], i) => {
        // Escala logarítmica: as impressões são milhares, as vendas dezenas.
        const largura = v > 0 ? Math.max(6, (Math.log10(v + 1) / Math.log10(maximo + 1)) * 100) : 0;
        const antes = i > 0 ? passos[i - 1][1] : 0;
        return (
          <div key={nome} className="flex items-center gap-3">
            <span className="w-28 shrink-0 text-[13px] text-secundario">{nome}</span>
            <div className="h-7 flex-1 overflow-hidden rounded-[8px] bg-lienzo">
              <div className="dash-barra-h h-full rounded-[8px]" style={{ width: `${largura}%`, background: `color-mix(in oklab, #3b82f6 ${100 - i * 20}%, #2f9e6e)`, animationDelay: `${i * 80}ms` }} />
            </div>
            <span className="w-20 shrink-0 text-right text-[14px] font-semibold tabular-nums">{v.toLocaleString("pt-PT")}</span>
            <span className="w-14 shrink-0 text-right text-[12px] text-secundario tabular-nums">{i > 0 && antes > 0 ? `${((v / antes) * 100).toLocaleString("pt-PT", { maximumFractionDigits: 1 })}%` : ""}</span>
          </div>
        );
      })}
    </div>
  );
}

type Coluna = "nome" | "gasto" | "conversas" | "custoConversa" | "ctr" | "vendas" | "custoVenda";

/** As campanhas ou os anúncios; toca no título de uma coluna para ordenar. */
function Tabela({ titulo, linhas, usd, crm, kz }: { titulo: string; linhas: Linha[]; usd: (n: number) => string; crm?: boolean; kz?: (n: number) => string }) {
  const [ordem, setOrdem] = useState<{ col: Coluna; desc: boolean }>({ col: "gasto", desc: true });
  const val = (l: Linha, c: Coluna): number | string => {
    switch (c) {
      case "nome":
        return l.nome.toLowerCase();
      case "gasto":
        return l.gasto;
      case "conversas":
        return l.conversas;
      case "custoConversa":
        return l.conversas ? l.gasto / l.conversas : Infinity;
      case "ctr":
        return l.impressoes ? l.cliques / l.impressoes : 0;
      case "vendas":
        return l.crm?.vendas ?? 0;
      case "custoVenda":
        return l.crm?.vendas ? l.gasto / l.crm.vendas : Infinity;
    }
  };
  const ordenadas = useMemo(
    () =>
      [...linhas].sort((a, b) => {
        const x = val(a, ordem.col);
        const y = val(b, ordem.col);
        const r = x < y ? -1 : x > y ? 1 : 0;
        return ordem.desc ? -r : r;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [linhas, ordem],
  );
  const Cab = ({ col, texto, direita = true }: { col: Coluna; texto: string; direita?: boolean }) => (
    <th className={`py-2 font-normal ${direita ? "text-right" : ""}`}>
      <button
        type="button"
        onClick={() => setOrdem({ col, desc: ordem.col === col ? !ordem.desc : col !== "nome" && col !== "custoConversa" && col !== "custoVenda" })}
        className={`inline-flex cursor-pointer items-center gap-0.5 hover:text-tinta ${ordem.col === col ? "font-medium text-tinta" : ""}`}
      >
        {texto}
        {ordem.col === col && (ordem.desc ? <ArrowDown className="size-3" aria-hidden /> : <ArrowUp className="size-3" aria-hidden />)}
      </button>
    </th>
  );
  const maximo = Math.max(1e-9, ...linhas.map((l) => l.gasto));
  return (
    <div className="dash-entra flex flex-col gap-2 overflow-x-auto rounded-[16px] border border-linea bg-white px-4 py-4">
      <p className="text-[15px] font-semibold">{titulo}</p>
      {linhas.length === 0 ? (
        <p className="text-[13px] text-secundario">—</p>
      ) : (
        <table className="w-full min-w-[680px] text-[13px] tabular-nums">
          <thead className="text-left text-secundario">
            <tr>
              <Cab col="nome" texto="Nome" direita={false} />
              <Cab col="gasto" texto="Gasto" />
              <Cab col="conversas" texto="Conversas" />
              <Cab col="custoConversa" texto="Custo/conversa" />
              <Cab col="ctr" texto="CTR" />
              {crm && <Cab col="vendas" texto="Vendas" />}
              {crm && <Cab col="custoVenda" texto="Custo/venda" />}
            </tr>
          </thead>
          <tbody>
            {ordenadas.map((l) => (
              <tr key={l.id} className="border-t border-linea transition hover:bg-lienzo">
                <td className="py-2 pr-3">
                  <span className="flex items-center gap-2">
                    <span aria-hidden className={`size-2 shrink-0 rounded-full ${l.ativo ? "bg-ok" : "bg-linea"}`} title={ESTADOS[l.estado] ?? l.estado} />
                    <span className="min-w-0">
                      <span className="block truncate">{l.nome}</span>
                      {l.campanha && <span className="block truncate text-[11px] text-secundario">{l.campanha}</span>}
                    </span>
                  </span>
                </td>
                <td className="py-2 text-right">
                  <span className="flex items-center justify-end gap-2">
                    <span aria-hidden className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-lienzo sm:block">
                      <span className="block h-full rounded-full bg-[#3b82f6]" style={{ width: `${(l.gasto / maximo) * 100}%` }} />
                    </span>
                    {usd(l.gasto)}
                  </span>
                </td>
                <td className="py-2 text-right">{l.conversas}</td>
                <td className="py-2 text-right">{l.conversas ? usd(l.gasto / l.conversas) : "—"}</td>
                <td className="py-2 text-right">{l.impressoes ? `${((l.cliques / l.impressoes) * 100).toLocaleString("pt-PT", { maximumFractionDigits: 2 })}%` : "—"}</td>
                {crm && (
                  <td className="py-2 text-right">
                    {l.crm?.vendas ?? 0}
                    {l.crm?.faturamento && kz ? <span className="block text-[11px] text-secundario">{kz(l.crm.faturamento)}</span> : null}
                  </td>
                )}
                {crm && <td className="py-2 text-right">{l.crm?.vendas ? usd(l.gasto / l.crm.vendas) : "—"}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
