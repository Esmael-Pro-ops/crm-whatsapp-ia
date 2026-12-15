"use client";

import { ArrowRight, RotateCw } from "lucide-react";
import { traducirServidor } from "@/lib/pt";
import { useCallback, useEffect, useId, useRef, useState, type JSX } from "react";
import type { EstadoConexiones, EstadoFila, EstadoPlantilla, FilaConexion, IdPlantillaApp } from "@/lib/api-tipos";
import { NO_DISPONIBLE_EN_PRUEBA } from "@/lib/modo-prueba-reglas";
import { arreglar, crearPlantillas, enviarWhatsAppPrueba, leerPlantillas } from "../api-sistema";
import { desvincular, ListaPermitidos, pasarAOficial, useModoPrueba } from "../modo-prueba";
import { useNegocio } from "../negocio";
import { usePuesta } from "../puesta-en-marcha";
import { useConexiones, useEstado } from "../sistema";
import { ESTILOS_TOQUE } from "./controles";

// Ajustes → Conexiones: cómo está cada conexión y su arreglo, el número de prueba de Meta, los mensajes
// aprobados por WhatsApp y «Enviarme un WhatsApp de prueba». Sin título propio: lo pone Ajustes.
// Con el botón de WhatsApp en la web (lo normal) ningún mensaje aprobado hace falta: el de bienvenida
// solo sale con el formulario, y los demás son extras.
// En el modo prueba, la fila de WhatsApp va en ámbar con «Desvincular» y «Pasar a WhatsApp oficial»,
// sale la lista de números permitidos y lo que necesita mensajes aprobados dice que no está disponible.

const MINUTO = 60_000;
const ESPERA_COMPROBAR_MS = 10_000;
const RELEER_PLANTILLAS_MS = 60_000;
const TRAS_CREAR_MS = 3_000;
const CLAVE_TELEFONO = "crm:telefonoPrueba";

/** ok = hecho, atención = te toca, error = algo falla, gris = nada que hacer (I20). */
export type Tono = "ok" | "atencion" | "error" | "gris";

export const PUNTO: Record<Tono, string> = {
  ok: "bg-ok",
  atencion: "bg-atencion",
  error: "bg-error",
  gris: "bg-nuevo",
};

export const TEXTO_TONO: Record<Tono, string> = {
  ok: "text-ok-texto",
  atencion: "text-atencion-texto",
  error: "text-error-texto",
  gris: "text-secundario",
};

