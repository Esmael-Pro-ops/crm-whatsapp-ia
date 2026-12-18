"use client";

import { ConversaEntrega } from "./conversa-entrega";
import { EditarLocal, type ZonaOpcao } from "./editar-local";
import { Award, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, Clock, Coins, LogOut, MapPin, MessageCircle, Moon, Package, Phone, Plus, Sun, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { Contador, GRADIENTE, GRADIENTE_H, GRADIENTE_V } from "./pecas-dashboard";
import { useCallback, useEffect, useState } from "react";
import type { Entrega, Pagamento } from "@/lib/entregas";
import { formatoImporte, type Moneda } from "@/lib/regional";
import { CartaoAvisosEntregador } from "./avisos-movil";
import { CartaoInstalarEntregador } from "./instalar-app";

// La app del entregador, en el móvil: su código, las entregas del día y el desenlace de cada una,
// con un audio si hace falta. Botones grandes, el total a cobrar bien visible.

const PAGAMENTOS: { id: Pagamento; texto: string }[] = [
  { id: "tpa", texto: "TPA" },
  { id: "dinheiro", texto: "Dinheiro" },
  { id: "transferencia", texto: "Transferência" },
];

const ESTADO_TEXTO: Record<Entrega["estado"], string> = {
  agendada: "Por entregar",
  em_rota: "A caminho",
  entregue: "Entregue",
  remarcada: "Remarcada",
  cancelada: "Cancelada",
  imprevisto: "Imprevisto",
};

const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function sumarDias(dia: string, n: number): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function textoDia(dia: string): string {
  const d = new Date(`${dia}T12:00:00Z`);
  return `${DIAS[d.getUTCDay()]}, ${d.getUTCDate()} ${MESES[d.getUTCMonth()]}`;
}

async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "content-type": "application/json", ...init?.headers }, cache: "no-store" });
  const cuerpo = (await r.json().catch(() => null)) as (T & { ok?: boolean; error?: string; codigo?: string }) | null;
  if (r.status === 401 && cuerpo?.codigo === "entregador") throw new SemSessao();
  if (!r.ok || !cuerpo || cuerpo.ok === false) throw new Error(cuerpo?.error ?? `Erro ${r.status}`);
  return cuerpo;
}

class SemSessao extends Error {}

interface ProdutoEntregador {
  nome: string;
  preco: number;
  descricao?: string;
  beneficios?: string;
  modoUso?: string;
}

interface Dados {
  dia: string;
  hoy: string;
  entregador: string;
  moneda: Moneda;
  entregas: Entrega[];
  produtos?: ProdutoEntregador[];
  zonas?: ZonaOpcao[];
}

