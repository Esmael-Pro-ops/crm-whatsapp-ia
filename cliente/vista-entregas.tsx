"use client";

import { ConversaEntrega } from "./conversa-entrega";
import { CalendarClock, ChevronDown, ChevronLeft, ChevronRight, Clock, ImagePlus, MapPin, PackageCheck, PackageX, Phone, Sparkles, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fechaEn, sumarDias } from "@/lib/agenda";
import { type CatalogoEntregas, type Entrega, type EstadoEntregaDomicilio, normalizarTexto, type Pagamento } from "@/lib/entregas";
import { formatoImporte } from "@/lib/regional";
import type { Bd } from "@/lib/tipos";
import { abrirCliente } from "./navegacion";
import { useNegocio } from "./negocio";
import { Kpi } from "./pecas-dashboard";

// Entregas a domicilio, por día: lo que marca el asistente y lo que cierra el entregador. Debajo, los
// productos y las zonas con su tasa; al guardarlos por primera vez, el asistente pasa a marcar entregas.

const DIAS_PT = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const MESES_PT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function textoDiaPt(dia: string): string {
  const d = new Date(`${dia}T12:00:00Z`);
  return `${DIAS_PT[d.getUTCDay()]}, ${d.getUTCDate()} ${MESES_PT[d.getUTCMonth()]}`;
}

const ESTADOS: Record<EstadoEntregaDomicilio, { texto: string; clase: string }> = {
  agendada: { texto: "Agendada", clase: "bg-fondo text-tinta" },
  em_rota: { texto: "Saiu para entrega", clase: "bg-atencion/15 text-atencion-texto" },
  entregue: { texto: "Entregue", clase: "bg-ok/12 text-ok-texto" },
  remarcada: { texto: "Remarcada", clase: "bg-fondo text-secundario" },
  cancelada: { texto: "Cancelada", clase: "bg-error/10 text-error" },
  imprevisto: { texto: "Imprevisto", clase: "bg-error/10 text-error" },
};

const PAGAMENTOS_PT: Record<Pagamento, string> = { tpa: "TPA", dinheiro: "Dinheiro", transferencia: "Transferência" };

async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "content-type": "application/json", ...init?.headers }, cache: "no-store" });
  const cuerpo = (await r.json().catch(() => null)) as (T & { ok?: boolean; error?: string }) | null;
  if (!r.ok || !cuerpo || cuerpo.ok === false) throw new Error(cuerpo?.error ?? `Erro ${r.status}`);
  return cuerpo;
}

