"use client";

import { CalendarClock, Clock, PackageCheck, PackageX, Target, TrendingUp, Truck, Wallet } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { fechaEn, sumarDias } from "@/lib/agenda";
import type { DinheiroEntregador } from "@/lib/bd";
import type { Entrega } from "@/lib/entregas";
import { formatoImporte } from "@/lib/regional";
import type { Bd } from "@/lib/tipos";
import { resumirEntregas } from "@/lib/vendas";
import { useNegocio } from "./negocio";
import { GRADIENTE_H, Kpi, Painel } from "./pecas-dashboard";

// Vendas: arriba, cuánto se vendió y cobró en el periodo (y lo que trae cada entregador); debajo, el
// pipeline con cada cliente en su columna. Todo sale de los clientes y las entregas que ya existen.

type Periodo = "hoje" | "ontem" | "7d" | "mes" | "mesPassado";
const PERIODOS: { id: Periodo; texto: string }[] = [
  { id: "hoje", texto: "Hoje" },
  { id: "ontem", texto: "Ontem" },
  { id: "7d", texto: "Últimos 7 dias" },
  { id: "mes", texto: "Este mês" },
  { id: "mesPassado", texto: "Mês passado" },
];

function rango(p: Periodo, hoy: string): [string, string] {
  if (p === "hoje") return [hoy, hoy];
  if (p === "ontem") return [sumarDias(hoy, -1), sumarDias(hoy, -1)];
  if (p === "7d") return [sumarDias(hoy, -6), hoy];
  const inicioMes = `${hoy.slice(0, 7)}-01`;
  if (p === "mes") return [inicioMes, hoy];
  const finAnterior = sumarDias(inicioMes, -1);
  return [`${finAnterior.slice(0, 7)}-01`, finAnterior];
}


