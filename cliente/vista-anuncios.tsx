"use client";

import { useCallback, useEffect, useState } from "react";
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
  conversas: number;
  crm?: { clientes: number; vendas: number; faturamento: number };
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
  erro?: string | null;
}

const PERIODOS = [
  { id: "hoje", texto: "Hoje" },
  { id: "7d", texto: "7 dias" },
  { id: "mes", texto: "Este mês" },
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
  const [d, setD] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [aCarregar, setACarregar] = useState(false);

  const carregar = useCallback(async () => {
    setACarregar(true);
    try {
      setD(await pedir<Dados>(`/api/anuncios?periodo=${periodo}`));
      setErro("");
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setACarregar(false);
    }
  }, [periodo]);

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

  const ativos = (d?.anuncios ?? []).filter((a) => a.ativo);
  const inativos = (d?.anuncios ?? []).filter((a) => !a.ativo && a.gasto > 0);
  const conversas = (d?.campanhas ?? []).reduce((s, c) => s + c.conversas, 0);
  return (
    <section className="flex flex-col gap-4" aria-label="Anúncios">
      <div className="flex flex-wrap items-center gap-1.5">
        {PERIODOS.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={periodo === p.id}
            onClick={() => setPeriodo(p.id)}
            className={`cursor-pointer rounded-full border px-3 py-1.5 text-[13px] ${periodo === p.id ? "border-tinta bg-tinta text-white" : "border-linea bg-white"}`}
          >
            {p.texto}
          </button>
        ))}
        {aCarregar && <span className="text-[12px] text-secundario">A ler a Meta…</span>}
      </div>

      {(erro || d?.erro) && (
        <p role="alert" className="text-[13px] text-error-texto">
          {erro || `A Meta respondeu: ${d?.erro}`}
        </p>
      )}

      {d && (
        <>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
            <Cartao titulo="Gasto" valor={usd(d.gastoMoeda ?? 0)} detalhe={d.moeda === "AOA" ? "" : d.cambioHoje ? `≈ ${kz(d.gastoKz ?? 0)}` : "Escreve a taxa de câmbio no Dashboard"} />
            <Cartao titulo="Conversas iniciadas" valor={String(conversas)} detalhe={conversas ? `${usd((d.gastoMoeda ?? 0) / conversas)} por conversa` : ""} />
            <Cartao titulo="Clientes no CRM" valor={String(d.crm?.clientes ?? 0)} detalhe="Que vieram de um anúncio" />
            <Cartao titulo="Vendas entregues" valor={String(d.crm?.vendas ?? 0)} detalhe={d.crm?.faturamento ? kz(d.crm.faturamento) : ""} />
            <Cartao
              titulo="Custo por venda"
              valor={d.crm?.vendas ? (d.moeda === "AOA" ? kz((d.gastoMoeda ?? 0) / d.crm.vendas) : usd((d.gastoMoeda ?? 0) / d.crm.vendas)) : "—"}
              detalhe={d.crm?.vendas && d.moeda !== "AOA" && d.cambioHoje ? `≈ ${kz(emKz((d.gastoMoeda ?? 0) / d.crm.vendas))}` : ""}
            />
          </div>

          <Tabela titulo="Campanhas" linhas={d.campanhas ?? []} usd={usd} />
          <Tabela titulo="Anúncios ativos" linhas={ativos} usd={usd} crm kz={kz} />
          {inativos.length > 0 && <Tabela titulo="Anúncios inativos com gasto no período" linhas={inativos} usd={usd} crm kz={kz} />}
          <p className="text-[12px] leading-4 text-secundario">
            O gasto de cada dia entra sozinho no Dashboard como despesa de anúncios (convertido com a tua taxa de câmbio). Os clientes e as vendas por anúncio contam quem escreveu a partir de um anúncio de clique para o WhatsApp.
          </p>
        </>
      )}
    </section>
  );
}

function Tabela({ titulo, linhas, usd, crm, kz }: { titulo: string; linhas: Linha[]; usd: (n: number) => string; crm?: boolean; kz?: (n: number) => string }) {
  return (
    <div className="flex flex-col gap-2 overflow-x-auto rounded-[12px] border border-linea bg-white px-4 py-3">
      <p className="text-[14px] font-medium">{titulo}</p>
      {linhas.length === 0 ? (
        <p className="text-[13px] text-secundario">Nada neste período.</p>
      ) : (
        <table className="w-full min-w-[640px] text-[13px] tabular-nums">
          <thead className="text-left text-secundario">
            <tr>
              <th className="py-1 font-normal">Nome</th>
              <th className="py-1 font-normal">Estado</th>
              <th className="py-1 text-right font-normal">Gasto</th>
              <th className="py-1 text-right font-normal">Impressões</th>
              <th className="py-1 text-right font-normal">Cliques</th>
              <th className="py-1 text-right font-normal">Conversas</th>
              <th className="py-1 text-right font-normal">Custo/conversa</th>
              {crm && <th className="py-1 text-right font-normal">Vendas (CRM)</th>}
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.id} className="border-t border-linea">
                <td className="py-1.5">
                  {l.nome}
                  {l.campanha && <span className="block text-[11px] text-secundario">{l.campanha}</span>}
                </td>
                <td className="py-1.5">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] ${l.ativo ? "bg-ok/15 text-ok-texto" : "bg-fondo text-secundario"}`}>{ESTADOS[l.estado] ?? l.estado}</span>
                </td>
                <td className="py-1.5 text-right">{usd(l.gasto)}</td>
                <td className="py-1.5 text-right">{l.impressoes.toLocaleString("pt-PT")}</td>
                <td className="py-1.5 text-right">{l.cliques.toLocaleString("pt-PT")}</td>
                <td className="py-1.5 text-right">{l.conversas}</td>
                <td className="py-1.5 text-right">{l.conversas ? usd(l.gasto / l.conversas) : "—"}</td>
                {crm && (
                  <td className="py-1.5 text-right">
                    {l.crm?.vendas ?? 0}
                    {l.crm?.faturamento && kz ? <span className="block text-[11px] text-secundario">{kz(l.crm.faturamento)}</span> : null}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Cartao({ titulo, valor, detalhe }: { titulo: string; valor: string; detalhe: string }) {
  return (
    <div className="rounded-[12px] border border-linea bg-white px-4 py-3">
      <p className="text-[12px] leading-4 text-secundario">{titulo}</p>
      <p className="text-[20px] leading-7 font-medium tabular-nums">{valor}</p>
      <p className="text-[12px] leading-4 text-secundario tabular-nums">{detalhe}</p>
    </div>
  );
}