export function AppEntregador({ negocio, logoUrl }: { negocio: string; logoUrl: string | null }) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [semSessao, setSemSessao] = useState(false);
  const [dia, setDia] = useState<string | null>(null);
  const [erro, setErro] = useState("");
  const [aba, setAba] = useState<"entregas" | "resumo" | "produtos">("entregas");

  const carregar = useCallback(async () => {
    try {
      const d = await pedir<Dados>(`/api/entregador/entregas${dia ? `?dia=${dia}` : ""}`);
      setDados(d);
      setSemSessao(false);
      setErro("");
    } catch (e) {
      if (e instanceof SemSessao) setSemSessao(true);
      else setErro(e instanceof Error ? e.message : String(e));
    }
  }, [dia]);

  useEffect(() => {
    void carregar();
    const t = setInterval(() => void carregar(), 30_000);
    return () => clearInterval(t);
  }, [carregar]);

  const cabecalho = (
    <header className="flex items-center gap-3 border-b border-linea bg-white px-4 py-3">
      {logoUrl && <img src={logoUrl} alt="" className="size-9 rounded-[8px] object-cover" />}
      <div className="min-w-0 flex-1">
        <p className="truncate text-[16px] font-medium">{negocio}</p>
        <p className="text-[13px] text-secundario">{dados && !semSessao ? `Entregas · ${dados.entregador}` : "Entregas"}</p>
      </div>
      <BotaoTemaEntregador />
      {dados && !semSessao && (
        <button
          type="button"
          aria-label="Sair"
          onClick={async () => {
            await fetch("/api/entregador/sesion", { method: "DELETE", headers: { "content-type": "application/json" } });
            setDados(null);
            setSemSessao(true);
          }}
          className="cursor-pointer rounded-[8px] p-2 text-secundario hover:bg-fondo"
        >
          <LogOut className="size-5" aria-hidden />
        </button>
      )}
    </header>
  );

  if (semSessao) {
    return (
      <main className="min-h-dvh bg-fondo">
        {cabecalho}
        <CartaoInstalarEntregador />
        <Entrar entrou={() => void carregar()} />
      </main>
    );
  }

  if (!dados) {
    return (
      <main className="min-h-dvh bg-fondo">
        {cabecalho}
        <p className="p-6 text-[15px] text-secundario">{erro || "A carregar…"}</p>
      </main>
    );
  }

  const kz = (n: number) => formatoImporte(n, dados.moneda);
  const porFazer = dados.entregas.filter((e) => e.estado === "agendada" || e.estado === "em_rota");
  // Canceladas e remarcadas não aparecem ao entregador: ficam só no painel da equipa.
  const feitas = dados.entregas.filter((e) => e.estado === "entregue" || e.estado === "imprevisto");
  const cobrado = dados.entregas.filter((e) => e.estado === "entregue").reduce((s, e) => s + e.total, 0);
  // Canceladas/remarcadas saem da lista, mas o Desfazer fica alcançável aqui (também após refresh).
  const porDesfazer = dados.entregas.filter((e) => e.desfazer && (e.estado === "cancelada" || e.estado === "remarcada"));
  const desfazer = async (id: string) => {
    try {
      await pedir(`/api/entregador/entregas/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ desfazer: true }) });
      await carregar();
    } catch (x) {
      setErro(x instanceof Error ? x.message : String(x));
    }
  };

  return (
    <main className="min-h-dvh bg-fondo pb-10">
      {cabecalho}
      <CartaoInstalarEntregador />
      <CartaoAvisosEntregador />
      <div className="mx-4 mt-4 grid grid-cols-3 gap-1 rounded-[12px] border border-linea bg-white p-1" role="tablist" aria-label="Secções">
        {(
          [
            ["entregas", "Entregas"],
            ["resumo", "Resumo"],
            ["produtos", "Produtos"],
          ] as const
        ).map(([a, texto]) => (
          <button
            key={a}
            type="button"
            role="tab"
            aria-selected={aba === a}
            onClick={() => setAba(a)}
            className={`cursor-pointer rounded-[9px] py-2.5 text-[15px] font-medium ${aba === a ? "bg-tinta text-white" : "text-secundario"}`}
          >
            {texto}
          </button>
        ))}
      </div>
      {aba === "resumo" ? (
        <Resumo kz={kz} erro={setErro} />
      ) : aba === "produtos" ? (
        <Produtos produtos={dados.produtos ?? []} kz={kz} />
      ) : (
        <>
      <div className="flex items-center gap-2 px-4 pt-4">
        <button type="button" aria-label="Dia anterior" onClick={() => setDia(sumarDias(dados.dia, -1))} className="cursor-pointer rounded-[10px] border border-linea bg-white p-3">
          <ChevronLeft className="size-5" aria-hidden />
        </button>
        <p className="flex-1 text-center text-[17px] font-medium">
          {dados.dia === dados.hoy ? "Hoje · " : dados.dia === sumarDias(dados.hoy, 1) ? "Amanhã · " : ""}
          {textoDia(dados.dia)}
        </p>
        <button type="button" aria-label="Dia seguinte" onClick={() => setDia(sumarDias(dados.dia, 1))} className="cursor-pointer rounded-[10px] border border-linea bg-white p-3">
          <ChevronRight className="size-5" aria-hidden />
        </button>
      </div>
      <p className="px-4 pt-2 text-center text-[14px] text-secundario">
        {porFazer.length} por entregar · {kz(cobrado)} cobrado
      </p>
      <NovaEntregaEntregador
        dia={dados.dia}
        produtos={dados.produtos ?? []}
        kz={kz}
        criada={async (e) => {
          if (e.dia !== dados.dia) setDia(e.dia);
          else await carregar();
        }}
      />
      {erro && <p className="mx-4 mt-3 rounded-[10px] bg-error/10 px-3 py-2 text-[14px] text-error">{erro}</p>}
      {porDesfazer.map((e) => (
        <div key={e.id} className="mx-4 mt-3 flex items-center gap-3 rounded-[10px] border border-atencion bg-atencion/10 px-3 py-2.5">
          <p className="min-w-0 flex-1 text-[14px]">
            {e.nombre} ficou <strong>{ESTADO_TEXTO[e.estado].toLowerCase()}</strong>. Foi por engano?
          </p>
          <button type="button" onClick={() => void desfazer(e.id)} className="shrink-0 cursor-pointer rounded-[8px] bg-tinta px-3 py-2 text-[14px] font-medium text-white">
            Desfazer
          </button>
        </div>
      ))}

      <ul className="flex flex-col gap-3 px-4 pt-4">
        {porFazer.length + feitas.length === 0 && <li className="rounded-[12px] bg-white px-4 py-8 text-center text-[15px] text-secundario">Sem entregas neste dia.</li>}
        {[...porFazer, ...feitas].map((e) => (
          <Cartao
            key={e.id}
            e={e}
            kz={kz}
            hoy={dados.hoy}
            mudou={carregar}
            erro={setErro}
            produtos={dados.produtos ?? []}
            zonas={dados.zonas ?? []}
            destinos={dados.entregas.filter((x) => x.id !== e.id).map((x) => ({ id: x.id, nome: `${x.nombre} · ${x.producto}` }))}
          />
        ))}
      </ul>
        </>
      )}
    </main>
  );
}

/** «+ Nova entrega» na app do entregador: marca como no painel e fica atribuída a ele. */
function NovaEntregaEntregador({
  dia,
  produtos,
  kz,
  criada,
}: {
  dia: string;
  produtos: ProdutoEntregador[];
  kz: (n: number) => string;
  criada: (e: Entrega) => Promise<void>;
}) {
  const [aberta, setAberta] = useState(false);
  const [f, setF] = useState({ nombre: "", telefono: "", producto: "", cantidad: "1", dia, hora: "", local: "" });
  const [erro, setErro] = useState("");
  const [aGuardar, setAGuardar] = useState(false);

  useEffect(() => {
    if (!aberta) return;
    setF((x) => ({ ...x, dia, producto: x.producto || produtos[0]?.nome || "" }));
  }, [aberta, dia, produtos]);

  if (!aberta) {
    return (
      <div className="px-4 pt-3">
        <button
          type="button"
          onClick={() => setAberta(true)}
          className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-[12px] bg-tinta px-4 py-3 text-[16px] font-medium text-white"
        >
          <Plus className="size-5" aria-hidden /> Nova entrega
        </button>
      </div>
    );
  }

  const campo = "w-full min-w-0 rounded-[10px] border border-linea bg-white px-3 py-2.5 text-[16px]";
  const mudar = (k: keyof typeof f) => (ev: { target: { value: string } }) => setF({ ...f, [k]: ev.target.value });
  const produto = produtos.find((p) => p.nome === f.producto);
  const quantidade = Number(f.cantidad) || 0;

  return (
    <form
      className="mx-4 mt-3 flex flex-col gap-3 rounded-[16px] border border-linea bg-white px-4 py-4"
      onSubmit={async (ev) => {
        ev.preventDefault();
        setAGuardar(true);
        setErro("");
        try {
          const r = await pedir<{ entrega: Entrega }>("/api/entregador/entregas", {
            method: "POST",
            body: JSON.stringify({ ...f, cantidad: Number(f.cantidad) }),
          });
          setF({ nombre: "", telefono: "", producto: produtos[0]?.nome ?? "", cantidad: "1", dia: r.entrega.dia, hora: "", local: "" });
          setAberta(false);
          await criada(r.entrega);
        } catch (e) {
          if (e instanceof SemSessao) setErro("A sessão terminou: entra outra vez com o teu código.");
          else setErro(e instanceof Error ? e.message : String(e));
        } finally {
          setAGuardar(false);
        }
      }}
    >
      <p className="text-[16px] font-semibold">Nova entrega</p>
      <input className={campo} required placeholder="Nome do cliente" value={f.nombre} onChange={mudar("nombre")} />
      <input className={campo} required inputMode="tel" placeholder="Telefone (ex.: 923 000 000)" value={f.telefono} onChange={mudar("telefono")} />
      <div className="grid grid-cols-[1fr_96px] gap-2">
        <select className={campo} value={f.producto} onChange={mudar("producto")} aria-label="Produto">
          {produtos.map((p) => (
            <option key={p.nome} value={p.nome}>
              {p.nome} · {kz(p.preco)}
            </option>
          ))}
        </select>
        <input
          className={campo}
          inputMode="numeric"
          placeholder="Qtd."
          value={f.cantidad}
          onChange={(ev) => setF({ ...f, cantidad: ev.target.value.replace(/\D/g, "") })}
          aria-label="Quantidade"
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <input className={campo} type="date" required value={f.dia} onChange={mudar("dia")} aria-label="Dia" />
        <input className={campo} type="time" value={f.hora} onChange={mudar("hora")} aria-label="Hora" />
      </div>
      <input className={campo} placeholder="Local (bairro e referência)" value={f.local} onChange={mudar("local")} />
      <p className="text-[13px] leading-5 text-secundario">
        {produto && quantidade > 0 ? `${quantidade}× ${produto.nome} = ${kz(produto.preco * quantidade)}` : "Escolhe o produto e a quantidade"}
        {" · "}a taxa da zona e o total são calculados ao guardar. A entrega fica atribuída a ti e aparece no painel da equipa.
      </p>
      {erro && (
        <p role="alert" className="text-[14px] text-error">
          {erro}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={aGuardar || produtos.length === 0}
          className="flex-1 cursor-pointer rounded-[10px] bg-tinta px-4 py-3 text-[16px] font-medium text-white disabled:opacity-60"
        >
          {aGuardar ? "A guardar…" : "Marcar entrega"}
        </button>
        <button type="button" onClick={() => setAberta(false)} className="cursor-pointer rounded-[10px] px-4 py-3 text-[16px] text-secundario hover:bg-fondo">
          Cancelar
        </button>
      </div>
    </form>
  );
}

/** Os produtos da loja, só para ler: cada cartão minimiza e maximiza como as entregas. */
function Produtos({ produtos, kz }: { produtos: ProdutoEntregador[]; kz: (n: number) => string }) {
  if (produtos.length === 0) {
    return <p className="mx-4 mt-4 rounded-[12px] bg-white px-4 py-8 text-center text-[15px] text-secundario">Ainda não há produtos no catálogo.</p>;
  }
  return (
    <ul className="flex flex-col gap-3 px-4 pt-4">
      {produtos.map((produto) => (
        <ProdutoCartao key={produto.nome} produto={produto} kz={kz} />
      ))}
    </ul>
  );
}

function ProdutoCartao({ produto: p, kz }: { produto: ProdutoEntregador; kz: (n: number) => string }) {
  const [expandido, setExpandido] = useState(false);
  const seccao = (titulo: string, texto?: string) =>
    texto?.trim() ? (
      <div>
        <p className="text-[13px] font-semibold tracking-wide text-secundario uppercase">{titulo}</p>
        <p className="mt-0.5 text-[15px] leading-6 whitespace-pre-wrap">{texto.trim()}</p>
      </div>
    ) : null;
  return (
    <li className="dash-entra rounded-[16px] border border-linea bg-white px-4 py-4">
      <button type="button" aria-expanded={expandido} onClick={() => setExpandido(!expandido)} className="flex w-full cursor-pointer items-center gap-3 text-left">
        <span className="flex min-w-0 flex-1 items-center gap-2 text-[17px] font-semibold">
          <Package className="size-5 shrink-0 text-secundario" aria-hidden />
          <span className="truncate">{p.nome}</span>
        </span>
        <span className="shrink-0 text-[17px] font-semibold tabular-nums">{kz(p.preco)}</span>
        <ChevronDown aria-hidden className={`size-5 shrink-0 text-secundario transition-transform ${expandido ? "rotate-180" : ""}`} />
      </button>
      {expandido && (
        <div className="mt-3 flex flex-col gap-3">
          {seccao("Descrição", p.descricao)}
          {seccao("Benefícios", p.beneficios)}
          {seccao("Modo de uso", p.modoUso)}
        </div>
      )}
    </li>
  );
}

interface DadosResumo {
  periodo: "dia" | "semana" | "mes";
  desde: string;
  hasta: string;
  resumo: { entregues: number; cobrado: number; taxas: number; dinheiro: number; falhadas: number; remarcadas: number };
  emMao: number;
  ultimoAcerto: { valor: number; ts: number } | null;
  ganho: number;
  aReceber: number;
  ultimoPagamento: { valor: number; ts: number } | null;
  ultimos7?: { dia: string; entregas: number; ganho: number }[];
  recorde?: { dia: string; entregas: number };
  hojeEntregas?: number;
  estaSemana?: number;
  semanaPassada?: number;
  taxaSucesso?: number | null;
}

const PERIODOS_RESUMO = [
  { id: "dia", texto: "Hoje" },
  { id: "semana", texto: "Semana" },
  { id: "mes", texto: "Mês" },
] as const;

const DIAS_CURTOS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** O resumo do entregador: o que vai receber, o dinheiro em mão, os números e o que o motiva. */
function Resumo({ kz, erro }: { kz: (n: number) => string; erro: (s: string) => void }) {
  const [periodo, setPeriodo] = useState<DadosResumo["periodo"]>("dia");
  const [d, setD] = useState<DadosResumo | null>(null);

  useEffect(() => {
    let vivo = true;
    const ler = () =>
      pedir<DadosResumo>(`/api/entregador/resumo?periodo=${periodo}`)
        .then((x) => vivo && setD(x))
        .catch((e) => vivo && erro(e instanceof Error ? e.message : String(e)));
    void ler();
    const t = setInterval(() => void ler(), 30_000);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, [periodo, erro]);

  const dias = d?.ultimos7 ?? [];
  const maximo = Math.max(1, ...dias.map((x) => x.entregas));
  const variacao = d && d.semanaPassada ? Math.round((((d.estaSemana ?? 0) - d.semanaPassada) / d.semanaPassada) * 100) : null;
  const recorde = d?.recorde?.entregas ?? 0;
  const hoje = d?.hojeEntregas ?? 0;

  return (
    <div className="flex flex-col gap-3 px-4 pt-4">
      <div className="dash-entra relative overflow-hidden rounded-[18px] px-5 py-5 text-[#ffffff] shadow-[0_10px_28px_rgba(59,130,246,0.25)]" style={{ background: GRADIENTE }}>
        <div aria-hidden className="absolute -top-12 -right-10 size-36 rounded-full bg-[#ffffff]/15 blur-2xl" />
        <p className="flex items-center gap-2 text-[14px] opacity-90">
          <Coins className="size-4" aria-hidden /> Vais receber no domingo
        </p>
        <p className="mt-1 text-[34px] leading-10 font-semibold tabular-nums">{d ? <Contador valor={d.aReceber} formato={kz} /> : "…"}</p>
        {variacao !== null && (
          <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-[#ffffff]/20 px-2.5 py-1 text-[13px] font-medium">
            {variacao >= 0 ? <TrendingUp className="size-4" aria-hidden /> : <TrendingDown className="size-4" aria-hidden />}
            {variacao >= 0 ? "+" : ""}
            {variacao}% que a semana passada
          </p>
        )}
      </div>

      <div className="dash-entra flex items-center gap-3 rounded-[16px] border border-linea bg-white px-4 py-3.5" style={{ animationDelay: "60ms" }}>
        <span className="flex size-10 items-center justify-center rounded-[12px] bg-[#8b6fd6]/15 text-[#8b6fd6]">
          <Wallet className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] text-secundario">Dinheiro em mão</p>
          <p className="text-[22px] leading-7 font-semibold tabular-nums">{d ? <Contador valor={d.emMao} formato={kz} /> : "…"}</p>
        </div>
      </div>

      {dias.length > 0 && (
        <div className="dash-entra flex flex-col gap-3 rounded-[16px] border border-linea bg-white px-4 py-4" style={{ animationDelay: "120ms" }}>
          <p className="text-[15px] font-semibold">Últimos 7 dias</p>
          <div className="flex h-32 items-end gap-2">
            {dias.map((x, i) => (
              <div key={x.dia} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                <span className="text-[12px] font-semibold tabular-nums">{x.entregas || ""}</span>
                <span
                  className="dash-barra block w-full rounded-t-[6px]"
                  style={{ height: `${x.entregas ? Math.max(6, (x.entregas / maximo) * 100) : 3}%`, background: x.entregas ? GRADIENTE_V : "var(--color-linea)", animationDelay: `${i * 50}ms` }}
                />
                <span className={`text-[11px] ${i === dias.length - 1 ? "font-semibold" : "text-secundario"}`}>{i === dias.length - 1 ? "hoje" : DIAS_CURTOS[new Date(`${x.dia}T12:00:00Z`).getUTCDay()]}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {recorde > 0 && (
        <div className="dash-entra flex flex-col gap-2 rounded-[16px] border border-linea bg-white px-4 py-4" style={{ animationDelay: "180ms" }}>
          <p className="flex items-center gap-2 text-[15px] font-semibold">
            <Award className="size-5 text-[#d9932f]" aria-hidden /> O teu recorde: {recorde} {recorde === 1 ? "entrega" : "entregas"} num dia
          </p>
          <div className="h-3 overflow-hidden rounded-full bg-lienzo">
            <div className="dash-barra-h h-full rounded-full" style={{ width: `${Math.min(100, (hoje / recorde) * 100)}%`, background: GRADIENTE_H }} />
          </div>
          <p className="text-[13px] text-secundario">
            {hoje >= recorde ? "Hoje bateste o teu recorde! 🎉" : `Hoje: ${hoje}. Faltam ${recorde - hoje + 1} para bateres o recorde 💪`}
          </p>
        </div>
      )}

      <div className="flex rounded-full border border-linea bg-white p-1" role="group" aria-label="Período">
        {PERIODOS_RESUMO.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={periodo === p.id}
            onClick={() => setPeriodo(p.id)}
            className={`flex-1 cursor-pointer rounded-full py-2 text-[15px] transition ${periodo === p.id ? "bg-tinta font-medium text-white" : ""}`}
          >
            {p.texto}
          </button>
        ))}
      </div>
      {d && (
        <div className="grid grid-cols-2 gap-2">
          <Numero icone={Package} cor="#3b82f6" titulo="Entregas" valor={<Contador valor={d.resumo.entregues} />} />
          <Numero icone={Coins} cor="#2f9e6e" titulo="Ganhaste" valor={<Contador valor={d.ganho} formato={kz} />} />
          <Numero icone={CircleCheck} cor="#2f9e6e" titulo="Sucesso" valor={d.taxaSucesso == null ? "—" : `${d.taxaSucesso}%`} />
          <Numero icone={Wallet} cor="#8b6fd6" titulo="Em dinheiro" valor={<Contador valor={d.resumo.dinheiro} formato={kz} />} />
        </div>
      )}
    </div>
  );
}

function Numero({ titulo, valor, icone: Icone, cor }: { titulo: string; valor: React.ReactNode; icone: typeof Package; cor: string }) {
  return (
    <div className="dash-entra rounded-[16px] border border-linea bg-white px-3.5 py-3">
      <p className="flex items-center gap-2 text-[13px] text-secundario">
        <span className="flex size-7 items-center justify-center rounded-[9px]" style={{ background: `color-mix(in oklab, ${cor} 15%, transparent)`, color: cor }}>
          <Icone className="size-4" aria-hidden />
        </span>
        {titulo}
      </p>
      <p className="mt-1.5 text-[20px] leading-7 font-semibold tabular-nums">{valor}</p>
    </div>
  );
}

function Entrar({ entrou }: { entrou: () => void }) {
  const [codigo, setCodigo] = useState("");
  const [erro, setErro] = useState("");
  return (
    <form
      className="mx-auto flex max-w-sm flex-col gap-3 px-4 pt-10"
      onSubmit={async (ev) => {
        ev.preventDefault();
        setErro("");
        try {
          await pedir("/api/entregador/sesion", { method: "POST", body: JSON.stringify({ codigo }) });
          entrou();
        } catch (e) {
          setErro(e instanceof Error ? e.message : String(e));
        }
      }}
    >
      <p className="text-[20px] font-medium">Entrar</p>
      <label className="flex flex-col gap-1 text-[14px]">
        O teu código de entregador
        <input
          value={codigo}
          onChange={(ev) => setCodigo(ev.target.value)}
          autoCapitalize="characters"
          autoComplete="off"
          className="rounded-[10px] border border-linea bg-white px-3 py-3 text-[18px] tracking-widest uppercase"
        />
      </label>
      {erro && <p className="text-[14px] text-error">{erro}</p>}
      <button type="submit" className="cursor-pointer rounded-[10px] bg-tinta px-4 py-3 text-[16px] font-medium text-white">
        Entrar
      </button>
    </form>
  );
}

function Cartao({
  e,
  kz,
  hoy,
  mudou,
  erro,
  produtos,
  zonas,
  destinos,
}: {
  e: Entrega;
  kz: (n: number) => string;
  hoy: string;
  mudou: () => Promise<void>;
  erro: (s: string) => void;
  produtos: { nome: string; preco: number }[];
  zonas: ZonaOpcao[];
  destinos: { id: string; nome: string }[];
}) {
  const [painel, setPainel] = useState<null | "entregue" | "remarcar" | "falhou" | "corrigir">(null);
  const [expandida, setExpandida] = useState(e.estado === "em_rota");
  const [motivo, setMotivo] = useState("");
  const [novoDia, setNovoDia] = useState(sumarDias(hoy, 1));
  // Hora nova da remarcação: pré-preenchida com a atual, editável.
  const [novaHora, setNovaHora] = useState(e.hora);
  const aberta = e.estado === "agendada" || e.estado === "em_rota";

  const enviar = async (corpo: Record<string, unknown>) => {
    try {
      await pedir(`/api/entregador/entregas/${encodeURIComponent(e.id)}`, { method: "PATCH", body: JSON.stringify(corpo) });
      setPainel(null);
      setMotivo("");
      await mudou();
    } catch (x) {
      erro(x instanceof Error ? x.message : String(x));
    }
  };

  const botao = "cursor-pointer rounded-[10px] px-3 py-3 text-[15px] font-medium";

  return (
    <li className={`dash-entra flex flex-col gap-3 rounded-[16px] border border-linea bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.06)] ${aberta ? "" : "opacity-75"}`}>
      {/* Fechado: só a hora, o produto e o cliente. Toca para abrir. */}
      <button type="button" aria-expanded={expandida} onClick={() => setExpandida(!expandida)} className="flex w-full cursor-pointer items-center gap-3 text-left">
        <span className="flex h-12 w-16 shrink-0 flex-col items-center justify-center rounded-[12px] text-[#ffffff]" style={{ background: aberta ? GRADIENTE : e.estado === "entregue" ? "var(--color-ok)" : "var(--color-error)" }}>
          <span className="text-[17px] leading-5 font-semibold tabular-nums">{e.hora || "--:--"}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-semibold">
            {e.cantidad}× {e.producto}
          </span>
          <span className="block truncate text-[13px] text-secundario">
            {e.nombre} · {kz(e.total)}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="rounded-full bg-fondo px-2 py-0.5 text-[12px]">{ESTADO_TEXTO[e.estado]}</span>
          <ChevronDown aria-hidden className={`size-5 text-secundario transition-transform ${expandida ? "rotate-180" : ""}`} />
        </span>
      </button>
      {expandida && (
        <>
      <p className="-mt-1 text-[13px] text-secundario tabular-nums">+{e.telefono}</p>

      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[15px]">
          {e.cantidad}× {e.producto}
        </span>
        <span className="text-right">
          <span className="block text-[12px] text-secundario">Cobrar</span>
          <span className="text-[22px] font-medium tabular-nums">{kz(e.total)}</span>
        </span>
      </div>
      {(e.taxa > 0 || (e.taxaExtra ?? 0) > 0) && (
        <p className="-mt-2 text-right text-[12px] text-secundario">
          {kz(e.subtotal)}
          {e.taxa > 0 ? ` + taxa ${kz(e.taxa)}` : ""}
          {(e.taxaExtra ?? 0) > 0 ? ` + taxa adicional ${kz(e.taxaExtra ?? 0)}` : ""}
        </p>
      )}

      <p className="flex items-center gap-2 text-[15px]">
        <Clock className="size-5 shrink-0 text-secundario" aria-hidden />
        {e.hora ? (
          <span>
            Hora marcada: <strong className="text-[17px] tabular-nums">{e.hora}</strong>
          </span>
        ) : (
          <span className="rounded-full bg-atencion/15 px-2 py-0.5 text-atencion-texto">Hora a combinar com o cliente</span>
        )}
      </p>

      <p className="flex items-center gap-2 text-[15px]">
        <MapPin className="size-5 shrink-0 text-secundario" aria-hidden />
        {e.localPorConfirmar ? (
          <span className="rounded-full bg-atencion/15 px-2 py-0.5 text-atencion-texto">Local por confirmar: liga ao cliente</span>
        ) : (
          <>
            {e.local}
            {e.zona ? ` · ${e.zona}` : ""}
          </>
        )}
      </p>

      <div className="grid grid-cols-2 gap-2">
        {/* tel: abre o marcador do telemóvel com o número já escrito; o Android pergunta o SIM (Unitel ou Africell). */}
        <a
          href={`tel:+${e.telefono}`}
          aria-label={`Ligar para ${e.nombre}, +${e.telefono}`}
          className={`${botao} flex items-center justify-center gap-2 bg-ok text-white`}
        >
          <Phone className="size-5" aria-hidden /> Ligar
        </a>
        {/* wa.me abre o WhatsApp já na conversa do cliente, onde o entregador toca no ícone de chamada. */}
        <a
          href={`https://wa.me/${e.telefono}`}
          target="_blank"
          rel="noreferrer"
          aria-label={`Ligar pelo WhatsApp para ${e.nombre}, +${e.telefono}`}
          className={`${botao} flex items-center justify-center gap-2 border border-linea`}
        >
          <MessageCircle className="size-5" aria-hidden /> Ligar WhatsApp
        </a>
      </div>

      {(e.estado === "agendada" || e.estado === "em_rota") && e.lembreteEstado === "confirmado" && (
        <p><span className="rounded-full bg-ok/15 px-2 py-0.5 text-[13px] font-medium text-ok-texto">Cliente confirmou a entrega</span></p>
      )}
      {(e.estado === "agendada" || e.estado === "em_rota") && e.lembreteEstado === "enviado" && (
        <p><span className="rounded-full bg-atencion/15 px-2 py-0.5 text-[13px] font-medium text-atencion-texto">Lembrete enviado · por confirmar</span></p>
      )}
      {(e.estado === "agendada" || e.estado === "em_rota") && e.lembreteEstado === "nao_enviado" && (
        <p><span className="rounded-full bg-atencion/15 px-2 py-0.5 text-[13px] font-medium text-atencion-texto">Lembrete não enviado</span></p>
      )}
      {e.motivo && <p className="text-[13px] text-secundario">Nota: {e.motivo}</p>}
      {e.pagamento && <p className="text-[13px] text-secundario">Pago por {PAGAMENTOS.find((p) => p.id === e.pagamento)?.texto}</p>}

      {aberta && <EditarLocal e={e} zonas={zonas} kz={kz} grande guardar={async (local, zona) => { await enviar({ local, zona }); }} />}
      {(aberta || e.estado === "entregue") && <TrocarProduto e={e} kz={kz} produtos={produtos} mudou={mudou} erro={erro} />}
      {aberta && <TaxaExtra e={e} kz={kz} mudou={mudou} erro={erro} />}

      <ConversaEntrega base={`/api/entregador/entregas/${encodeURIComponent(e.id)}`} eu="entregador" grande destinos={destinos} />

      {aberta && painel === null && (
        <div className="grid grid-cols-2 gap-2">
          {e.estado === "agendada" && (
            <button type="button" onClick={() => void enviar({ estado: "em_rota" })} className={`${botao} col-span-2 border border-linea`}>
              Saí para entregar
            </button>
          )}
          <button type="button" onClick={() => setPainel("entregue")} className={`${botao} col-span-2 bg-ok text-white`}>
            Entregue
          </button>
          <button type="button" onClick={() => setPainel("remarcar")} className={`${botao} border border-linea`}>
            Remarcar
          </button>
          <button type="button" onClick={() => setPainel("falhou")} className={`${botao} border border-error/40 text-error`}>
            Não deu
          </button>
        </div>
      )}

      {e.desfazer && painel === null && (
        <button type="button" onClick={() => void enviar({ desfazer: true })} className={`${botao} border border-atencion text-atencion-texto`}>
          Desfazer — voltar a {ESTADO_TEXTO[e.desfazer.anterior].toLowerCase()}
        </button>
      )}
      {e.estado === "entregue" && painel === null && (
        <button type="button" onClick={() => setPainel("corrigir")} className={`${botao} border border-linea`}>
          Corrigir: não foi entregue
        </button>
      )}
      {painel === "corrigir" && (
        <div className="flex flex-col gap-2">
          <p className="text-[15px] font-medium">Tirar de entregue — o valor sai do teu resumo e das contas da loja.</p>
          <input value={motivo} onChange={(ev) => setMotivo(ev.target.value)} placeholder="Motivo (ex.: marquei por engano)" className="rounded-[10px] border border-linea px-3 py-3 text-[16px]" />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => void enviar({ estado: "agendada", motivo })} className={`${botao} border border-linea`}>Voltar a agendada</button>
            <button type="button" onClick={() => setPainel("remarcar")} className={`${botao} border border-linea`}>Remarcar</button>
            <button type="button" onClick={() => void enviar({ estado: "cancelada", motivo })} className={`${botao} border border-error/40 text-error`}>Cancelada</button>
            <button type="button" onClick={() => setPainel(null)} className={`${botao} text-secundario`}>Voltar</button>
          </div>
        </div>
      )}

      {painel === "entregue" && (
        <div className="flex flex-col gap-2">
          <p className="text-[15px] font-medium">Como pagou {kz(e.total)}?</p>
          <div className="grid grid-cols-3 gap-2">
            {PAGAMENTOS.map((p) => (
              <button key={p.id} type="button" onClick={() => void enviar({ estado: "entregue", pagamento: p.id })} className={`${botao} bg-ok text-white`}>
                {p.texto}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setPainel(null)} className={`${botao} text-secundario`}>
            Voltar
          </button>
        </div>
      )}

      {painel === "remarcar" && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-[14px]">
            Novo dia combinado com o cliente
            <input type="date" value={novoDia} onChange={(ev) => setNovoDia(ev.target.value)} className="rounded-[10px] border border-linea px-3 py-3 text-[16px]" />
          </label>
          <label className="flex flex-col gap-1 text-[14px]">
            Nova hora combinada com o cliente
            <input type="time" value={novaHora} onChange={(ev) => setNovaHora(ev.target.value)} className="rounded-[10px] border border-linea px-3 py-3 text-[16px]" />
          </label>
          <input value={motivo} onChange={(ev) => setMotivo(ev.target.value)} placeholder="Motivo (opcional)" className="rounded-[10px] border border-linea px-3 py-3 text-[16px]" />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setPainel(null)} className={`${botao} text-secundario`}>
              Voltar
            </button>
            <button type="button" onClick={() => void enviar({ remarcarPara: novoDia, remarcarHora: novaHora || null, motivo })} className={`${botao} bg-tinta text-white`}>
              Remarcar
            </button>
          </div>
        </div>
      )}

      {painel === "falhou" && (
        <div className="flex flex-col gap-2">
          <input value={motivo} onChange={(ev) => setMotivo(ev.target.value)} placeholder="O que aconteceu? (ex.: não atendeu)" className="rounded-[10px] border border-linea px-3 py-3 text-[16px]" />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => void enviar({ estado: "cancelada", motivo })} className={`${botao} border border-error/40 text-error`}>
              Cancelou
            </button>
            <button type="button" onClick={() => void enviar({ estado: "imprevisto", motivo })} className={`${botao} border border-error/40 text-error`}>
              Imprevisto
            </button>
          </div>
          <button type="button" onClick={() => setPainel(null)} className={`${botao} text-secundario`}>
            Voltar
          </button>
        </div>
      )}
        </>
      )}
    </li>
  );
}