export function VistaEntregas({ bd, ahora }: { bd: Bd; ahora: Date }) {
  const { zona, moneda } = useNegocio();
  const hoy = fechaEn(ahora, zona).fecha;
  const [dia, setDia] = useState(hoy);
  const [entregas, setEntregas] = useState<Entrega[] | null>(null);
  const [error, setError] = useState("");
  const [abertas, setAbertas] = useState(true);
  const [produtos, setProdutos] = useState<{ nombre: string; precio: number }[]>([]);
  const [entregadores, setEntregadores] = useState<string[]>([]);
  useEffect(() => {
    void pedir<{ entregadores?: { nombre: string }[] }>("/api/entregas/entregadores")
      .then((r) => setEntregadores((r.entregadores ?? []).map((x) => x.nombre)))
      .catch(() => {});
  }, []);
  const kz = (n: number) => formatoImporte(n, moneda);

  useEffect(() => {
    void pedir<{ catalogo?: { productos: { nombre: string; precio: number }[] } }>("/api/entregas/catalogo")
      .then((c) => setProdutos(c.catalogo?.productos ?? []))
      .catch(() => {});
  }, []);

  const cargar = useCallback(async () => {
    try {
      const r = await pedir<{ entregas: Entrega[] }>(`/api/entregas?dia=${dia}`);
      setEntregas(r.entregas);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [dia]);

  // `bd` cambia con cada novedad del servidor: así la lista se pone al día sola.
  useEffect(() => {
    void cargar();
  }, [cargar, bd]);

  const cambiar = async (id: string, cambios: Record<string, unknown>) => {
    try {
      await pedir(`/api/entregas/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(cambios) });
      await cargar();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const lista = entregas ?? [];
  // Ordem do dia: agendadas em cima, entregues a seguir, remarcadas depois e canceladas no fundo.
  const ORDEM: Record<EstadoEntregaDomicilio, number> = { agendada: 0, em_rota: 0, entregue: 1, remarcada: 2, cancelada: 3, imprevisto: 3 };
  const listaOrdenada = [...lista].sort((a, b) => ORDEM[a.estado] - ORDEM[b.estado] || (a.hora || "99:99").localeCompare(b.hora || "99:99"));
  const activas = lista.filter((e) => e.estado === "agendada" || e.estado === "em_rota");
  const entregues = lista.filter((e) => e.estado === "entregue");
  const falhadas = lista.filter((e) => e.estado === "cancelada" || e.estado === "imprevisto");
  const prefijo = dia === hoy ? "Hoje · " : dia === sumarDias(hoy, 1) ? "Amanhã · " : "";

  return (
    <section className="flex flex-col gap-4" aria-label="Entregas">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-full border border-linea bg-white p-1 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
          <button type="button" onClick={() => setDia(sumarDias(dia, -1))} className="cursor-pointer rounded-full p-2 hover:bg-lienzo" aria-label="Dia anterior">
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <label className="relative min-w-40 cursor-pointer text-center text-[15px] font-semibold">
            {prefijo}
            {textoDiaPt(dia)}
            <input
              type="date"
              value={dia}
              onChange={(e) => e.target.value && setDia(e.target.value)}
              onClick={(e) => (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.()}
              className="absolute inset-0 cursor-pointer opacity-0"
              aria-label="Escolher o dia"
            />
          </label>
          <button type="button" onClick={() => setDia(sumarDias(dia, 1))} className="cursor-pointer rounded-full p-2 hover:bg-lienzo" aria-label="Dia seguinte">
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
        {dia !== hoy && (
          <button type="button" onClick={() => setDia(hoy)} className="cursor-pointer rounded-full border border-linea bg-white px-3 py-2 text-[13px] hover:bg-lienzo">
            Hoje
          </button>
        )}
        <div className="ml-auto">
          <AnalisarConversas depois={cargar} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi icone={Clock} titulo="Por entregar" valor={activas.length} cor="#d9932f" />
        <Kpi icone={PackageCheck} titulo="Entregues" valor={entregues.length} cor="#2f9e6e" atraso={60} />
        <Kpi icone={PackageX} titulo="Falhadas" valor={falhadas.length} cor="#e0584b" atraso={120} />
        <Kpi icone={CalendarClock} titulo="Remarcadas" valor={lista.filter((e) => e.estado === "remarcada").length} cor="#a3a9b5" atraso={180} />
        <div className="col-span-2 lg:col-span-1">
          <Kpi icone={TrendingUp} titulo="Faturado" valor={entregues.reduce((s, e) => s + e.total - (e.taxaExtra ?? 0), 0)} kz={kz} cor="#f97316" atraso={240} />
        </div>
      </div>

      <NovaEntrega
        dia={dia}
        criada={async (e) => {
          setDia(e.dia);
          await cargar();
        }}
      />

      {error && (
        <p role="alert" className="rounded-[8px] bg-error/10 px-3 py-2 text-[13px] text-error">
          {error}
        </p>
      )}

      {entregas === null ? (
        <p className="text-[14px] text-secundario">A carregar…</p>
      ) : lista.length === 0 ? (
        <p className="rounded-[16px] border border-dashed border-linea bg-white px-6 py-10 text-center text-[14px] text-secundario">Sem entregas neste dia.</p>
      ) : (
        <details open={abertas} onToggle={(ev) => setAbertas((ev.target as HTMLDetailsElement).open)} className="rounded-[16px] border border-linea bg-white">
          <summary className="flex cursor-pointer items-center gap-2 px-4 py-3 text-[15px] font-semibold">
            Entregas do dia
            <span className="rounded-full bg-lienzo px-2 py-0.5 text-[12px] font-medium text-secundario tabular-nums">{lista.length}</span>
          </summary>
          <ul className="flex flex-col gap-2 border-t border-linea p-3">
            {listaOrdenada.map((e) => (
              <FilaEntrega
                key={e.id}
                e={e}
                kz={kz}
                cambiar={cambiar}
                produtos={produtos}
                entregadores={entregadores}
                destinos={lista.filter((x) => x.id !== e.id).map((x) => ({ id: x.id, nome: `${x.nombre} · ${x.producto}` }))}
              />
            ))}
          </ul>
        </details>
      )}

      <Entregadores />
      <EditorCatalogo />
    </section>
  );
}

function Resumo({ titulo, valor, detalhe }: { titulo: string; valor: string; detalhe: string }) {
  return (
    <div className="rounded-[12px] border border-linea bg-white px-4 py-3">
      <p className="text-[12px] leading-4 text-secundario">{titulo}</p>
      <p className="text-[22px] leading-7 font-medium tabular-nums">{valor}</p>
      {detalhe && <p className="text-[12px] leading-4 text-secundario tabular-nums">{detalhe}</p>}
    </div>
  );
}

/** Cambiar el producto, la cantidad o el precio. También después de entregar: el total y las cuentas cambian con ella. */
function AlterarProduto({
  e,
  kz,
  produtos,
  cambiar,
}: {
  e: Entrega;
  kz: (n: number) => string;
  produtos: { nombre: string; precio: number }[];
  cambiar: (id: string, c: Record<string, unknown>) => Promise<void>;
}) {
  const [aberto, setAberto] = useState(false);
  const [produto, setProduto] = useState(e.producto);
  const [quantidade, setQuantidade] = useState(e.cantidad);
  const [preco, setPreco] = useState(String(e.precio));
  const [aGuardar, setAGuardar] = useState(false);
  if (!aberto) {
    return (
      <div>
        <button
          type="button"
          onClick={() => {
            setProduto(e.producto);
            setQuantidade(e.cantidad);
            setPreco(String(e.precio));
            setAberto(true);
          }}
          className="cursor-pointer rounded-[8px] border border-linea px-3 py-1.5 text-[13px] hover:bg-lienzo"
        >
          Alterar produto ou preço
        </button>
      </div>
    );
  }
  const precoNum = /^\d+$/.test(preco.trim()) ? Number(preco.trim()) : NaN;
  const valido = Number.isInteger(precoNum) && precoNum >= 0 && quantidade >= 1 && quantidade <= 50;
  const novoTotal = valido ? precoNum * quantidade + e.taxa + (e.taxaExtra ?? 0) : null;
  const igual = produto === e.producto && quantidade === e.cantidad && precoNum === e.precio;
  const guardar = async () => {
    if (!valido) return;
    setAGuardar(true);
    await cambiar(e.id, { produto, quantidade, preco: precoNum });
    setAGuardar(false);
    setAberto(false);
  };
  const campo = "h-10 rounded-[8px] border border-linea bg-white px-2.5 text-[14px] text-tinta";
  return (
    <div className="flex max-w-xl flex-col gap-2 rounded-[10px] border border-linea p-3">
      {e.estado === "entregue" && <p className="text-[12px] text-secundario">Já foi entregue: ao guardar, mudam o total, as vendas e o Dashboard.</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Produto
          <select
            value={produto}
            onChange={(ev) => {
              setProduto(ev.target.value);
              const p = produtos.find((x) => x.nombre === ev.target.value);
              if (p) setPreco(String(p.precio));
            }}
            className={campo}
          >
            {!produtos.some((p) => p.nombre === e.producto) && <option value={e.producto}>{e.producto}</option>}
            {produtos.map((p) => (
              <option key={p.nombre} value={p.nombre}>
                {p.nombre} · {kz(p.precio)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Quantidade
          <input type="number" min={1} max={50} value={quantidade} onChange={(ev) => setQuantidade(Math.max(1, Math.min(50, Number(ev.target.value) || 1)))} className={`${campo} w-20`} />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-secundario">
          Preço por unidade (Kz)
          <input inputMode="numeric" value={preco} onChange={(ev) => setPreco(ev.target.value.replace(/[^\d]/g, ""))} className={`${campo} w-32`} />
        </label>
      </div>
      <p className="text-[13px]">
        Novo total: <strong className="tabular-nums">{novoTotal === null ? "—" : kz(novoTotal)}</strong>
        {e.taxa + (e.taxaExtra ?? 0) > 0 && <span className="text-secundario"> (com as taxas)</span>}
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={() => setAberto(false)} className="cursor-pointer rounded-[8px] px-3 py-1.5 text-[13px] text-secundario hover:bg-lienzo">
          Cancelar
        </button>
        <button
          type="button"
          disabled={!valido || igual || aGuardar}
          onClick={() => void guardar()}
          className="cursor-pointer rounded-[8px] bg-tinta px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-50"
        >
          {aGuardar ? "A guardar…" : "Guardar"}
        </button>
      </div>
    </div>
  );
}

function FilaEntrega({
  e,
  kz,
  cambiar,
  produtos,
  destinos,
  entregadores,
}: {
  e: Entrega;
  kz: (n: number) => string;
  cambiar: (id: string, c: Record<string, unknown>) => Promise<void>;
  produtos: { nombre: string; precio: number }[];
  destinos: { id: string; nome: string }[];
  entregadores: string[];
}) {
  const [local, setLocal] = useState("");
  // Quem entregou: o que já está, ou o único entregador, ou o primeiro.
  const [quem, setQuem] = useState(e.entregador || entregadores[0] || "");
  useEffect(() => {
    if (!quem && entregadores[0]) setQuem(entregadores[0]);
  }, [entregadores, quem]);
  const comQuem = (c: Record<string, unknown>) => (quem ? { ...c, entregador: quem } : c);
  const [motivo, setMotivo] = useState(e.motivo ?? "");
  const [novoDia, setNovoDia] = useState("");
  const estado = ESTADOS[e.estado];
  const aberta = e.estado === "agendada" || e.estado === "em_rota";
  // Cada cartão minimiza/expande como no aplicativo do entregador: agendadas abrem, fechadas vêm minimizadas.
  const [expandida, setExpandida] = useState(aberta);

  return (
    <li className="dash-entra flex flex-col gap-3 rounded-[14px] border border-linea bg-white px-4 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:shadow-[0_6px_16px_rgba(0,0,0,0.06)]">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span
          className="rounded-[8px] px-2 py-0.5 text-[15px] font-semibold text-white tabular-nums"
          style={{ background: e.estado === "entregue" ? "var(--color-ok)" : e.estado === "cancelada" || e.estado === "imprevisto" ? "var(--color-error)" : e.estado === "remarcada" ? "var(--color-secundario)" : "linear-gradient(135deg, #3b82f6, #2f9e6e)" }}
        >
          {e.hora || "Sem hora"}
        </span>
        <button type="button" onClick={() => abrirCliente(e.leadId)} className="cursor-pointer text-[15px] font-medium underline-offset-2 hover:underline">
          {e.nombre}
        </button>
        <span className={`rounded-full px-2 py-0.5 text-[12px] leading-4 font-medium ${estado.clase}`}>{estado.texto}</span>
        <span className="text-[13px] text-secundario">{e.cantidad}× {e.producto}</span>
        <span className="ml-auto text-[15px] font-medium tabular-nums">{kz(e.total)}</span>
        <button type="button" aria-expanded={expandida} aria-label={expandida ? "Minimizar entrega" : "Expandir entrega"} onClick={() => setExpandida(!expandida)} className="cursor-pointer rounded-full p-1 hover:bg-lienzo">
          <ChevronDown aria-hidden className={`size-5 text-secundario transition-transform ${expandida ? "rotate-180" : ""}`} />
        </button>
      </div>
      {expandida && (
        <>

      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] leading-[18px] text-secundario">
        <span className="inline-flex flex-wrap items-center gap-1">
          {e.cantidad}× {e.producto}{" "}
          · {kz(e.subtotal)}
          {e.taxa > 0 ? ` + taxa ${kz(e.taxa)}` : ""}
          {(e.taxaExtra ?? 0) > 0 ? ` + taxa adicional ${kz(e.taxaExtra ?? 0)}` : ""}
        </span>
        <a href={`tel:+${e.telefono}`} className="inline-flex items-center gap-1 hover:text-tinta">
          <Phone className="size-3.5" aria-hidden />+{e.telefono}
        </a>
        {e.localPorConfirmar ? (
          <span className="rounded-full bg-atencion/15 px-2 text-atencion-texto">Local por confirmar</span>
        ) : (
          <a
            href={`https://www.google.com/maps/search/${encodeURIComponent(`${e.local} ${e.zona ?? ""} Angola`)}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 hover:text-tinta"
          >
            <MapPin className="size-3.5" aria-hidden />
            {e.local}
            {e.zona ? ` (${e.zona})` : ""}
          </a>
        )}
        {e.pagamento && <span>Pago: {PAGAMENTOS_PT[e.pagamento]}</span>}
        {e.motivo && <span>Motivo: {e.motivo}</span>}
      </div>

      {/* Entregue sem entregador (fechada no painel antes): escolhe quem foi, para contar no resumo dele. */}
      {(e.estado === "entregue" || e.estado === "cancelada" || e.estado === "imprevisto") && entregadores.length > 0 && (
        <label className="flex w-fit items-center gap-2 text-[13px] text-secundario">
          Entregador
          <select
            value={e.entregador ?? ""}
            onChange={(ev) => void cambiar(e.id, { entregador: ev.target.value || null })}
            className={`rounded-[8px] border bg-white px-2.5 py-1.5 text-[13px] text-tinta ${e.entregador ? "border-linea" : "border-atencion"}`}
          >
            {!e.entregador && <option value="">— escolhe —</option>}
            {entregadores.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      )}
      {(aberta || e.estado === "entregue") && produtos.length > 0 && <AlterarProduto e={e} kz={kz} produtos={produtos} cambiar={cambiar} />}

      <div className="max-w-xl">
        <ConversaEntrega base={`/api/entregas/${encodeURIComponent(e.id)}`} eu="equipa" recarregar={e.actualizadoEn} destinos={destinos} />
      </div>

      {e.localPorConfirmar && aberta && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (local.trim()) void cambiar(e.id, { local: local.trim() });
          }}
        >
          <input value={local} onChange={(ev) => setLocal(ev.target.value)} placeholder="Local combinado (bairro, referência)" className="min-w-0 flex-1 rounded-[8px] border border-linea px-3 py-1.5 text-[14px]" />
          <button type="submit" className="cursor-pointer rounded-[8px] bg-tinta px-3 py-1.5 text-[14px] text-white">
            Guardar local
          </button>
        </form>
      )}

      {aberta && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {entregadores.length > 0 && (
              <select value={quem} onChange={(ev) => setQuem(ev.target.value)} aria-label="Entregador" className="rounded-[8px] border border-linea bg-white px-2.5 py-1.5 text-[13px]">
                {entregadores.map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            )}
            {e.estado === "agendada" && <Boton onClick={() => cambiar(e.id, { estado: "em_rota" })}>Saiu para entrega</Boton>}
            {(["tpa", "dinheiro", "transferencia"] as const).map((p) => (
              <Boton key={p} tono="ok" onClick={() => cambiar(e.id, comQuem({ estado: "entregue", pagamento: p }))}>
                Entregue · {PAGAMENTOS_PT[p]}
              </Boton>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input value={motivo} onChange={(ev) => setMotivo(ev.target.value)} placeholder="Motivo (para cancelada, imprevisto ou remarcada)" className="min-w-0 flex-1 rounded-[8px] border border-linea px-3 py-1.5 text-[14px]" />
            <Boton tono="mal" onClick={() => cambiar(e.id, comQuem({ estado: "cancelada", motivo: motivo || null }))}>Cancelada</Boton>
            <Boton tono="mal" onClick={() => cambiar(e.id, comQuem({ estado: "imprevisto", motivo: motivo || null }))}>Imprevisto</Boton>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input type="date" value={novoDia} onChange={(ev) => setNovoDia(ev.target.value)} className="rounded-[8px] border border-linea px-3 py-1.5 text-[14px]" aria-label="Novo dia" />
            <Boton
              onClick={async () => {
                if (!novoDia) return;
                // Remarcar: esta queda «remarcada» en su día y sale otra igual, agendada, en el nuevo.
                await cambiar(e.id, { remarcarPara: novoDia, motivo: motivo || null });
              }}
            >
              Remarcar para este dia
            </Boton>
          </div>
        </div>
      )}
        </>
      )}
    </li>
  );
}

/** Mira las conversaciones de los últimos días y apunta en Entregas lo que se acordó fuera del asistente. */
function AnalisarConversas({ depois }: { depois: () => Promise<void> }) {
  const [aAnalisar, setAAnalisar] = useState(false);
  const [texto, setTexto] = useState("");
  const analisar = async () => {
    setAAnalisar(true);
    setTexto("");
    try {
      const r = await pedir<{ analisadas: number; agendadas: number; remarcadas: number; canceladas: number }>("/api/entregas/analisar", { method: "POST", body: JSON.stringify({ dias: 7 }) });
      setTexto(
        r.agendadas + r.remarcadas + r.canceladas === 0
          ? `Vi ${r.analisadas} ${r.analisadas === 1 ? "conversa" : "conversas"}: nada de novo para as entregas.`
          : `Vi ${r.analisadas} conversas: ${r.agendadas} marcadas, ${r.remarcadas} remarcadas e ${r.canceladas} canceladas.`,
      );
      await depois();
    } catch (e) {
      setTexto(e instanceof Error ? e.message : String(e));
    } finally {
      setAAnalisar(false);
    }
  };
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={aAnalisar}
        onClick={() => void analisar()}
        title="Rever as conversas dos últimos 7 dias e apontar as entregas combinadas"
        className="flex cursor-pointer items-center gap-1.5 rounded-full border border-linea bg-white px-3 py-2 text-[13px] hover:bg-lienzo disabled:cursor-wait disabled:opacity-60"
      >
        <Sparkles className={`size-4 ${aAnalisar ? "animate-pulse" : ""}`} aria-hidden />
        {aAnalisar ? "A analisar…" : "Analisar conversas"}
      </button>
      {texto && (
        <p role="status" className="text-[12px] text-secundario">
          {texto}
        </p>
      )}
    </div>
  );
}