export function VistaVendas({ bd, ahora }: { bd: Bd; ahora: Date }) {
  const { zona, moneda } = useNegocio();
  const hoy = fechaEn(ahora, zona).fecha;
  const [periodo, setPeriodo] = useState<Periodo>("hoje");
  const [entregas, setEntregas] = useState<Entrega[] | null>(null);
  const [error, setError] = useState("");
  const kz = (n: number) => formatoImporte(n, moneda);

  // `bd` cambia con cada novedad del servidor: así todo se pone al día solo.
  useEffect(() => {
    let vivo = true;
    fetch("/api/entregas", { cache: "no-store" })
      .then((r) => r.json())
      .then((c: { ok?: boolean; entregas?: Entrega[]; error?: string }) => {
        if (!vivo) return;
        if (c.ok === false || !c.entregas) setError(c.error ?? "Não foi possível carregar as entregas");
        else {
          setEntregas(c.entregas);
          setError("");
        }
      })
      .catch(() => vivo && setError("Não foi possível carregar as entregas"));
    return () => {
      vivo = false;
    };
  }, [bd]);

  const [desde, hasta] = rango(periodo, hoy);
  const resumo = useMemo(() => resumirEntregas(entregas ?? [], desde, hasta), [entregas, desde, hasta]);

  return (
    <section className="flex flex-col gap-6" aria-label="Vendas">
      <div className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-full border border-linea bg-white p-1" role="group" aria-label="Período">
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

      {error && (
        <p role="alert" className="rounded-[8px] bg-error/10 px-3 py-2 text-[13px] text-error">
          {error}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icone={TrendingUp} titulo="Vendido" valor={resumo.faturado} kz={kz} cor="#f97316" />
        <Kpi icone={PackageCheck} titulo="Entregues" valor={resumo.vendas} cor="#2f9e6e" atraso={60} />
        <Kpi icone={Target} titulo="Taxa de sucesso" valor={resumo.taxaSucesso === null ? "—" : `${resumo.taxaSucesso}%`} cor="#3b82c4" atraso={120} />
        <Kpi icone={PackageX} titulo="Falhadas" valor={resumo.falhadas} cor="#e0584b" atraso={180} />
        <Kpi icone={Clock} titulo="Por entregar" valor={resumo.porEntregar} cor="#d9932f" atraso={240} />
        <Kpi icone={Wallet} titulo="Valor por entregar" valor={resumo.valorPorEntregar} kz={kz} cor="#8b6fd6" atraso={300} />
        <Kpi icone={CalendarClock} titulo="Remarcadas" valor={resumo.remarcadas} cor="#a3a9b5" atraso={360} />
        <Kpi icone={Truck} titulo="Taxas de entrega" valor={resumo.taxas} kz={kz} cor="#3b82c4" atraso={420} />
      </div>

      <DinheiroEmMao bd={bd} kz={kz} />

      <div className="grid gap-3 lg:grid-cols-2">
        <Painel titulo="Como pagaram">
          <Barras
            kz={kz}
            linhas={[
              { nome: "TPA", valor: resumo.porPagamento.tpa, cor: GRADIENTE_H },
              { nome: "Dinheiro", valor: resumo.porPagamento.dinheiro, cor: GRADIENTE_H },
              { nome: "Transferência", valor: resumo.porPagamento.transferencia, cor: GRADIENTE_H },
            ]}
          />
        </Painel>

        <Painel titulo="Entregadores">
          {resumo.porEntregador.length === 0 ? (
            <p className="text-[13px] text-secundario">—</p>
          ) : (
            <table className="w-full text-[13px] tabular-nums">
              <thead>
                <tr className="text-left text-[12px] text-secundario">
                  <th className="py-1 font-normal">Nome</th>
                  <th className="py-1 text-right font-normal">Entregues</th>
                  <th className="py-1 text-right font-normal">Cobrou</th>
                  <th className="py-1 text-right font-normal">Em dinheiro</th>
                  <th className="py-1 text-right font-normal">Falhadas</th>
                </tr>
              </thead>
              <tbody>
                {resumo.porEntregador.map((e) => (
                  <tr key={e.nombre} className="border-t border-linea">
                    <td className="py-1.5">{e.nombre}</td>
                    <td className="py-1.5 text-right">{e.entregues}</td>
                    <td className="py-1.5 text-right">{kz(e.cobrado)}</td>
                    <td className="py-1.5 text-right font-medium">{kz(e.dinheiro)}</td>
                    <td className="py-1.5 text-right">{e.falhadas}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Painel>

        {resumo.porProduto.length > 0 && (
          <Painel titulo="Produtos vendidos">
            <Barras kz={kz} linhas={resumo.porProduto.map((p) => ({ nome: `${p.producto} · ${p.unidades} un`, valor: p.valor, cor: GRADIENTE_H }))} />
          </Painel>
        )}
        {resumo.porZona.length > 0 && (
          <Painel titulo="Por zona">
            <Barras kz={kz} linhas={resumo.porZona.map((z) => ({ nome: `${z.zona} · ${z.entregues}`, valor: z.valor, cor: GRADIENTE_H }))} />
          </Painel>
        )}
      </div>

    </section>
  );
}

/** Lo que trae en mano cada entregador, con su botón para dejarlo a cero cuando te lo entrega. */
function DinheiroEmMao({ bd, kz }: { bd: Bd; kz: (n: number) => string }) {
  const [lista, setLista] = useState<DinheiroEntregador[] | null>(null);
  const [confirmar, setConfirmar] = useState<string | null>(null);
  const [valor, setValor] = useState("");
  const [chave, setChave] = useState("");
  const [aGuardar, setAGuardar] = useState(false);
  const [aviso, setAviso] = useState("");

  useEffect(() => {
    let vivo = true;
    fetch("/api/vendas/dinheiro", { cache: "no-store" })
      .then((r) => r.json())
      .then((c: { entregadores?: DinheiroEntregador[] }) => vivo && setLista(c.entregadores ?? []))
      .catch(() => vivo && setLista([]));
    return () => {
      vivo = false;
    };
  }, [bd]);

  // Valor real inserido (total ou parcial): o resto fica em mão dele e continua visível.
  // A chave nasce ao abrir o formulário: duplo clique/retry não regista duas vezes.
  async function zerar(nome: string, emMao: number) {
    const n = Number(valor.replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) { setAviso("Põe quanto já recebeste (maior que zero)"); return; }
    if (n > emMao) { setAviso(`Ele só tem ${kz(emMao)} em mão`); return; }
    setAGuardar(true);
    setAviso("");
    try {
      const r = await fetch("/api/vendas/dinheiro", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entregador: nome, valorEsperado: Math.round(n), chaveIdempotencia: chave }) });
      const c = (await r.json()) as { ok?: boolean; recebido?: number; entregadores?: DinheiroEntregador[]; error?: string };
      if (!r.ok || !c.ok) throw new Error(c.error ?? "Não foi possível registar");
      setLista(c.entregadores ?? []);
      const resto = Math.max(0, (c.entregadores ?? []).find((d) => d.entregador === nome)?.emMao ?? 0);
      setAviso(`Registado: recebeste ${kz(c.recebido ?? 0)} de ${nome}.${resto > 0 ? ` Ficam ${kz(resto)} em mão dele.` : ""}`);
      setConfirmar(null);
      setValor("");
      setChave("");
    } catch (e) {
      setAviso(e instanceof Error ? e.message : String(e));
    } finally {
      setAGuardar(false);
    }
  }

  const total = (lista ?? []).reduce((s, d) => s + Math.max(0, d.emMao), 0);
  return (
    <Painel titulo="Dinheiro em mão" acao={<span className="text-[18px] font-semibold tabular-nums">{kz(total)}</span>}>
      {lista === null ? (
        <p className="text-[13px] text-secundario">…</p>
      ) : lista.length === 0 ? (
        <p className="text-[13px] text-secundario">—</p>
      ) : (
        <ul className="flex flex-col">
          {lista.map((d) => (
            <li key={d.entregador} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-linea py-2 first:border-t-0">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium">{d.entregador}</p>
                {d.ultimoAcerto && (
                  <p className="text-[12px] text-secundario tabular-nums">
                    Último: {kz(d.ultimoAcerto.valor)} · {new Date(d.ultimoAcerto.ts).toLocaleDateString("pt-PT")}
                  </p>
                )}
              </div>
              <p className={`text-[16px] font-medium tabular-nums ${d.emMao > 0 ? "" : "text-secundario"}`}>{kz(d.emMao)}</p>
              {confirmar === d.entregador ? (
                <span className="flex w-full flex-col gap-1.5">
                  <span className="text-[13px] text-secundario">Quanto já recebeste de {d.entregador}? <span className="tabular-nums">(em mão {kz(d.emMao)})</span></span>
                  <span className="flex flex-wrap gap-1.5">
                    <input autoFocus inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} aria-label={`Quanto já recebeste de ${d.entregador}`} className="w-28 rounded-[8px] border border-linea bg-white px-2.5 py-1.5 text-[14px] font-semibold tabular-nums" />
                    <button
                      type="button"
                      disabled={aGuardar || valor.trim() === ""}
                      onClick={() => void zerar(d.entregador, d.emMao)}
                      className="cursor-pointer rounded-[8px] bg-tinta px-3 py-1.5 text-[13px] text-white disabled:opacity-50"
                    >
                      {aGuardar ? "A guardar…" : "Confirmar"}
                    </button>
                    <button type="button" onClick={() => { setConfirmar(null); setValor(""); setChave(""); }} className="cursor-pointer rounded-[8px] border border-linea px-3 py-1.5 text-[13px]">
                      Cancelar
                    </button>
                  </span>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={d.emMao <= 0}
                  onClick={() => { setConfirmar(d.entregador); setValor(String(Math.max(0, Math.round(d.emMao)))); setChave(crypto.randomUUID()); setAviso(""); }}
                  className="cursor-pointer rounded-[8px] border border-linea px-3 py-1.5 text-[13px] hover:bg-fondo disabled:cursor-default disabled:opacity-40"
                >
                  Zerar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {aviso && (
        <p role="status" className="text-[13px] text-secundario">
          {aviso}
        </p>
      )}
    </Painel>
  );
}

/** Barras horizontais com nome, valor e a % do total. */
function Barras({ linhas, kz }: { linhas: { nome: string; valor: number; cor: string }[]; kz: (n: number) => string }) {
  const maximo = Math.max(1, ...linhas.map((l) => l.valor));
  const total = linhas.reduce((s, l) => s + l.valor, 0);
  return (
    <div className="flex flex-col gap-2.5">
      {linhas.map((l) => (
        <div key={l.nome} className="flex flex-col gap-1">
          <p className="flex justify-between gap-2 text-[13px] tabular-nums">
            <span className="truncate">{l.nome}</span>
            <span className="shrink-0">
              <strong>{kz(l.valor)}</strong>
              {total > 0 && <span className="text-secundario"> · {Math.round((l.valor / total) * 100)}%</span>}
            </span>
          </p>
          <div className="h-2.5 overflow-hidden rounded-full bg-lienzo">
            <div className="dash-barra-h h-full rounded-full" style={{ width: `${(l.valor / maximo) * 100}%`, background: l.cor }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Cartao({ titulo, valor, detalhe }: { titulo: string; valor: string; detalhe: string }) {
  return (
    <div className="rounded-[12px] border border-linea bg-white px-4 py-3">
      <p className="text-[12px] leading-4 text-secundario">{titulo}</p>
      <p className="text-[22px] leading-7 font-medium tabular-nums">{valor}</p>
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

function Linha({ a, b, fraco }: { a: string; b: string; fraco?: boolean }) {
  return (
    <p className={`flex justify-between gap-3 text-[13px] tabular-nums ${fraco ? "text-secundario" : ""}`}>
      <span>{a}</span>
      <span className="font-medium">{b}</span>
    </p>
  );
}