/** «hace un momento», «hace 5 min», «hace 2 h», como lo cuenta el servidor. */
export function hace(ts: number, ahora: number): string {
  const minutos = Math.floor(Math.max(0, ahora - ts) / MINUTO);
  if (minutos < 1) return "há um momento";
  if (minutos < 60) return `há ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `há ${horas} h`;
  const dias = Math.floor(horas / 24);
  return dias === 1 ? "há 1 dia" : `há ${dias} dias`;
}

const CATEGORIAS: Record<string, string> = { UTILITY: "Utilidade", MARKETING: "Marketing", AUTHENTICATION: "Autenticação" };

export const NOMBRES_PLANTILLA: Record<IdPlantillaApp, string> = {
  bienvenida: "Mensagem de boas-vindas",
  aviso: "Aviso ao responsável",
  retomar: "Retomar a conversa",
  lembrete: "Lembrete de entrega",
};

/** Para qué sirve cada mensaje que no es imprescindible: así nadie lo toma por un fallo. */
const PARA_QUE: Partial<Record<IdPlantillaApp, string>> = {
  aviso: "Opcional. Sem esta mensagem, os avisos só te chegam se escreveste ao número do negócio nas últimas 24 h.",
  retomar: "Opcional. Para voltar a escrever a um cliente que está há mais de 24 h sem responder.",
  lembrete: "Opcional. Para o lembrete de entrega chegar a quem está há mais de 24 h sem responder; sem ela, só dentro das 24 h.",
};

/** Cómo se cuenta el estado de un mensaje aprobado, con su color. NO_EXISTE lleva su botón aparte. */
export function textoPlantilla(p: Pick<EstadoPlantilla, "estado" | "motivo">): { texto: string; tono: Tono } | null {
  switch (p.estado) {
    case "APROBADA":
      return { texto: "Aprovado", tono: "ok" };
    case "EN_REVISION":
      return { texto: "Em revisão na Meta", tono: "atencion" };
    case "RECHAZADA":
      return { texto: `Rejeitado: ${p.motivo ?? "a Meta não disse porquê"}`, tono: "error" };
    case "PAUSADA":
      return { texto: `Pausado pela Meta: ${p.motivo ?? "a Meta não disse porquê"}`, tono: "error" };
    case "SIN_CLAVES":
      return { texto: "Liga primeiro o teu WhatsApp", tono: "gris" };
    case "ERROR":
      return { texto: `Não foi possível consultar a Meta${p.motivo ? `: ${p.motivo}` : ""}`, tono: "error" };
    default:
      return null;
  }
}

/** «Categoría: Utilidad», si Meta la ha dicho. */
export function textoCategoria(categoria?: string): string | null {
  return categoria ? `Categoria: ${CATEGORIAS[categoria] ?? categoria}` : null;
}

/** Un punto de color con sus palabras: el color nunca va solo. */
export function Estado(p: { texto: string; tono: Tono; className?: string }): JSX.Element {
  return (
    <span className={`inline-flex items-center gap-2 text-[13px] leading-[18px] ${TEXTO_TONO[p.tono]} ${p.className ?? ""}`}>
      <span aria-hidden className={`size-2 shrink-0 rounded-full ${PUNTO[p.tono]}`} />
      {p.texto}
    </span>
  );
}

/** El estado de un mensaje aprobado y, si no existe, el botón para mandarlo a Meta. */
export function EstadoDeMensaje(p: { plantilla: EstadoPlantilla; crear: () => Promise<void> }): JSX.Element {
  const [creando, setCreando] = useState(false);
  const estado = textoPlantilla(p.plantilla);
  const categoria = textoCategoria(p.plantilla.categoria);
  if (p.plantilla.estado === "NO_EXISTE") {
    return (
      <button
        type="button"
        disabled={creando}
        onClick={async () => {
          setCreando(true);
          await p.crear();
          setCreando(false);
        }}
        className={ESTILOS_TOQUE.botonSecundario}
      >
        {creando ? "A enviar…" : "Enviar à Meta para aprovar"}
      </button>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {estado && <Estado texto={estado.texto} tono={estado.tono} />}
      {categoria && <span className="text-[12px] leading-4 text-secundario">{categoria}</span>}
    </span>
  );
}

function leerTelefono(): string {
  try {
    return localStorage.getItem(CLAVE_TELEFONO) ?? "";
  } catch {
    return "";
  }
}

function recordarTelefono(telefono: string): void {
  try {
    localStorage.setItem(CLAVE_TELEFONO, telefono);
  } catch {
    // Sin almacenamiento, se vuelve a escribir la próxima vez.
  }
}

/** «Enviarme un WhatsApp de prueba»: el mismo en Conexiones y en el paso 4 de la puesta. */
export function PruebaWhatsApp(): JSX.Element {
  const conBoton = useNegocio().cfg.web.entrada === "whatsapp";
  const id = useId();
  const [telefono, setTelefono] = useState("");
  const [nombre, setNombre] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<{ ok: true; nota?: string } | { ok: false; error: string } | null>(null);
  const montado = useRef(true);

  useEffect(() => {
    montado.current = true;
    setTelefono(leerTelefono());
    return () => {
      montado.current = false;
    };
  }, []);

  const enviar = async () => {
    const t = telefono.trim();
    if (!t || enviando) return;
    recordarTelefono(t);
    setEnviando(true);
    setResultado(null);
    const r = await enviarWhatsAppPrueba(t, nombre.trim() || undefined);
    if (!montado.current) return;
    setEnviando(false);
    setResultado(r.ok ? { ok: true, ...(r.nota ? { nota: r.nota } : {}) } : { ok: false, error: r.error });
  };

  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(evento) => {
          evento.preventDefault();
          void enviar();
        }}
      >
        <div className="flex w-[200px] flex-col gap-1.5 max-lg:w-full">
          <label htmlFor={`${id}-movil`} className={ESTILOS_TOQUE.etiqueta}>
            O teu telemóvel
          </label>
          <input
            id={`${id}-movil`}
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            value={telefono}
            onChange={(evento) => setTelefono(evento.target.value)}
            placeholder="612 345 678"
            className={`${ESTILOS_TOQUE.campo} tabular-nums`}
          />
        </div>
        <div className="flex w-[200px] flex-col gap-1.5 max-lg:w-full">
          <label htmlFor={`${id}-nombre`} className={ESTILOS_TOQUE.etiqueta}>
            O teu nome (opcional)
          </label>
          <input
            id={`${id}-nombre`}
            type="text"
            autoComplete="given-name"
            value={nombre}
            maxLength={60}
            onChange={(evento) => setNombre(evento.target.value)}
            className={ESTILOS_TOQUE.campo}
          />
        </div>
        <button type="submit" disabled={!telefono.trim() || enviando} className={ESTILOS_TOQUE.boton}>
          {enviando ? "A enviar…" : "Enviar"}
        </button>
      </form>
      {resultado?.ok === true && (
        <div aria-live="polite" className="flex flex-col gap-1">
          <Estado
            texto={conBoton ? "Enviado. Vê o teu telemóvel." : "Enviado. Vê o teu telemóvel: é o primeiro WhatsApp que um cliente recebe."}
            tono="ok"
            className="text-tinta"
          />
          {resultado.nota && <p className="pl-4 text-[13px] leading-[18px] text-secundario">{resultado.nota}</p>}
        </div>
      )}
      {resultado?.ok === false && (
        <p role="alert" className={ESTILOS_TOQUE.error}>
          {resultado.error}
        </p>
      )}
      <div className="flex flex-col gap-0.5">
        <p className={ESTILOS_TOQUE.ayuda}>Não cria nenhum cliente. Se responderes, o teu assistente responde-te como a um cliente novo do WhatsApp.</p>
        <p className={ESTILOS_TOQUE.ayuda}>A Meta pode cobrar cada mensagem aprovada que envias, conforme o país.</p>
      </div>
    </div>
  );
}

const TONO_FILA: Record<EstadoFila, Tono> = { ok: "ok", atencion: "atencion", error: "error" };

/** Una conexión: su punto, su nombre, su detalle y su arreglo. */
function Fila(p: { fila: FilaConexion; comprobar: (forzar?: boolean) => Promise<void>; prueba?: boolean }): JSX.Element {
  const { fila } = p;
  const prueba = !!p.prueba && fila.id === "whatsapp";
  const { abrir } = usePuesta();
  const [arreglando, setArreglando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accion = fila.accion;

  const hacer = async () => {
    if (!accion) return;
    if (accion.arreglar) {
      setArreglando(true);
      setError(null);
      const r = await arreglar(accion.arreglar);
      if ("error" in r) setError(r.error);
      await p.comprobar(true);
      setArreglando(false);
      return;
    }
    if (accion.paso) abrir(accion.paso);
  };

  return (
    <li className="flex items-start gap-3 py-3.5">
      <span aria-hidden className={`mt-[7px] size-2 shrink-0 rounded-full ${PUNTO[TONO_FILA[fila.estado]]}`} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-[14px] leading-5 font-medium text-tinta">
          {traducirServidor(fila.nombre)}
          <span className="sr-only">{fila.estado === "ok" ? ": funciona" : fila.estado === "atencion" ? ": é a tua vez" : ": falha"}</span>
        </p>
        <p className={`text-[13px] leading-[18px] [overflow-wrap:anywhere] ${prueba ? "font-medium text-atencion-texto" : "text-secundario"}`}>{traducirServidor(fila.detalle)}</p>
        {prueba && <AccionesModoPrueba vinculado={fila.estado !== "error"} comprobar={p.comprobar} />}
        {error && (
          <p role="alert" className={`${ESTILOS_TOQUE.error} mt-1`}>
            {error}
          </p>
        )}
      </div>
      {accion && (accion.arreglar || accion.paso) && (
        <button type="button" onClick={() => void hacer()} disabled={arreglando} aria-label={`${accion.texto}: ${fila.nombre}`} className={`${ESTILOS_TOQUE.botonSecundario} h-8 px-3 text-[13px]`}>
          {arreglando ? "A corrigir…" : accion.texto}
        </button>
      )}
    </li>
  );
}

function FilaNumeroDePrueba(): JSX.Element {
  const { abrir } = usePuesta();
  const texto =
    "Número de teste da Meta: só escreve aos 5 telemóveis da lista dela. Para clientes reais precisas do teu número, de um método de pagamento e da app em modo Live";
  return (
    <div className="flex items-start gap-3 rounded-[10px] border border-atencion/30 bg-atencion/10 px-3.5 py-3">
      <span aria-hidden className="mt-[7px] size-2 shrink-0 rounded-full bg-atencion" />
      <p className="flex-1 text-[13px] leading-5 text-tinta">{texto}</p>
      <button
        type="button"
        onClick={() => abrir("whatsapp")}
        aria-label={`${texto} →`}
        className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-atencion-texto transition-colors duration-200 ease-out hover:bg-atencion/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tinta"
      >
        <ArrowRight aria-hidden className="size-4" strokeWidth={2} />
      </button>
    </div>
  );
}

function MensajesAprobados(): JSX.Element {
  const conBoton = useNegocio().cfg.web.entrada === "whatsapp";
  const [todas, setPlantillas] = useState<EstadoPlantilla[] | null>(null);
  // La bienvenida solo la usa el formulario: con el botón de WhatsApp el cliente escribe primero.
  const plantillas = todas && conBoton ? todas.filter((p) => p.id !== "bienvenida") : todas;
  const [error, setError] = useState<string | null>(null);
  const montado = useRef(true);

  const leer = useCallback(async () => {
    const leidas = await leerPlantillas();
    if (montado.current) setPlantillas(leidas.filter((p) => p.id !== undefined));
  }, []);

  useEffect(() => {
    montado.current = true;
    void leer();
    const intervalo = setInterval(() => {
      if (document.visibilityState === "visible") void leer();
    }, RELEER_PLANTILLAS_MS);
    return () => {
      montado.current = false;
      clearInterval(intervalo);
    };
  }, [leer]);

  const crear = async (id: IdPlantillaApp) => {
    setError(null);
    const r = await crearPlantillas([id]);
    if (!montado.current) return;
    if ("error" in r) {
      setError(r.error);
      return;
    }
    const nuevas = r.filter((p) => p.id !== undefined);
    if (nuevas.length > 0) setPlantillas((actuales) => (actuales ?? []).map((p) => nuevas.find((n) => n.id === p.id) ?? p));
    setTimeout(() => void leer(), TRAS_CREAR_MS);
  };

  return (
    <section aria-labelledby="titulo-mensajes-aprobados" className="flex flex-col gap-1">
      <h3 id="titulo-mensajes-aprobados" className="text-[14px] leading-5 font-medium text-tinta">
        Mensagens aprovadas pelo WhatsApp
      </h3>
      {conBoton && (
        <p className={ESTILOS_TOQUE.ayuda}>Não são precisas para começar: os teus clientes escrevem-te e o teu assistente responde-lhes.</p>
      )}
      {plantillas === null ? (
        <p className={`${ESTILOS_TOQUE.ayuda} py-3`}>A verificar…</p>
      ) : plantillas.length === 0 ? (
        <p className="py-3">
          <Estado texto="Liga primeiro o teu WhatsApp" tono="gris" />
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-linea">
          {plantillas.map((p) => (
            <li key={p.id} className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 max-lg:flex-col max-lg:items-start">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[14px] leading-5 text-tinta">{NOMBRES_PLANTILLA[p.id as IdPlantillaApp] ?? p.nombre}</span>
                <span className="font-mono text-[12px] leading-4 text-secundario">{p.nombre}</span>
                {p.id !== undefined && PARA_QUE[p.id] && <span className="max-w-[440px] text-[12px] leading-4 text-secundario">{PARA_QUE[p.id]}</span>}
              </div>
              <EstadoDeMensaje plantilla={p} crear={() => crear(p.id as IdPlantillaApp)} />
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className={ESTILOS_TOQUE.error}>
          {error}
        </p>
      )}
    </section>
  );
}

/** «Desvincular» y «Pasar a WhatsApp oficial», debajo de la fila de WhatsApp en modo prueba. */
function AccionesModoPrueba(p: { vinculado: boolean; comprobar: (forzar?: boolean) => Promise<void> }): JSX.Element {
  const { abrir } = usePuesta();
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {p.vinculado && (
        <button type="button" onClick={() => desvincular(() => void p.comprobar(true))} className={`${ESTILOS_TOQUE.botonSecundario} h-8 px-3 text-[13px]`}>
          Desvincular
        </button>
      )}
      <button type="button" onClick={() => pasarAOficial(() => abrir("whatsapp"))} className={`${ESTILOS_TOQUE.botonSecundario} h-8 px-3 text-[13px]`}>
        Passar para o WhatsApp oficial
      </button>
    </div>
  );
}

/** La lista de números permitidos del modo prueba, en Ajustes. */
function PermitidosModoPrueba(): JSX.Element | null {
  const { estado, poner } = useModoPrueba(false);
  const { prefijo } = useNegocio();
  if (!estado?.activo) return null;
  return (
    <section className="flex flex-col gap-3 border-t border-linea pt-5">
      <ListaPermitidos estado={estado} prefijo={prefijo} poner={poner} titulo={false} />
    </section>
  );
}

function NoDisponible(p: { titulo: string; id: string }): JSX.Element {
  return (
    <section aria-labelledby={p.id} className="flex flex-col gap-2 border-t border-linea pt-5">
      <h3 id={p.id} className="text-[14px] leading-5 font-medium text-tinta">
        {p.titulo}
      </h3>
      <Estado texto={NO_DISPONIBLE_EN_PRUEBA} tono="gris" />
    </section>
  );
}

export function Conexiones(): JSX.Element {
  const { estado, comprobar } = useConexiones();
  const prueba = useEstado()?.modoWhatsApp === "prueba";
  const [ahora, setAhora] = useState(() => Date.now());
  const [esperar, setEsperar] = useState(false);
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (estado === null) void comprobar();
    // Solo al montar: luego lo mantiene al día ProveedorSistema.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // «Comprobado hace …» se mueve con el reloj.
  useEffect(() => {
    setAhora(Date.now());
    const intervalo = setInterval(() => setAhora(Date.now()), 15_000);
    return () => clearInterval(intervalo);
  }, [estado?.comprobadoEn]);

  useEffect(
    () => () => {
      if (temporizador.current !== null) clearTimeout(temporizador.current);
    },
    [],
  );

  const volverAComprobar = async () => {
    setEsperar(true);
    temporizador.current = setTimeout(() => setEsperar(false), ESPERA_COMPROBAR_MS);
    await comprobar(true);
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col">
        <div className="flex items-center justify-between gap-4 border-b border-linea pb-2.5">
          <p className="text-[13px] leading-[18px] text-secundario" aria-live="polite">
            {estado ? `Verificado ${hace(estado.comprobadoEn, ahora)}` : "A verificar…"}
          </p>
          <button type="button" onClick={() => void volverAComprobar()} disabled={esperar || estado === null} className={`${ESTILOS_TOQUE.botonTexto} text-[13px] leading-[18px]`}>
            <RotateCw aria-hidden className="size-3.5" strokeWidth={2} />
            Verificar outra vez
          </button>
        </div>
        {estado === null ? <FilasCargando /> : <ListaFilas estado={estado} comprobar={comprobar} prueba={prueba} />}
      </div>

      {prueba ? (
        <>
          <PermitidosModoPrueba />
          <NoDisponible id="titulo-mensajes-aprobados" titulo="Mensagens aprovadas pelo WhatsApp" />
          <NoDisponible id="titulo-whatsapp-prueba" titulo="Enviar-me um WhatsApp de teste" />
        </>
      ) : (
        <>
          {estado?.numeroDePrueba && <FilaNumeroDePrueba />}

          <MensajesAprobados />

          <Coexistencia />

          <section aria-labelledby="titulo-whatsapp-prueba" className="flex flex-col gap-3 border-t border-linea pt-5">
            <h3 id="titulo-whatsapp-prueba" className="text-[14px] leading-5 font-medium text-tinta">
              Enviar-me um WhatsApp de teste
            </h3>
            <PruebaWhatsApp />
          </section>
        </>
      )}
    </div>
  );
}

function ListaFilas(p: { estado: EstadoConexiones; comprobar: (forzar?: boolean) => Promise<void>; prueba: boolean }): JSX.Element {
  return (
    <ul className="flex flex-col divide-y divide-linea">
      {p.estado.filas.map((fila) => (
        <Fila key={fila.id} fila={fila} comprobar={p.comprobar} prueba={p.prueba} />
      ))}
    </ul>
  );
}

/** Mientras llega la primera comprobación: las cuatro filas en gris, con su altura, para que nada salte. */
function FilasCargando(): JSX.Element {
  return (
    <ul aria-hidden className="flex flex-col divide-y divide-linea">
      {[0, 1, 2, 3].map((n) => (
        <li key={n} className="flex items-start gap-3 py-3.5">
          <span className="mt-[7px] size-2 shrink-0 rounded-full bg-linea" />
          <div className="flex flex-1 flex-col gap-1.5 pt-0.5">
            <span className="h-3.5 w-40 rounded-full bg-linea/70" />
            <span className="h-3 w-64 rounded-full bg-linea/50" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Coexistencia: o mesmo número na app WhatsApp Business do telemóvel e na API oficial. */
function Coexistencia(): JSX.Element {
  const [dados, setDados] = useState<{
    ignorarContactos: boolean;
    contactos: number;
    numeroNegocio: string | null;
    webhook?: { url: string; token: string };
  } | null>(null);
  const [copiado, setCopiado] = useState("");
  const [aviso, setAviso] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const carregar = async () => {
    const r = await fetch("/api/coexistencia", { cache: "no-store" }).then((x) => x.json()).catch(() => null);
    if (r?.ok) setDados(r);
  };
  useEffect(() => {
    void carregar();
  }, []);

  const copiar = async (texto: string, qual: string) => {
    await navigator.clipboard.writeText(texto).catch(() => undefined);
    setCopiado(qual);
    setTimeout(() => setCopiado(""), 2000);
  };

  const renovar = async () => {
    if (!window.confirm("Gerar um endereço novo? O antigo deixa de funcionar e tens de pôr o novo no Dualhook.")) return;
    setOcupado(true);
    const r = await fetch("/api/coexistencia", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ renovarSecreto: true }) })
      .then((x) => x.json())
      .catch(() => null);
    setOcupado(false);
    if (r?.ok) setDados(r);
  };

  const mudar = async (ignorarContactos: boolean) => {
    setOcupado(true);
    const r = await fetch("/api/coexistencia", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ignorarContactos }) })
      .then((x) => x.json())
      .catch(() => null);
    setOcupado(false);
    if (r?.ok) setDados(r);
  };

  const sincronizar = async () => {
    setOcupado(true);
    setAviso("");
    const r = await fetch("/api/coexistencia", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
      .then((x) => x.json())
      .catch(() => null);
    setOcupado(false);
    setAviso(r?.ok ? "Pedido feito. Os contactos chegam nos próximos minutos." : (r?.error ?? "Não foi possível pedir os contactos"));
    if (r?.ok) setTimeout(() => void carregar(), 60_000);
  };

  return (
    <section aria-labelledby="titulo-coexistencia" className="flex flex-col gap-3 border-t border-linea pt-5">
      <h3 id="titulo-coexistencia" className="text-[14px] leading-5 font-medium text-tinta">
        WhatsApp do telemóvel e API oficial (coexistência)
      </h3>
      <p className="text-[13px] leading-[18px] text-secundario">
        O que escreveres a um cliente pela app do telemóvel aparece na conversa dele aqui, e o assistente deixa de lhe responder: passas a ser tu. Para
        o devolver ao assistente, usa «Devolver ao teu assistente» na ficha.
      </p>
      {dados?.webhook && (
        <div className="flex flex-col gap-2 rounded-[10px] border border-linea bg-fondo px-3 py-3">
          <p className="text-[13px] leading-[18px] font-medium text-tinta">Para o parceiro da coexistência (Dualhook)</p>
          <p className="text-[13px] leading-[18px] text-secundario">
            No painel do Dualhook, antes de ligares o número, cola este endereço e este token. É um endereço secreto: não o partilhes com mais ninguém.
          </p>
          {(
            [
              ["Endereço do webhook (Callback URL)", dados.webhook.url, "url"],
              ["Token de verificação (Verify token)", dados.webhook.token, "token"],
            ] as const
          ).map(([rotulo, valor, qual]) => (
            <div key={qual} className="flex flex-col gap-1">
              <span className="text-[12px] text-secundario">{rotulo}</span>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-[6px] border border-linea bg-white px-2 py-1.5 text-[12px]">{valor}</code>
                <button type="button" onClick={() => void copiar(valor, qual)} className={`${ESTILOS_TOQUE.botonSecundario} h-8 px-3 text-[13px]`}>
                  {copiado === qual ? "Copiado" : "Copiar"}
                </button>
              </div>
            </div>
          ))}
          <button type="button" onClick={() => void renovar()} disabled={ocupado} className={`${ESTILOS_TOQUE.botonTexto} self-start text-[13px]`}>
            Gerar um endereço novo
          </button>
        </div>
      )}
      <label className="flex items-start gap-2 text-[14px] leading-5">
        <input type="checkbox" className="mt-1" checked={dados?.ignorarContactos ?? true} disabled={!dados || ocupado} onChange={(e) => void mudar(e.target.checked)} />
        <span>
          Contactos guardados no telemóvel (família, amigos, fornecedores): o assistente não lhes responde sem a tua autorização. Recebes um aviso e decides na conversa se ele responde ou se respondes tu.
          <span className="block text-[13px] text-secundario">
            {dados ? `${dados.contactos} contactos do telemóvel recebidos.` : "A carregar…"}
            {dados?.numeroNegocio ? ` Número do negócio: +${dados.numeroNegocio}.` : ""}
          </span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void sincronizar()} disabled={ocupado} className={`${ESTILOS_TOQUE.botonSecundario} h-9 px-3 text-[13px]`}>
          Pedir os contactos do telemóvel à Meta
        </button>
        <span className="text-[13px] text-secundario">Só funciona nas 24 h seguintes a ligares o número.</span>
      </div>
      {aviso && <p className="text-[13px] text-secundario" role="status">{aviso}</p>}
    </section>
  );
}