function Boton({ children, onClick, tono }: { children: React.ReactNode; onClick: () => unknown; tono?: "ok" | "mal" }) {
  const clase = tono === "ok" ? "border-ok/40 text-ok-texto hover:bg-ok/10" : tono === "mal" ? "border-error/30 text-error hover:bg-error/5" : "border-linea hover:bg-fondo";
  return (
    <button type="button" onClick={() => void onClick()} className={`cursor-pointer rounded-[8px] border bg-white px-3 py-1.5 text-[13px] leading-[18px] ${clase}`}>
      {children}
    </button>
  );
}

// ─── Nueva entrega a mano ───

function NovaEntrega({ dia, criada }: { dia: string; criada: (e: Entrega) => Promise<void> }) {
  const [aberta, setAberta] = useState(false);
  const [produtos, setProdutos] = useState<string[]>([]);
  const [f, setF] = useState({ nombre: "", telefono: "", producto: "", cantidad: "1", dia, hora: "", local: "" });
  const [erro, setErro] = useState("");
  const [aGuardar, setAGuardar] = useState(false);

  useEffect(() => {
    if (!aberta) return;
    setF((x) => ({ ...x, dia }));
    pedir<{ catalogo: CatalogoEntregas }>("/api/entregas/catalogo")
      .then(({ catalogo }) => {
        const nomes = catalogo.productos.map((p) => p.nombre);
        setProdutos(nomes);
        setF((x) => ({ ...x, producto: x.producto || nomes[0] || "" }));
      })
      .catch(() => {});
  }, [aberta, dia]);

  if (!aberta) {
    return (
      <div>
        <button type="button" onClick={() => setAberta(true)} className="cursor-pointer rounded-[8px] bg-tinta px-4 py-2 text-[14px] font-medium text-white">
          + Nova entrega
        </button>
      </div>
    );
  }

  const campo = "min-w-0 rounded-[8px] border border-linea px-3 py-1.5 text-[14px]";
  const mudar = (k: keyof typeof f) => (ev: { target: { value: string } }) => setF({ ...f, [k]: ev.target.value });

  return (
    <form
      className="flex flex-col gap-3 rounded-[12px] border border-linea bg-white px-4 py-4"
      onSubmit={async (ev) => {
        ev.preventDefault();
        setAGuardar(true);
        setErro("");
        try {
          const r = await pedir<{ entrega: Entrega }>("/api/entregas", { method: "POST", body: JSON.stringify({ ...f, cantidad: Number(f.cantidad) }) });
          setF({ nombre: "", telefono: "", producto: produtos[0] ?? "", cantidad: "1", dia: r.entrega.dia, hora: "", local: "" });
          setAberta(false);
          await criada(r.entrega);
        } catch (e) {
          setErro(e instanceof Error ? e.message : String(e));
        } finally {
          setAGuardar(false);
        }
      }}
    >
      <p className="text-[15px] font-medium">Nova entrega</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <input className={campo} required placeholder="Nome do cliente" value={f.nombre} onChange={mudar("nombre")} />
        <input className={campo} required inputMode="tel" placeholder="Telefone (ex.: 923 000 000)" value={f.telefono} onChange={mudar("telefono")} />
        <select className={campo} value={f.producto} onChange={mudar("producto")} aria-label="Produto">
          {produtos.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <input className={campo} inputMode="numeric" placeholder="Quantidade" value={f.cantidad} onChange={(ev) => setF({ ...f, cantidad: ev.target.value.replace(/\D/g, "") })} aria-label="Quantidade" />
        <input className={campo} type="date" required value={f.dia} onChange={mudar("dia")} aria-label="Dia" />
        <input className={campo} type="time" value={f.hora} onChange={mudar("hora")} aria-label="Hora" />
        <input className={`${campo} sm:col-span-2`} placeholder="Local (bairro e referência). Vazio = local por confirmar" value={f.local} onChange={mudar("local")} />
      </div>
      <p className="text-[12px] leading-4 text-secundario">O CRM calcula a taxa da zona e o total. Se o cliente ainda não existe, é criado sem lhe enviar mensagem.</p>
      {erro && (
        <p role="alert" className="text-[13px] text-error">
          {erro}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={aGuardar} className="cursor-pointer rounded-[8px] bg-tinta px-4 py-2 text-[14px] font-medium text-white disabled:opacity-60">
          {aGuardar ? "A guardar…" : "Marcar entrega"}
        </button>
        <button type="button" onClick={() => setAberta(false)} className="cursor-pointer rounded-[8px] px-4 py-2 text-[14px] text-secundario hover:bg-fondo">
          Cancelar
        </button>
      </div>
    </form>
  );
}

// ─── Entregadores ───

function Entregadores() {
  const [lista, setLista] = useState<{ id: string; nombre: string }[] | null>(null);
  const [nome, setNome] = useState("");
  const [codigo, setCodigo] = useState("");
  const [msg, setMsg] = useState("");
  const endereco = typeof window === "undefined" ? "/entregador" : `${window.location.origin}/entregador`;

  const carregar = useCallback(async () => {
    try {
      const r = await pedir<{ entregadores: { id: string; nombre: string }[] }>("/api/entregas/entregadores");
      setLista(r.entregadores);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const campo = "min-w-0 rounded-[8px] border border-linea px-3 py-1.5 text-[14px]";

  return (
    <details className="rounded-[12px] border border-linea bg-white">
      <summary className="cursor-pointer px-4 py-3 text-[15px] font-medium">
        Entregadores {lista && <span className="ml-2 text-[13px] font-normal text-secundario">{lista.length}</span>}
      </summary>
      <div className="flex flex-col gap-4 border-t border-linea px-4 py-4">
        <p className="text-[13px] leading-[18px] text-secundario">
          O entregador abre <span className="font-medium text-tinta">{endereco}</span> no telemóvel e entra com o código que lhe deres. Só vê as entregas do dia; não vê o resto do CRM.
        </p>
        {lista && lista.length > 0 && (
          <ul className="flex flex-col gap-2">
            {lista.map((e) => (
              <li key={e.id} className="flex items-center gap-3 text-[14px]">
                <span className="flex-1">{e.nombre}</span>
                <Boton
                  tono="mal"
                  onClick={async () => {
                    if (!window.confirm(`Tirar o acesso a ${e.nombre}?`)) return;
                    await pedir(`/api/entregas/entregadores?id=${encodeURIComponent(e.id)}`, { method: "DELETE" }).catch(() => {});
                    await carregar();
                  }}
                >
                  Tirar acesso
                </Boton>
              </li>
            ))}
          </ul>
        )}
        <form
          className="flex flex-wrap gap-2"
          onSubmit={async (ev) => {
            ev.preventDefault();
            setMsg("");
            try {
              await pedir("/api/entregas/entregadores", { method: "POST", body: JSON.stringify({ nombre: nome, codigo }) });
              setMsg(`Pronto. Dá ao ${nome} o código ${codigo.toUpperCase()} e o endereço acima.`);
              setNome("");
              setCodigo("");
              await carregar();
            } catch (e) {
              setMsg(e instanceof Error ? e.message : String(e));
            }
          }}
        >
          <input className={`${campo} flex-1`} required placeholder="Nome do entregador" value={nome} onChange={(ev) => setNome(ev.target.value)} />
          <input className={`${campo} flex-1 uppercase`} required placeholder="Código (6 a 32 letras ou números)" value={codigo} onChange={(ev) => setCodigo(ev.target.value)} />
          <button type="submit" className="cursor-pointer rounded-[8px] bg-tinta px-4 py-1.5 text-[14px] font-medium text-white">
            Dar acesso
          </button>
        </form>
        {msg && <p className="text-[13px] text-secundario">{msg}</p>}
      </div>
    </details>
  );
}

// ─── Productos y zonas ───

type FilaProducto = { nombre: string; precio: string; alias: string; descricao: string; beneficios: string; modoUso: string };
type FilaZona = { nombre: string; taxa: string; sinEntrega: boolean; alias: string };

function EditorCatalogo() {
  const { moneda } = useNegocio();
  const [activo, setActivo] = useState<boolean | null>(null);
  const [productos, setProductos] = useState<FilaProducto[]>([]);
  const [zonas, setZonas] = useState<FilaZona[]>([]);
  const [mensaje, setMensaje] = useState("");
  const [abierto, setAbierto] = useState(false);
  const [fotos, setFotos] = useState<Record<string, number>>({});
  const lerFotos = () =>
    pedir<{ fotos?: Record<string, number> }>("/api/entregas/catalogo")
      .then((r) => setFotos(r.fotos ?? {}))
      .catch(() => {});

  useEffect(() => {
    pedir<{ catalogo: CatalogoEntregas; activo: boolean; fotos?: Record<string, number> }>("/api/entregas/catalogo")
      .then(({ catalogo, activo: a, fotos: f }) => {
        setActivo(a);
        setAbierto(!a);
        setFotos(f ?? {});
        setProductos(
          catalogo.productos.map((p) => ({
            nombre: p.nombre,
            precio: String(p.precio),
            alias: p.alias.join(", "),
            descricao: p.descricao ?? "",
            beneficios: p.beneficios ?? "",
            modoUso: p.modoUso ?? "",
          })),
        );
        setZonas(catalogo.zonas.map((z) => ({ nombre: z.nombre, taxa: z.taxa === null ? "" : String(z.taxa), sinEntrega: z.taxa === null, alias: z.alias.join(", ") })));
      })
      .catch((e) => setMensaje(e instanceof Error ? e.message : String(e)));
  }, []);

  const lista = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

  const guardar = async () => {
    const catalogo: CatalogoEntregas = {
      productos: productos
        .filter((p) => p.nombre.trim())
        .map((p) => ({
          nombre: p.nombre.trim(),
          precio: Number(p.precio),
          alias: lista(p.alias),
          ...(p.descricao.trim() ? { descricao: p.descricao.trim() } : {}),
          ...(p.beneficios.trim() ? { beneficios: p.beneficios.trim() } : {}),
          ...(p.modoUso.trim() ? { modoUso: p.modoUso.trim() } : {}),
        })),
      zonas: zonas.filter((z) => z.nombre.trim()).map((z) => ({ nombre: z.nombre.trim(), taxa: z.sinEntrega ? null : Number(z.taxa || 0), alias: lista(z.alias) })),
      zonaGratisPorDefecto: null,
    };
    try {
      await pedir("/api/entregas/catalogo", { method: "PUT", body: JSON.stringify({ catalogo }) });
      setActivo(true);
      setMensaje("Guardado. O assistente já marca entregas com estes preços e taxas.");
    } catch (e) {
      setMensaje(e instanceof Error ? e.message : String(e));
    }
  };

  const campo = "min-w-0 rounded-[8px] border border-linea px-2.5 py-1.5 text-[14px]";

  return (
    <details open={abierto} onToggle={(ev) => setAbierto((ev.target as HTMLDetailsElement).open)} className="rounded-[12px] border border-linea bg-white">
      <summary className="cursor-pointer px-4 py-3 text-[15px] font-medium">
        Catálogo: produtos e zonas de entrega{" "}
        {activo !== null && (
          <span className={`ml-2 rounded-full px-2 py-0.5 text-[12px] ${activo ? "bg-ok/12 text-ok-texto" : "bg-atencion/15 text-atencion-texto"}`}>
            {activo ? "Ativo" : "Ainda não ativo"}
          </span>
        )}
      </summary>
      <div className="flex flex-col gap-5 border-t border-linea px-4 py-4">
        {!activo && (
          <p className="text-[13px] leading-[18px] text-secundario">
            Revê os produtos e as taxas e carrega em «Guardar e ativar». A partir daí o assistente marca entregas (dia, hora e local escolhidos pelo cliente) em vez de propor horários da agenda.
          </p>
        )}

        <div className="flex flex-col gap-2">
          <p className="text-[13px] font-medium">Produtos (preço em {moneda === "AOA" ? "Kz" : moneda})</p>
          {productos.map((p, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-[14px] border border-linea p-3 sm:flex-row">
              <FotoProduto nome={p.nombre.trim()} versao={fotos[normalizarTexto(p.nombre)]} mudou={lerFotos} />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap gap-2">
                  <input className={`${campo} flex-1`} value={p.nombre} placeholder="Nome" onChange={(ev) => setProductos(productos.map((x, j) => (j === i ? { ...x, nombre: ev.target.value } : x)))} />
                  <input className={`${campo} w-28`} inputMode="numeric" value={p.precio} placeholder="Preço" onChange={(ev) => setProductos(productos.map((x, j) => (j === i ? { ...x, precio: ev.target.value.replace(/\D/g, "") } : x)))} />
                  <Boton tono="mal" onClick={() => setProductos(productos.filter((_, j) => j !== i))}>Tirar</Boton>
                </div>
                <textarea
                  className={`${campo} min-h-16 resize-y`}
                  maxLength={600}
                  value={p.descricao}
                  placeholder="Descrição: o que é, para que serve, tamanho…"
                  onChange={(ev) => setProductos(productos.map((x, j) => (j === i ? { ...x, descricao: ev.target.value } : x)))}
                />
                <textarea
                  className={`${campo} min-h-16 resize-y`}
                  maxLength={600}
                  value={p.beneficios}
                  placeholder="Benefícios: o que o cliente ganha com este produto… (o entregador vê na aba Produtos)"
                  onChange={(ev) => setProductos(productos.map((x, j) => (j === i ? { ...x, beneficios: ev.target.value } : x)))}
                />
                <textarea
                  className={`${campo} min-h-16 resize-y`}
                  maxLength={600}
                  value={p.modoUso}
                  placeholder="Modo de uso: como se usa, quantas vezes… (o entregador vê na aba Produtos)"
                  onChange={(ev) => setProductos(productos.map((x, j) => (j === i ? { ...x, modoUso: ev.target.value } : x)))}
                />
                <input className={campo} value={p.alias} placeholder="Outros nomes, separados por vírgula" onChange={(ev) => setProductos(productos.map((x, j) => (j === i ? { ...x, alias: ev.target.value } : x)))} />
              </div>
            </div>
          ))}
          <div>
            <Boton onClick={() => setProductos([...productos, { nombre: "", precio: "", alias: "", descricao: "", beneficios: "", modoUso: "" }])}>+ Produto</Boton>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-[13px] font-medium">Zonas e taxa de entrega (0 = grátis)</p>
          {zonas.map((z, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <input className={`${campo} flex-1`} value={z.nombre} placeholder="Zona" onChange={(ev) => setZonas(zonas.map((x, j) => (j === i ? { ...x, nombre: ev.target.value } : x)))} />
              <input
                className={`${campo} w-28`}
                inputMode="numeric"
                disabled={z.sinEntrega}
                value={z.sinEntrega ? "" : z.taxa}
                placeholder="Taxa"
                onChange={(ev) => setZonas(zonas.map((x, j) => (j === i ? { ...x, taxa: ev.target.value.replace(/\D/g, "") } : x)))}
              />
              <label className="flex items-center gap-1.5 text-[13px]">
                <input type="checkbox" checked={z.sinEntrega} onChange={(ev) => setZonas(zonas.map((x, j) => (j === i ? { ...x, sinEntrega: ev.target.checked } : x)))} />
                Não entregamos
              </label>
              <input className={`${campo} flex-1`} value={z.alias} placeholder="Outros nomes" onChange={(ev) => setZonas(zonas.map((x, j) => (j === i ? { ...x, alias: ev.target.value } : x)))} />
              <Boton tono="mal" onClick={() => setZonas(zonas.filter((_, j) => j !== i))}>Tirar</Boton>
            </div>
          ))}
          <div>
            <Boton onClick={() => setZonas([...zonas, { nombre: "", taxa: "0", sinEntrega: false, alias: "" }])}>+ Zona</Boton>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => void guardar()} className="cursor-pointer rounded-[8px] bg-tinta px-4 py-2 text-[14px] font-medium text-white">
            {activo ? "Guardar" : "Guardar e ativar"}
          </button>
          {mensaje && <p className="text-[13px] text-secundario">{mensaje}</p>}
        </div>
      </div>
    </details>
  );
}

/** A foto de um produto: tocar para pôr ou trocar; o × tira-a. Fica guardada logo. */
function FotoProduto({ nome, versao, mudou }: { nome: string; versao?: number; mudou: () => Promise<void> }) {
  const entrada = useRef<HTMLInputElement>(null);
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState("");
  const escolher = async (f: File | undefined) => {
    if (!f || !nome) return;
    setErro("");
    if (!/^image\/(jpeg|png)$/.test(f.type)) return setErro("JPG ou PNG");
    if (f.size > 5 * 1024 * 1024) return setErro("Até 5 MB");
    setAGuardar(true);
    try {
      const datos = await new Promise<string>((ok, falha) => {
        const leitor = new FileReader();
        leitor.onload = () => ok(String(leitor.result).split(",")[1] ?? "");
        leitor.onerror = () => falha(leitor.error);
        leitor.readAsDataURL(f);
      });
      await pedir("/api/entregas/catalogo/foto", { method: "POST", body: JSON.stringify({ produto: nome, mime: f.type, datos }) });
      await mudou();
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setAGuardar(false);
    }
  };
  return (
    <div className="flex shrink-0 flex-col items-center gap-1">
      <input ref={entrada} type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => void escolher(e.target.files?.[0]).then(() => (e.target.value = ""))} />
      <div className="relative">
        <button
          type="button"
          disabled={!nome || aGuardar}
          onClick={() => entrada.current?.click()}
          title={nome ? "Pôr ou trocar a foto" : "Escreve primeiro o nome"}
          className="flex size-24 cursor-pointer items-center justify-center overflow-hidden rounded-[12px] border border-dashed border-linea bg-lienzo text-[12px] text-secundario hover:border-tinta/40 disabled:cursor-default disabled:opacity-60"
        >
          {versao ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/entregas/catalogo/foto?produto=${encodeURIComponent(nome)}&v=${versao}`} alt={`Foto de ${nome}`} className="size-full object-cover" />
          ) : aGuardar ? (
            "A guardar…"
          ) : (
            <span className="flex flex-col items-center gap-1">
              <ImagePlus className="size-5" aria-hidden />
              Foto
            </span>
          )}
        </button>
        {versao && (
          <button
            type="button"
            aria-label="Tirar a foto"
            onClick={async () => {
              await pedir(`/api/entregas/catalogo/foto?produto=${encodeURIComponent(nome)}`, { method: "DELETE" }).catch(() => {});
              await mudou();
            }}
            className="absolute -top-2 -right-2 flex size-6 cursor-pointer items-center justify-center rounded-full border border-linea bg-white text-[13px] shadow-sm"
          >
            ×
          </button>
        )}
      </div>
      {erro && <p className="text-[11px] text-error-texto">{erro}</p>}
    </div>
  );
}
