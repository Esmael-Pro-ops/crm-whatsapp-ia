"use client";

import { BellOff, CalendarDays, Pin, Search, X } from "lucide-react";
import { traducirServidor, fechaPt } from "@/lib/pt";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { EstadoLlegada } from "@/lib/api-tipos";
import { momentoDeHueco } from "@/lib/agenda";
import { explicar } from "@/lib/errores";
import { textoFuente, vinoDeLaWeb } from "@/lib/fuente";
import { asistenteCallado, avisoJanela24h, contadorPorResponder, esperaDesde, sinResponder, ultimoMensaje } from "@/lib/hilo";
import { duracion } from "@/lib/inicio";
import { esEjemplo } from "@/lib/negocio";
import type { Bd, EstadoLead, Lead, Mensaje } from "@/lib/tipos";
import { cap, nombreDePila, resumenDatos } from "@/lib/vocabulario";
import { abrirAltaCliente } from "./alta-cliente";
import { abrirCierre } from "./cierre";
import { cambiarEtapa, desfaseServidor } from "./datos";
import { ListaAparte } from "./lista-aparte";
import { Cronometro, descartarLlegada, fraseDeLlegada, useLlegadas } from "./llegada";
import { irA } from "./navegacion";
import { useNegocio, type ValorNegocio } from "./negocio";
import { Avatar, canalDe, ChipEjemplo, Ticks, etapaDe, sinCorte } from "./piezas";
import { usePuesta } from "./puesta-en-marcha";
import { agruparPipeline, ETAPAS_PIPELINE, etapaPipeline, NOMBRES_ETAPA, type EtapaPipeline } from "@/lib/vendas";
import { useFixados } from "./fixados";
import type { Entrega } from "@/lib/entregas";