/** Cambio de producto en el sitio: el cliente quiere otro, o más unidades. El precio es el del catálogo. */
function TrocarProduto({ e, kz, produtos, mudou, erro }: { e: Entrega; kz: (n: number) => string; produtos: { nome: string; preco: number }[]; mudou: () => Promise<void>; erro: (s: string) => void }) {
  const [aberto, setAberto] = useState(false);
  const [produto, setProduto] = useState(e.producto);
  const [quantidade, setQuantidade] = useState(e.cantidad);
  const [aGuardar, setAGuardar] = useState(false);
  if (produtos.length === 0) return null;
  if (!aberto) {
    return (
      <button type="button" onClick={() => setAberto(true)} className="flex cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-linea px-3 py-3 text-[15px]">
        Mudar quantidade ou produto
      </button>
    );
  }
  const escolhido = produtos.find((p) => p.nome === produto);
  // O mesmo produto fica com o preço que já tinha; outro produto, com o do catálogo.
  const unidade = produto === e.producto ? e.precio : (escolhido?.preco ?? e.precio);
  const novoTotal = unidade * quantidade + e.taxa + (e.taxaExtra ?? 0);
  const guardar = async () => {
    setAGuardar(true);
    try {
      await pedir(`/api/entregador/entregas/${encodeURIComponent(e.id)}`, { method: "PATCH", body: JSON.stringify({ produto, quantidade }) });
      setAberto(false);
      await mudou();
    } catch (x) {
      erro(x instanceof Error ? x.message : String(x));
    } finally {
      setAGuardar(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-[10px] border border-linea p-3">
      <label className="flex flex-col gap-1 text-[14px]">
        Produto
        <select value={produto} onChange={(ev) => setProduto(ev.target.value)} className="rounded-[10px] border border-linea bg-white px-3 py-3 text-[16px]">
          {produtos.map((p) => (
            <option key={p.nome} value={p.nome}>
              {p.nome} · {kz(p.preco)}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-center gap-3 text-[14px]">
        Quantidade
        <button type="button" onClick={() => setQuantidade(Math.max(1, quantidade - 1))} className="size-11 cursor-pointer rounded-[10px] border border-linea text-[20px]">
          −
        </button>
        <span className="w-6 text-center text-[17px] tabular-nums">{quantidade}</span>
        <button type="button" onClick={() => setQuantidade(Math.min(50, quantidade + 1))} className="size-11 cursor-pointer rounded-[10px] border border-linea text-[20px]">
          +
        </button>
      </div>
      <p className="text-[14px]">
        {e.estado === "entregue" ? "Novo total" : "Novo total a cobrar"}: <strong className="tabular-nums">{kz(novoTotal)}</strong>
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setAberto(false)} className="cursor-pointer rounded-[10px] px-3 py-3 text-[15px] text-secundario">
          Voltar
        </button>
        <button type="button" disabled={aGuardar || (produto === e.producto && quantidade === e.cantidad)} onClick={() => void guardar()} className="cursor-pointer rounded-[10px] bg-tinta px-3 py-3 text-[15px] font-medium text-white disabled:opacity-50">
          {aGuardar ? "A guardar…" : "Guardar troca"}
        </button>
      </div>
    </div>
  );
}

/** Taxa adicional en el sitio: el cliente no estaba donde dijo, o está muy lejos. Se suma al total. */
function TaxaExtra({ e, kz, mudou, erro }: { e: Entrega; kz: (n: number) => string; mudou: () => Promise<void>; erro: (s: string) => void }) {
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState(String(e.taxaExtra || ""));
  const [motivo, setMotivo] = useState("");
  const [aGuardar, setAGuardar] = useState(false);
  const guardar = async (v: number) => {
    setAGuardar(true);
    try {
      await pedir(`/api/entregador/entregas/${encodeURIComponent(e.id)}`, { method: "PATCH", body: JSON.stringify({ taxaExtra: v, motivo }) });
      setAberto(false);
      await mudou();
    } catch (x) {
      erro(x instanceof Error ? x.message : String(x));
    } finally {
      setAGuardar(false);
    }
  };
  if (!aberto) {
    return (
      <button type="button" onClick={() => setAberto(true)} className="flex cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-linea px-3 py-3 text-[15px]">
        <Plus className="size-5" aria-hidden />
        {(e.taxaExtra ?? 0) > 0 ? `Taxa adicional: ${kz(e.taxaExtra ?? 0)} · mudar` : "Acrescentar taxa adicional"}
      </button>
    );
  }
  const n = Number(valor.replace(/\D/g, ""));
  return (
    <div className="flex flex-col gap-2 rounded-[10px] border border-linea p-3">
      <label className="flex flex-col gap-1 text-[14px]">
        Taxa adicional (Kz)
        <input inputMode="numeric" value={valor} onChange={(ev) => setValor(ev.target.value)} placeholder="Ex.: 1000" className="rounded-[10px] border border-linea px-3 py-3 text-[16px]" />
      </label>
      <input value={motivo} onChange={(ev) => setMotivo(ev.target.value)} placeholder="Porquê? (ex.: cliente mudou para a Catumbela)" className="rounded-[10px] border border-linea px-3 py-3 text-[16px]" />
      {n > 0 && <p className="text-[14px]">Novo total a cobrar: <strong className="tabular-nums">{kz(e.total - (e.taxaExtra ?? 0) + n)}</strong></p>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setAberto(false)} className="cursor-pointer rounded-[10px] px-3 py-3 text-[15px] text-secundario">
          Voltar
        </button>
        <button type="button" disabled={aGuardar || !(n > 0)} onClick={() => void guardar(n)} className="cursor-pointer rounded-[10px] bg-tinta px-3 py-3 text-[15px] font-medium text-white disabled:opacity-50">
          {aGuardar ? "A guardar…" : "Guardar taxa"}
        </button>
      </div>
      {(e.taxaExtra ?? 0) > 0 && (
        <button type="button" disabled={aGuardar} onClick={() => void guardar(0)} className="cursor-pointer text-[14px] text-error-texto">
          Retirar a taxa adicional
        </button>
      )}
    </div>
  );
}

/** Claro ou escuro, como no painel (fica guardado neste telemóvel). */
function BotaoTemaEntregador() {
  const [escuro, setEscuro] = useState(false);
  useEffect(() => setEscuro(document.documentElement.classList.contains("escuro")), []);
  const Icone = escuro ? Sun : Moon;
  return (
    <button
      type="button"
      aria-label={escuro ? "Tema claro" : "Tema escuro"}
      onClick={() => {
        const novo = !escuro;
        document.documentElement.classList.toggle("escuro", novo);
        try {
          localStorage.setItem("tema", novo ? "escuro" : "claro");
        } catch {
          // Sem armazenamento: vale até recarregar.
        }
        setEscuro(novo);
      }}
      className="cursor-pointer rounded-[8px] p-2 text-secundario hover:bg-fondo"
    >
      <Icone className="size-5" aria-hidden />
    </button>
  );
}