/** Las entregas, para saber en qué punto está cada cliente con entrega. `bd` cambia con cada novedad. */
function useEntregasDoPainel(bd: Bd): Entrega[] | null {
  const [entregas, setEntregas] = useState<Entrega[] | null>(null);
  useEffect(() => {
    let vivo = true;
    fetch("/api/entregas", { cache: "no-store" })
      .then((r) => r.json())
      .then((c: { entregas?: Entrega[] }) => vivo && setEntregas(c.entregas ?? null))
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [bd]);
  return entregas;
}

// Clientes: un tablero de tres columnas en directo — con tu asistente, con cita y te toca — y, aparte,
// la publicidad y los cerrados. Cada tarjeta dice en su tercera línea lo que está pasando ahora.

const RESALTE_MS = 5_000;
const DESLIZAR_MS = 250;
const ENTRAR_MS = 320;

// Clientes é o pipeline: as mesmas etapas que estavam em Vendas, com os cartões completos.
// «Por responder» (precisa) só tem quem espera a equipa; respondido segue para conversa/agendado.
type Columna = EtapaPipeline;

function columnaDe(lead: Lead, entregas: Entrega[]): Columna | null {
  return etapaPipeline(lead, entregas);
}

/** El borde de una tarjeta que acaba de cambiar de columna, del color de la columna a la que llega. */
const COLOR_COLUMNA: Record<Columna, string> = {
  precisa: "var(--color-atencion)",
  conversa: "var(--color-conversacion)",
  agendado: "var(--color-ok)",
  local: "var(--color-atencion)",
  remarcado: "var(--color-secundario)",
  rota: "var(--color-atencion)",
  entregue: "var(--color-ok)",
  cancelado: "var(--color-error)",
  imprevisto: "var(--color-error)",
};

function poco(): boolean {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Desliza las tarjetas que cambian de sitio (técnica FLIP): compara cada posición con la del
 * pintado anterior y anima la diferencia. Usa offsetLeft/offsetTop porque no cambian con las
 * animaciones en curso, así un refresco a mitad no las interrumpe. Las tarjetas comparten
 * offsetParent: ni las columnas ni nada entre ellas y `main` puede llevar `position`.
 * Una tarjeta nueva solo entra animada si es una llegada en directo; las demás aparecen sin más.
 */
function useDeslizar(contenedor: RefObject<HTMLElement | null>, enDirecto: RefObject<Set<string>>): void {
  const anteriores = useRef<Map<string, { x: number; y: number }> | null>(null);

  useLayoutEffect(() => {
    // Con una lista aparte no hay tablero: al volver, las tarjetas aparecen sin animar.
    if (!contenedor.current) {
      anteriores.current = null;
      return;
    }
    const previas = anteriores.current;
    const actuales = new Map<string, { x: number; y: number }>();
    const reducir = poco();

    contenedor.current.querySelectorAll<HTMLElement>("[data-lead]").forEach((nodo) => {
      const id = nodo.dataset.lead as string;
      const actual = { x: nodo.offsetLeft, y: nodo.offsetTop };
      actuales.set(id, actual);
      if (!previas || reducir) return;

      const previa = previas.get(id);
      if (!previa) {
        if (enDirecto.current.has(id)) {
          nodo.animate([{ opacity: 0, transform: "translateY(-12px) scale(.98)" }, { opacity: 1, transform: "none" }], {
            duration: ENTRAR_MS,
            easing: "cubic-bezier(.2,.8,.2,1)",
          });
        }
      } else if (previa.x !== actual.x || previa.y !== actual.y) {
        nodo.style.zIndex = "20";
        const desde = `translate(${previa.x - actual.x}px, ${previa.y - actual.y}px)`;
        nodo.animate([{ transform: desde }, { transform: "none" }], { duration: DESLIZAR_MS, easing: "ease-out" }).onfinish = () => {
          nodo.style.zIndex = "";
        };
      }
    });
    anteriores.current = actuales;
  });
}

/** Tarjetas reales que acaban de cambiar de columna: su borde, 5 s. Los ejemplos no cuentan. */
function useResaltados(leads: Lead[], entregasPorLead: Map<string, Entrega[]>): Map<string, Columna> {
  const anteriores = useRef<Map<string, Columna | null> | null>(null);
  const temporizadores = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [resaltados, setResaltados] = useState<Map<string, Columna>>(new Map());

  // Las listas se recrean en cada refresco: los temporizadores no pueden depender del efecto,
  // o el borde no se quitaría nunca.
  useEffect(() => {
    const previos = anteriores.current;
    anteriores.current = new Map(leads.map((l) => [l.id, columnaDe(l, entregasPorLead.get(l.id) ?? [])]));
    if (!previos) return;

    const cambiados = leads.flatMap((l) => {
      const ahora = columnaDe(l, entregasPorLead.get(l.id) ?? []);
      return !esEjemplo(l) && previos.has(l.id) && ahora !== null && previos.get(l.id) !== ahora ? [[l.id, ahora] as const] : [];
    });
    if (cambiados.length === 0) return;

    setResaltados((actual) => new Map([...actual, ...cambiados]));
    for (const [id] of cambiados) {
      clearTimeout(temporizadores.current.get(id));
      temporizadores.current.set(
        id,
        setTimeout(() => {
          setResaltados((actual) => {
            const siguiente = new Map(actual);
            siguiente.delete(id);
            return siguiente;
          });
        }, RESALTE_MS),
      );
    }
  }, [leads]);

  useEffect(() => {
    const activos = temporizadores.current;
    return () => {
      for (const temporizador of activos.values()) clearTimeout(temporizador);
    };
  }, []);

  return resaltados;
}

/** El primer WhatsApp de una llegada: la bienvenida (web y a mano) o la primera respuesta (WhatsApp). */
function primerSaliente(lead: Lead, canal: EstadoLlegada["canal"]): Mensaje | undefined {
  const salientes = lead.mensajes.filter((m) => m.de === "agente");
  return canal === "whatsapp" ? salientes[0] : (salientes.find((m) => m.plantilla) ?? salientes[0]);
}

/** Acabada y aún reciente: existe y el cliente no ha escrito después de su fin. */
function fresca(e: EstadoLlegada, lead: Lead): boolean {
  if (e.fin === null) return false;
  const fin = e.fin;
  const desfase = desfaseServidor();
  return !lead.mensajes.some((m) => m.de === "cliente" && m.ts - desfase > fin);
}

function enMarcha(e: EstadoLlegada | undefined): boolean {
  return !!e && e.fin === null && e.fallo === null && e.enDirecto;
}

/** El punto de la marca que acompaña al cronómetro mientras corre. */
function Pulso() {
  return (
    <span aria-hidden className="relative flex size-2 shrink-0">
      <span className="absolute inline-flex size-full animate-ping rounded-full bg-marca opacity-50 motion-reduce:animate-none" />
      <span className="relative inline-flex size-2 rounded-full bg-marca" />
    </span>
  );
}

/** La línea viva se lee entera hasta en dos líneas; solo lo que pase de ahí acaba en «…». */
const DOS_LINEAS = "min-w-0 line-clamp-2 break-words";

const BOTON_LINEA =
  "relative z-10 shrink-0 cursor-pointer rounded-[6px] px-1.5 py-0.5 text-[13px] leading-[18px] font-medium transition-colors duration-150 ease-out max-lg:my-0 max-lg:min-h-11 max-lg:px-3";

/** «No le ha llegado el WhatsApp: …», «Arreglar» y «Quitar aviso». */
function LineaFallo({ entrada }: { entrada: EstadoLlegada }) {
  const puesta = usePuesta();
  const fallo = entrada.fallo;
  if (!fallo) return null;
  const arreglar = () => {
    const paso = explicar(fallo.codigo).paso;
    if (paso) puesta.abrir(paso);
    else irA("configuracion", { bloque: "whatsapp" });
  };
  return (
    <div className="flex items-start gap-2 max-lg:flex-wrap max-lg:items-center">
      <p className="min-w-0 flex-1 text-[13px] leading-[18px] break-words text-error-texto max-lg:basis-full">Não lhe chegou o WhatsApp: {fallo.texto}</p>
      <button type="button" onClick={arreglar} className={`${BOTON_LINEA} -my-0.5 bg-error/10 text-error-texto hover:bg-error/15`}>
        Corrigir
      </button>
      <button
        type="button"
        onClick={() => descartarLlegada(entrada.leadId)}
        aria-label="Tirar aviso"
        title="Tirar aviso"
        className="relative z-10 -my-0.5 flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-secundario transition-colors duration-150 ease-out hover:bg-fondo hover:text-tinta max-lg:my-0 max-lg:size-11"
      >
        <X className="size-3.5" strokeWidth={2} />
      </button>
    </div>
  );
}

/** La tercera línea: lo primero que se cumpla de la lista (§5.3). */
function LineaViva(p: {
  lead: Lead;
  entrada: EstadoLlegada | undefined;
  ahora: Date;
  escribiendo: boolean;
  pausadoEn: number | null;
  negocio: ValorNegocio;
}): ReactNode {
  const { lead, entrada, ahora, escribiendo, pausadoEn, negocio } = p;
  const { cfg, frases, formato, zona } = negocio;
  const t = ahora.getTime();
  const linea = "flex min-w-0 items-center gap-1.5 text-[13px] leading-[18px]";

  // 1. La llegada ha fallado.
  if (entrada?.fallo) return <LineaFallo entrada={entrada} />;

  // 2. El asistente debería haber contestado y no lo ha hecho.
  const callado = asistenteCallado(lead, t, escribiendo, pausadoEn);
  if (callado === "fallo") {
    return <p className={`${linea} text-error-texto`}>Sem resposta · {sinCorte(duracion(t - (esperaDesde(lead) ?? t)))}</p>;
  }
  if (callado === "pausa") return <p className={`${linea} text-atencion-texto`}>Assistente desligado · à espera de resposta</p>;

  // 3. Te toca: el motivo. Respondido por la equipa e contador a zero: a aguardar el cliente.
  // Com mensagens ainda por responder, continua a dizer o motivo (a fila só sai a zero).
  if (lead.estado === "persona" && contadorPorResponder(lead) === 0 && lead.mensajes[lead.mensajes.length - 1]?.manual) {
    return <p className={`${linea} text-ok-texto`}>Respondido · a aguardar o cliente</p>;
  }
  if (lead.estado === "persona") {
    const espera = sinResponder(lead) > 0 ? esperaDesde(lead) : null;
    return (
      <p className={`${linea} text-atencion-texto`}>
        <span className={DOS_LINEAS}>
          {traducirServidor(lead.motivoPersona || "Pediu para falar contigo")}
          {espera !== null && sinCorte(` · Sem resposta · ${duracion(t - espera)}`)}
        </span>
      </p>
    );
  }

  // 4. La llegada: corriendo, o el tiempo final mientras siga reciente.
  if (entrada && enMarcha(entrada)) {
    return (
      <p className={linea}>
        <span className="min-w-0 truncate">{cap(fraseDeLlegada(entrada.canal, cfg))}</span>
        <Pulso />
        <span className="font-medium text-marca-texto">
          <Cronometro inicio={entrada.inicio} fin={entrada.fin} enDirecto={entrada.enDirecto} />
        </span>
      </p>
    );
  }
  if (entrada && entrada.fin !== null && fresca(entrada, lead)) {
    const primero = primerSaliente(lead, entrada.canal);
    return (
      <p className={linea}>
        <span className="text-marca-texto">
          {entrada.canal === "whatsapp" ? "Respondido em " : "WhatsApp enviado em "}
          <span className="font-medium">
            <Cronometro inicio={entrada.inicio} fin={entrada.fin} enDirecto={entrada.enDirecto} />
          </span>
        </span>
        {primero && <Ticks mensaje={primero} />}
      </p>
    );
  }

  // 5. Escribiendo.
  if (escribiendo) {
    return (
      <p className={`${linea} text-secundario`}>
        <span aria-hidden className="flex items-center gap-[3px]">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="size-[5px] rounded-full bg-marca animate-escribiendo motion-reduce:animate-none"
              style={{ animationDelay: `${i * 0.15}s` }}
            />
          ))}
        </span>
        a escrever…
      </p>
    );
  }

  // 6. La cita: próxima en verde; pasada y sin cerrar, en gris con «¿Cómo fue?».
  if (lead.visita) {
    const momento = momentoDeHueco(lead.visita.id, zona);
    const cuando = Number.isFinite(momento) ? formato.corta(momento) : fechaPt(lead.visita.texto);
    const Cita = cap(cfg.vocabulario.cita.singular);
    if (!(momento < t)) {
      return (
        <p className={`${linea} text-ok-texto`}>
          <CalendarDays className="size-3.5 shrink-0" strokeWidth={1.75} />
          <span className="min-w-0 truncate tabular-nums">
            {Cita} · {cuando}
          </span>
        </p>
      );
    }
    if (!lead.cierre) {
      return (
        <div className={`${linea} justify-between text-secundario`}>
          <span className="flex min-w-0 items-center gap-1.5">
            <CalendarDays className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span className="min-w-0 truncate tabular-nums">
              {frases.citaPasada} · {cuando}
            </span>
          </span>
          <button type="button" onClick={() => abrirCierre(lead)} className={`${BOTON_LINEA} -my-0.5 bg-fondo text-tinta hover:bg-[#e2e1dd]`}>
            {frases.comoFueCorto}
          </button>
        </div>
      );
    }
  }

  // 7. El último mensaje.
  if (!lead.mensajes.some((m) => m.de === "cliente")) return <p className={`${linea} text-secundario`}>Ainda não respondeu</p>;
  const ultimo = ultimoMensaje(lead);
  if (!ultimo) return null;
  const quien =
    ultimo.de === "cliente" ? nombreDePila(lead.nombre) : ultimo.manual ? "Tu" : ultimo.plantilla ? "Mensagem de boas-vindas" : "O teu assistente";
  return (
    <p className={`${linea} text-secundario`}>
      <span className={DOS_LINEAS}>
        <span className="text-tinta/75">{quien}:</span> {sinCorte(ultimo.texto)}
      </span>
    </p>
  );
}

function Tarjeta(p: {
  id: string;
  lead?: Lead;
  entrada?: EstadoLlegada;
  ahora: Date;
  resalte: string | null;
  escribiendo: boolean;
  pausadoEn: number | null;
  abrir: (id: string) => void;
  negocio: ValorNegocio;
  fixada?: boolean;
  /** Cliente que acabou de chegar e ainda não tem entrega agendada: selo «Novo». */
  novo?: boolean;
  /** Mensagens sem resposta da equipa, nas colunas «Por responder» e «Local por confirmar»: o círculo. */
  porResponder?: number;
  /** Selo da janela de 24h do WhatsApp a fechar/fechada, nas mesmas colunas. Só visual. */
  janela?: ReturnType<typeof avisoJanela24h>;
}) {
  const { id, lead, entrada, ahora, resalte, escribiendo, pausadoEn, abrir, negocio } = p;
  const { cfg, formato } = negocio;
  const origen = lead?.origen ?? entrada?.canal ?? "formulario";
  const canal = canalDe(lead, origen);
  // Quien llegó con el botón de la web ya lo dice el canal: la fuente no se repite.
  const fuente = vinoDeLaWeb(lead) ? "" : textoFuente(lead?.fuente);
  const nombre = lead?.nombre ?? entrada?.nombre ?? "";
  const color = etapaDe(lead?.estado ?? "nuevo").color;
  const ejemplo = !!lead && esEjemplo(lead);

  const borde = entrada?.fallo
    ? "var(--color-error)"
    : entrada && (enMarcha(entrada) || (entrada.enDirecto && entrada.fin !== null && Date.now() - entrada.fin < RESALTE_MS))
      ? "var(--color-marca)"
      : resalte;

  return (
    <article
      data-lead={id}
      className={`relative rounded-[14px] border border-linea bg-white px-3.5 py-3 shadow-[0_1px_2px_rgba(20,20,20,0.04)] outline-2 -outline-offset-2 transition-[outline-color,border-color,box-shadow] duration-200 ease-out ${
        lead ? "hover:border-[#cfcdc8] hover:shadow-[0_6px_16px_rgba(0,0,0,0.07)]" : ""
      }`}
      style={{ outlineColor: borde ?? "transparent" }}
    >
      <div className="flex items-start gap-2.5">
        <Avatar nombre={nombre} color={color} />
        <div className="min-w-0 flex-1">
          {/* El nombre y lo que quiere, a la izquierda; la hora y el canal, a su derecha. */}
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
            <h3 className="text-[15px] leading-5 font-medium">
              {lead ? (
                <button
                  type="button"
                  onClick={() => abrir(lead.id)}
                  className="cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-[10px] after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-tinta/50"
                >
                  <span className="line-clamp-2 break-words">
                    {p.fixada && <Pin aria-label="Fixada" className="mr-1 inline size-3.5 -rotate-45 text-secundario" strokeWidth={2} />}
                    {nombre}
                  </span>
                </button>
              ) : (
                <span className="line-clamp-2 break-words">{nombre}</span>
              )}
            </h3>
            <p className="mt-0.5 truncate text-[13px] leading-[18px] text-secundario">
              {lead ? sinCorte(traducirServidor(resumenDatos(lead, cfg.campos))) : entrada ? cap(fraseDeLlegada(entrada.canal, cfg)) : ""}
            </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1 pt-0.5">
              <span className="text-[12px] leading-4 text-secundario tabular-nums">{lead ? formato.corta(lead.actualizadoEn) : "agora"}</span>
              <span className="flex items-center gap-1.5 text-secundario">
                {!!p.porResponder && p.porResponder > 0 && (
                  <span
                    title={`${p.porResponder} ${p.porResponder === 1 ? "mensagem" : "mensagens"} por responder`}
                    aria-label={`${p.porResponder} ${p.porResponder === 1 ? "mensagem" : "mensagens"} por responder`}
                    className="grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] leading-none font-semibold text-white tabular-nums"
                    style={{ background: "var(--color-atencion)" }}
                  >
                    {p.porResponder}
                  </span>
                )}
                {p.janela?.tipo === "a-fechar" && (
                  <span
                    title="A janela de 24h do WhatsApp está a fechar: responde antes de fechar para escrever sem mensagem aprovada"
                    className="rounded-full bg-atencion/15 px-1.5 py-0.5 text-[11px] leading-4 font-semibold text-atencion-texto"
                  >
                    Janela a fechar · {p.janela.horas}h
                  </span>
                )}
                {p.janela?.tipo === "fechada" && (
                  <span
                    title="A janela de 24h do WhatsApp já fechou: só com mensagem aprovada (Retomar a conversa)"
                    className="rounded-full bg-error/12 px-1.5 py-0.5 text-[11px] leading-4 font-semibold text-error-texto"
                  >
                    Janela fechada
                  </span>
                )}
                {p.novo && <span className="rounded-full bg-marca/12 px-1.5 py-0.5 text-[11px] leading-4 font-semibold text-marca-texto">Novo</span>}
                {ejemplo && <ChipEjemplo />}
                {lead?.silenciadoEn && (
                  <span title="Não quer mensagens" className="flex">
                    <BellOff aria-hidden className="size-3.5" strokeWidth={1.75} />
                    <span className="sr-only">Não quer mensagens</span>
                  </span>
                )}
                <span title={canal.frase + (fuente ? ` · ${fuente}` : "")} className="flex">
                  <canal.Icono aria-hidden className="size-3.5" strokeWidth={1.75} />
                  <span className="sr-only">
                    {canal.frase}
                    {fuente && ` · ${fuente}`}
                  </span>
                </span>
              </span>
            </div>
          </div>
          {lead?.estado === "persona" && (contadorPorResponder(lead) > 0 || !lead.mensajes[lead.mensajes.length - 1]?.manual) && (
            <button
              type="button"
              onClick={() => void cambiarEtapa(lead.id, "asistente")}
              className="relative z-10 mt-1.5 cursor-pointer rounded-[8px] border border-linea px-2.5 py-1 text-[12px] font-medium hover:bg-lienzo"
            >
              Marcar tratado
            </button>
          )}
          <div className="mt-1.5 min-h-[18px]">
            {lead ? (
              <LineaViva lead={lead} entrada={entrada} ahora={ahora} escribiendo={escribiendo} pausadoEn={pausadoEn} negocio={negocio} />
            ) : entrada?.fallo ? (
              <LineaFallo entrada={entrada} />
            ) : entrada && enMarcha(entrada) ? (
              <p className="flex items-center gap-1.5 text-[13px] leading-[18px] font-medium text-marca-texto">
                <Pulso />
                <Cronometro inicio={entrada.inicio} fin={entrada.fin} enDirecto={entrada.enDirecto} />
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}

/**
 * En una pantalla estrecha se apilan con «Te toca» arriba. Solo cambia el orden en pantalla: el del
 * DOM (y el del tabulador en el ordenador) sigue siendo el de las tres columnas.
 */
const PUNTO: Record<Columna, string> = {
  precisa: "bg-persona", conversa: "bg-conversacion", agendado: "bg-visita",
  local: "bg-persona", remarcado: "bg-secundario", rota: "bg-persona", entregue: "bg-ok",
  cancelado: "bg-error", imprevisto: "bg-error",
};
const COLUMNAS: { id: Columna; punto: string }[] = ETAPAS_PIPELINE.map((id) => ({ id, punto: PUNTO[id] }));

export function VistaLeads(
  props: {
    bd: Bd;
    ahora: Date;
    abrir: (id: string) => void;
    /** La fila del título del panel: ahí van «Publicidad · Cerrados» y «+ Cliente». Sin ella, encima del tablero. */
    ranura?: HTMLElement | null;
  },
) {
  const { bd, ahora, abrir, ranura } = props;
  const negocio = useNegocio();
  const { cfg, frases } = negocio;
  const { porLead, provisionales } = useLlegadas(bd);
  const [aparte, setAparte] = useState<"publicidad" | "cerrados" | null>(null);

  const todos = Object.values(bd.leads);
  const entregas = useEntregasDoPainel(bd);
  const entregasPorLead = new Map<string, Entrega[]>();
  for (const e of entregas ?? []) entregasPorLead.set(e.leadId, [...(entregasPorLead.get(e.leadId) ?? []), e]);
  const [busca, setBusca] = useState("");
  const [so, setSo] = useState<Columna | null>(null);
  const termo = busca.trim().toLowerCase();
  const digitosBusca = termo.replace(/\D/g, "");
  const combina = (l: Lead) => !termo || l.nombre.toLowerCase().includes(termo) || (digitosBusca.length >= 3 && l.telefono.includes(digitosBusca));
  const enTablero = todos.filter((l) => l.estado !== "spam" && !l.cierre && combina(l));
  const publicidad = todos.filter((l) => l.estado === "spam").length;
  const cerrados = todos.filter((l) => !!l.cierre && l.estado !== "spam").length;
  const resaltados = useResaltados(enTablero, entregasPorLead);
  const pausadoEn = cfg.sistema.asistente.pausadoEn;

  // Las llegadas en directo que pueden entrar animadas en este pintado.
  const vivas = useRef(new Set<string>());
  vivas.current = new Set(Object.values(porLead).filter((e) => e.enDirecto).map((e) => e.leadId));
  const seccion = useRef<HTMLElement>(null);
  useDeslizar(seccion, vivas);

  const nombres: Record<Columna, string> = { ...NOMBRES_ETAPA, precisa: "Por responder" };
  const agrupadas = agruparPipeline(enTablero, entregas ?? []);
  const porColumna = Object.fromEntries(
    ETAPAS_PIPELINE.map((et) => [et, agrupadas[et].map((t) => bd.leads[t.leadId]).filter((l): l is Lead => !!l)]),
  ) as Record<Columna, Lead[]>;
  // As conversas fixadas vão primeiro, como no WhatsApp.
  const fixadas = useFixados(bd).conversas;
  for (const lista of Object.values(porColumna)) lista.sort((a, b) => (fixadas[b.id] ?? 0) - (fixadas[a.id] ?? 0));
  const vacio = enTablero.length === 0 && provisionales.length === 0;

  const tarjeta = (id: string, lead: Lead | undefined, entrada: EstadoLlegada | undefined) => {
    const columna = lead ? columnaDe(lead, entregasPorLead.get(lead.id) ?? []) : null;
    return (
      <Tarjeta
        key={id}
        id={id}
        novo={lead ? columna === "conversa" && lead.estado === "nuevo" : !!entrada}
        porResponder={lead && (columna === "precisa" || columna === "local") ? contadorPorResponder(lead) : 0}
        janela={lead && (columna === "precisa" || columna === "local") ? avisoJanela24h(lead, ahora.getTime()) : null}
        fixada={!!fixadas[id]}
        lead={lead}
        entrada={entrada}
        ahora={ahora}
        resalte={columna && resaltados.get(id) === columna ? COLOR_COLUMNA[columna] : null}
        escribiendo={!!lead && !!bd.escribiendo?.includes(id)}
        pausadoEn={pausadoEn}
        abrir={abrir}
        negocio={negocio}
      />
    );
  };

  const enlace =
    "cursor-pointer rounded-[4px] text-[13px] leading-[18px] text-secundario underline-offset-2 transition-colors duration-150 ease-out hover:text-tinta hover:underline tabular-nums max-lg:min-h-11";

  const acciones = (
    <>
      <p className="flex items-center gap-1.5 text-[13px] leading-[18px] text-secundario max-lg:flex-wrap">
        <button type="button" onClick={() => setAparte("publicidad")} aria-pressed={aparte === "publicidad"} className={enlace}>
          {frases.publicidad} ({publicidad})
        </button>
        <span aria-hidden>·</span>
        <button type="button" onClick={() => setAparte("cerrados")} aria-pressed={aparte === "cerrados"} className={enlace}>
          {frases.cerrados} ({cerrados})
        </button>
      </p>
      <button
        type="button"
        onClick={() => abrirAltaCliente()}
        className="h-9 cursor-pointer rounded-[8px] bg-tinta px-3.5 text-[14px] font-medium text-white transition-opacity duration-150 ease-out hover:opacity-90 max-lg:min-h-11"
      >
        {frases.nuevoCliente}
      </button>
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      {ranura ? createPortal(acciones, ranura) : <div className="flex items-center justify-end gap-4 max-lg:flex-wrap">{acciones}</div>}

      {aparte ? (
        <ListaAparte tipo={aparte} bd={bd} ahora={ahora} abrir={abrir} volver={() => setAparte(null)} />
      ) : vacio ? (
        <section className="flex min-h-[max(320px,calc(100vh-292px))] flex-col items-center justify-center gap-2 rounded-[12px] bg-black/[0.035] px-6 text-center">
          <p className="text-[17px] leading-6 font-medium">O teu assistente está pronto</p>
          <a
            href="/"
            target="_blank"
            rel="noopener"
            className="text-[14px] leading-5 text-secundario underline underline-offset-2 transition-colors duration-150 ease-out hover:text-tinta"
          >
            Abrir o meu formulário
          </a>
        </section>
      ) : (
        <>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full border border-linea bg-white px-3.5 focus-within:border-tinta/40 sm:max-w-xs">
            <Search aria-hidden className="size-4 shrink-0 text-secundario" strokeWidth={1.75} />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Procurar" aria-label="Procurar cliente" className="min-w-0 flex-1 bg-transparent text-[14px] outline-none" />
            {busca && (
              <button type="button" aria-label="Limpar" onClick={() => setBusca("")} className="cursor-pointer text-secundario">
                <X className="size-4" strokeWidth={1.75} />
              </button>
            )}
          </label>
          <div className="flex flex-wrap gap-0.5 rounded-full border border-linea bg-white p-1">
            {[{ id: null, nome: "Todos", n: enTablero.length }, ...COLUMNAS.map((c) => ({ id: c.id, nome: nombres[c.id], n: porColumna[c.id].length }))].map((c) => (
              <button
                key={c.id ?? "todos"}
                type="button"
                aria-pressed={so === c.id}
                onClick={() => setSo(c.id)}
                className={`flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] transition ${so === c.id ? "bg-tinta font-medium text-white" : "hover:bg-lienzo"}`}
              >
                {c.nome}
                <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${so === c.id ? "bg-white/20" : "bg-lienzo text-secundario"}`}>{c.n}</span>
              </button>
            ))}
          </div>
        </div>
        <section ref={seccion} className={so ? "" : "flex h-[calc(100dvh-240px)] min-h-[360px] gap-3 overflow-x-auto overflow-y-hidden pb-2"} aria-label={frases.seccionClientes}>
          {COLUMNAS.filter((c) => !so || c.id === so).map(({ id, punto }) => {
            const leads = porColumna[id];
            // As chegadas provisórias são clientes novos: entram na coluna «Em conversa».
            const provisionalesAqui = id === "conversa" ? provisionales : [];
            return (
              <div key={id} className={`flex min-w-0 flex-col gap-2 ${so ? "" : "w-[300px] shrink-0 overflow-y-auto pr-1"}`}>
                <h2 className="flex h-7 items-center gap-2 px-1.5 text-[14px] leading-[18px] font-semibold">
                  <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${punto}`} />
                  {nombres[id]}
                  <span className="rounded-full bg-white px-2 py-0.5 text-[12px] font-medium text-secundario tabular-nums">{leads.length + provisionalesAqui.length}</span>
                </h2>
                {/* La bandeja acaba con su última tarjeta; vacía, guarda el alto de una. */}
                <div className={`min-h-[88px] gap-2 rounded-[16px] bg-black/[0.035] p-1.5 ${so ? "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3" : "flex flex-col"}`}>
                  {/* Una sola lista: la tarjeta provisional y la real comparten clave, y el nodo se conserva. */}
                  {[...provisionalesAqui.map((e) => tarjeta(e.leadId, undefined, e)), ...leads.map((lead) => tarjeta(lead.id, lead, porLead[lead.id]))]}
                </div>
              </div>
            );
          })}
        </section>
        </>
      )}
    </div>
  );
}
