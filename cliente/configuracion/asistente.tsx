"use client";

import { useEffect, useId, useRef, useState, type JSX } from "react";
import type { EstadoPlantilla } from "@/lib/api-tipos";
import { LIMITES } from "@/lib/configuracion";
import { formatoTelefono } from "@/lib/regional";
import type { Bd } from "@/lib/tipos";
import { cambiarAsistente, enviarAvisoPrueba } from "../api-sistema";
import { ChatDePrueba } from "../chat-de-prueba";
import { confirmar } from "../confirmaciones";
import { useModoPrueba } from "../modo-prueba";
import { useEstado } from "../sistema";
import { guardarInformacion } from "./api";
import { guardarCampo } from "./guardar";
import {
  AREA,
  Ayuda,
  BOTON,
  BOTON_PRINCIPAL,
  CampoTexto,
  ErrorCampo,
  EstadoGuardado,
  Fila,
  Interruptor,
  LineaAtencion,
  Segmentado,
  cifra,
  useGuardado,
} from "./controles";
import type { PropsBloque } from "./negocio";

// Bloque 2 · «Tu asistente»: si contesta, lo que tiene que saber, el trato, el móvil de los avisos y
// el chat de prueba.

export function BloqueAsistente(
  p: PropsBloque & {
    bd: Bd;
    plantillas: EstadoPlantilla[] | null;
    releerPlantillas: () => Promise<void>;
    /** Lo que deja «Avanzado» al guardar las instrucciones completas: se pinta sin esperar a la recarga. */
    informacionNueva: { texto: string; vez: number } | null;
  },
): JSX.Element {
  return (
    <>
      <Contesta {...p} />
      <Automaticas {...p} />
      <Recepcionista {...p} />
      <Informacion {...p} />
      <Trato {...p} />
      <Avisos {...p} />
      <div className="py-4">
        <span className="text-[14px] leading-5 font-medium">Testar o teu assistente</span>
        <div className="mt-2.5">
          <ChatDePrueba />
        </div>
      </div>
    </>
  );
}

// ─── Contesta a los clientes ──────────────────────────────────────────────────────────────────────

function Contesta({ bd, datos, refrescar }: PropsBloque & { bd: Bd }): JSX.Element {
  const idEtiqueta = useId();
  const idAyuda = useId();
  const g = useGuardado();
  const real = bd.configuracion?.sistema.asistente.activo ?? datos.activa.sistema.asistente.activo;
  const [activo, setActivo] = useState(real);
  const enCurso = useRef(false);
  useEffect(() => {
    if (!enCurso.current) setActivo(real);
  }, [real]);

  return (
    <Fila etiqueta="Responde aos clientes" idEtiqueta={idEtiqueta} ayuda="Se o desligares, as mensagens ficam guardadas e respondes tu" idAyuda={idAyuda} g={g} en="linea">
      <Interruptor
        marcado={activo}
        idEtiqueta={idEtiqueta}
        describe={[idAyuda, g.error ? g.idError : ""].filter(Boolean).join(" ")}
        desactivado={g.estado === "guardando"}
        cambiar={async (v) => {
          const antes = activo;
          setActivo(v);
          enCurso.current = true;
          const bien = await g.ejecutar(async () => {
            const r = await cambiarAsistente(v);
            return r.ok ? { ok: true } : { ok: false, error: r.error };
          });
          enCurso.current = false;
          if (!bien) setActivo(antes);
          else void refrescar();
        }}
      />
    </Fila>
  );
}


// ─── Mensagens automáticas: follow-up e lembrete de entrega ────────────────────────────────────

function InterruptorAutomatica({
  etiqueta,
  ajuda,
  campo,
  datos,
  recargar,
}: PropsBloque & { etiqueta: string; ajuda: string; campo: "followup" | "lembrete" }): JSX.Element {
  const idEtiqueta = useId();
  const idAyuda = useId();
  const g = useGuardado();
  const real = datos.activa.sistema.automaticas[campo];
  const [activo, setActivo] = useState(real);
  const enCurso = useRef(false);
  useEffect(() => {
    if (!enCurso.current) setActivo(real);
  }, [real]);

  return (
    <Fila etiqueta={etiqueta} idEtiqueta={idEtiqueta} ayuda={ajuda} idAyuda={idAyuda} g={g} en="linea">
      <Interruptor
        marcado={activo}
        idEtiqueta={idEtiqueta}
        describe={[idAyuda, g.error ? g.idError : ""].filter(Boolean).join(" ")}
        desactivado={g.estado === "guardando"}
        cambiar={async (v) => {
          const antes = activo;
          setActivo(v);
          enCurso.current = true;
          const bien = await g.ejecutar(() => guardarCampo(`sistema.automaticas.${campo}`, v));
          enCurso.current = false;
          if (!bien) setActivo(antes);
          else void recargar();
        }}
      />
    </Fila>
  );
}

function Automaticas(p: PropsBloque): JSX.Element {
  return (
    <>
      <InterruptorAutomatica
        {...p}
        campo="followup"
        etiqueta="Follow-up automático"
        ajuda="Um toque a quem recebeu o preço e calou-se, cerca de 3 h antes de fechar a janela de 24 h do WhatsApp (seg–sáb 09:00–17:00). Fora da janela, só com a mensagem «Retomar a conversa» aprovada na Meta."
      />
      <InterruptorAutomatica
        {...p}
        campo="lembrete"
        etiqueta="Lembrete de entrega"
        ajuda="No dia da entrega, cerca de 2 h antes da hora marcada, a confirmar produto, local e valor. Se o cliente confirmar, fica registado no cartão; se quiser mudar, a conversa passa para ti."
      />
    </>
  );
}


// ─── Recepcionista telefónica IA (GPT-Live SIP) ───────────────────────────────────────────────────

interface ChamadaPainel {
  sessaoId: string;
  chamador: string | null;
  estado: string;
  motivo: string | null;
  resumo: string | null;
  entregaId: string | null;
  duracaoSeg: number;
  iniciadoEm: number;
}

const ESTADOS_CHAMADA: Record<string, string> = {
  recebida: "Recebida",
  recusada: "Recusada",
  em_curso: "Em curso",
  terminada: "Terminada",
  passou_a_pessoa: "Passou a pessoa",
  falhou: "Falhou",
};

function CampoMinutos({ etiqueta, ajuda, campo, max, datos, recargar }: PropsBloque & { etiqueta: string; ajuda: string; campo: "minutosMes" | "minutosChamada"; max: number }): JSX.Element {
  const id = useId();
  const idAjuda = useId();
  const g = useGuardado();
  const real = datos.activa.sistema.recepcionista[campo];
  return (
    <Fila etiqueta={etiqueta} para={id} ayuda={ajuda} idAyuda={idAjuda} g={g} en="linea">
      <div className="w-24">
        <CampoTexto
          id={id}
          valor={String(real)}
          inputMode="numeric"
          max={5}
          idAyuda={idAjuda}
          g={g}
          guardar={async (texto) => {
            const n = Number(texto.trim());
            if (!Number.isInteger(n) || n < 1 || n > max) {
              g.fallar(`Entre 1 e ${max} minutos`);
              return false;
            }
            const bien = await g.ejecutar(() => guardarCampo(`sistema.recepcionista.${campo}`, n));
            if (bien) void recargar();
            return bien;
          }}
        />
      </div>
    </Fila>
  );
}

function Recepcionista(p: PropsBloque): JSX.Element {
  const idEtiqueta = useId();
  const idAjuda = useId();
  const g = useGuardado();
  const real = p.datos.activa.sistema.recepcionista.activa;
  const [activa, setActiva] = useState(real);
  const enCurso = useRef(false);
  const [chamadas, setChamadas] = useState<ChamadaPainel[] | null>(null);
  const [minutosMes, setMinutosMes] = useState<number | null>(null);
  useEffect(() => {
    if (!enCurso.current) setActiva(real);
  }, [real]);
  useEffect(() => {
    let vivo = true;
    fetch("/api/recepcionista", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { chamadas?: ChamadaPainel[]; minutosUsadosMes?: number }) => {
        if (!vivo) return;
        setChamadas(Array.isArray(d.chamadas) ? d.chamadas : []);
        setMinutosMes(typeof d.minutosUsadosMes === "number" ? d.minutosUsadosMes : null);
      })
      .catch(() => {
        if (vivo) setChamadas([]);
      });
    return () => {
      vivo = false;
    };
  }, []);
  const teto = p.datos.activa.sistema.recepcionista.minutosMes;
  return (
    <>
      <Fila
        etiqueta="Recepcionista telefónica IA"
        idEtiqueta={idEtiqueta}
        ayuda="Atende só as chamadas encaminhadas quando não atendes, em português, e marca entregas no CRM. Desligada, nenhuma chamada é atendida pela IA. Precisa de encaminhamento na Africell, número SIP e chave própria no servidor (ver docs/recepcionista-telefonica.md)."
        idAyuda={idAjuda}
        g={g}
        en="linea"
      >
        <Interruptor
          marcado={activa}
          idEtiqueta={idEtiqueta}
          describe={[idAjuda, g.error ? g.idError : ""].filter(Boolean).join(" ")}
          desactivado={g.estado === "guardando"}
          cambiar={async (v) => {
            const antes = activa;
            setActiva(v);
            enCurso.current = true;
            const bien = await g.ejecutar(() => guardarCampo("sistema.recepcionista.activa", v));
            enCurso.current = false;
            if (!bien) setActiva(antes);
            else void p.recargar();
          }}
        />
      </Fila>
      <CampoMinutos
        {...p}
        campo="minutosMes"
        max={10000}
        etiqueta="Teto de minutos por mês"
        ajuda={minutosMes === null ? "Ao atingir o teto, as chamadas novas são recusadas e recebes um aviso." : `Este mês: ${minutosMes} de ${teto} minutos usados. Ao atingir o teto, as chamadas novas são recusadas e recebes um aviso.`}
      />
      <CampoMinutos
        {...p}
        campo="minutosChamada"
        max={30}
        etiqueta="Duração máxima por chamada (minutos)"
        ajuda="Passado este tempo, a chamada é desligada automaticamente."
      />
      <div className="py-4">
        <span className="text-[14px] leading-5 font-medium">Últimas chamadas da recepcionista</span>
        {chamadas === null ? (
          <p className="mt-2 text-[13px] leading-[18px] text-secundario">A carregar…</p>
        ) : chamadas.length === 0 ? (
          <p className="mt-2 text-[13px] leading-[18px] text-secundario">Ainda nenhuma chamada registada.</p>
        ) : (
          <ul className="mt-2 divide-y divide-linea">
            {chamadas.slice(0, 10).map((c) => (
              <li key={c.sessaoId} className="py-2 text-[13px] leading-[18px]">
                <span className="font-medium">{c.chamador ? `+${c.chamador}` : "Número desconhecido"}</span>
                {" · "}
                {ESTADOS_CHAMADA[c.estado] ?? c.estado}
                {c.duracaoSeg > 0 ? ` · ${Math.ceil(c.duracaoSeg / 60)} min` : ""}
                {" · "}
                {new Date(c.iniciadoEm).toLocaleString("pt-PT")}
                {c.entregaId ? " · entrega marcada" : ""}
                {c.motivo ? <span className="block text-secundario">{c.motivo}</span> : null}
                {c.resumo ? <span className="block text-secundario">{c.resumo}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

// ─── Lo que tiene que saber de tu negocio ─────────────────────────────────────────────────────────

function Informacion({ datos, recargar, informacionNueva }: PropsBloque & { informacionNueva: { texto: string; vez: number } | null }): JSX.Element {
  const id = useId();
  const idContador = useId();
  const g = useGuardado();
  const [texto, setTexto] = useState(datos.prompt.informacion);
  const base = useRef(datos.prompt.informacion);
  const [conflicto, setConflicto] = useState(false);

  // Una recarga trae otro texto: se pinta si no hay nada sin guardar.
  useEffect(() => {
    const nuevo = datos.prompt.informacion;
    if (nuevo === base.current) return;
    const sinGuardar = texto !== base.current;
    base.current = nuevo;
    if (!sinGuardar) setTexto(nuevo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datos.prompt.informacion]);

  // Se acaban de guardar las instrucciones completas: su sección manda.
  useEffect(() => {
    if (!informacionNueva) return;
    base.current = informacionNueva.texto;
    setTexto(informacionNueva.texto);
    setConflicto(false);
    g.limpiar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [informacionNueva?.vez]);

  const cambiado = texto !== base.current;
  const largo = texto.length;

  const guardar = async () => {
    setConflicto(false);
    const enviado = texto;
    const bien = await g.ejecutar(async () => {
      const r = await guardarInformacion(enviado, datos.prompt.hash);
      if (!r.ok && r.conflicto) setConflicto(true);
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    });
    if (bien) {
      base.current = enviado;
      void recargar();
    }
  };

  // «Recargar» tras un conflicto: se deja lo escrito y se pinta lo que hay ahora en el servidor.
  const soltar = useRef(false);
  useEffect(() => {
    if (!soltar.current) return;
    soltar.current = false;
    base.current = datos.prompt.informacion;
    setTexto(datos.prompt.informacion);
  }, [datos]);
  const recargarYSoltar = async () => {
    setConflicto(false);
    g.limpiar();
    soltar.current = true;
    await recargar();
  };

  return (
    <div className="py-4">
      <div className="flex items-center justify-between gap-4">
        <label htmlFor={id} className="text-[14px] leading-5 font-medium">
          O que tem de saber do teu negócio
        </label>
        <EstadoGuardado g={g} />
      </div>
      <textarea
        id={id}
        value={texto}
        rows={5}
        maxLength={LIMITES.informacion}
        placeholder="Preços, horário, morada, o que fazes e o que não fazes…"
        aria-describedby={[idContador, g.error ? g.idError : ""].filter(Boolean).join(" ")}
        aria-invalid={g.error ? true : undefined}
        onChange={(e) => setTexto(e.target.value)}
        className={`${AREA} mt-2 min-h-[132px] resize-y`}
      />
      <div className="mt-2 flex items-center justify-between gap-4 max-lg:flex-wrap max-lg:gap-y-2">
        <span id={idContador} className={`text-[12px] leading-4 tabular-nums ${largo > LIMITES.informacion * 0.9 ? "text-atencion-texto" : "text-secundario"}`}>
          {cifra(largo)} / {cifra(LIMITES.informacion)}
        </span>
        <div className="flex items-center gap-2 max-lg:flex-wrap">
          {conflicto && (
            <button type="button" onClick={() => void recargarYSoltar()} className={BOTON}>
              Recarregar
            </button>
          )}
          <button type="button" onClick={() => void guardar()} disabled={!cambiado || g.estado === "guardando"} className={BOTON_PRINCIPAL}>
            Guardar
          </button>
        </div>
      </div>
      <ErrorCampo id={g.idError} error={g.error} />
    </div>
  );
}

// ─── Trato ────────────────────────────────────────────────────────────────────────────────────────

function Trato({ datos, recargar }: PropsBloque): JSX.Element {
  const idEtiqueta = useId();
  const g = useGuardado();
  const guardado = datos.activa.agente.trato;
  const [trato, setTrato] = useState<"tu" | "usted">(guardado);
  const enCurso = useRef(false);
  useEffect(() => {
    if (!enCurso.current) setTrato(guardado);
  }, [guardado]);

  return (
    <Fila etiqueta="Trata os clientes por:" idEtiqueta={idEtiqueta} g={g} en="linea">
      <Segmentado
        opciones={[
          { valor: "tu", texto: "tu" },
          { valor: "usted", texto: "você" },
        ]}
        valor={trato}
        idEtiqueta={idEtiqueta}
        describe={g.error ? g.idError : undefined}
        cambiar={async (v) => {
          const antes = trato;
          setTrato(v);
          enCurso.current = true;
          const bien = await g.ejecutar(() => guardarCampo("agente.trato", v));
          enCurso.current = false;
          if (!bien) setTrato(antes);
          else void recargar();
        }}
      />
    </Fila>
  );
}

// ─── El móvil de los avisos ───────────────────────────────────────────────────────────────────────

/** En el modo prueba el aviso es un mensaje normal desde el móvil vinculado, y solo a un número de la lista. */
function AvisoEnModoPrueba(p: { guardado: string | null }): JSX.Element | null {
  const { estado, releer } = useModoPrueba(false);
  useEffect(() => {
    void releer();
  }, [p.guardado, releer]);
  if (!estado) return null;
  if (estado.avisoPermitido === false) {
    return <LineaAtencion className="mt-3">Modo de teste: este telemóvel não está na lista de números permitidos, por isso os avisos não lhe chegam. Adiciona-o em Definições → Ligações.</LineaAtencion>;
  }
  if (estado.avisoPermitido === true) {
    return <LineaAtencion className="mt-3">Modo de teste: o aviso chega-te como uma mensagem normal do telemóvel de teste</LineaAtencion>;
  }
  return null;
}

function Avisos({ datos, recargar, plantillas, releerPlantillas }: PropsBloque & { plantillas: EstadoPlantilla[] | null; releerPlantillas: () => Promise<void> }): JSX.Element {
  const id = useId();
  const idAyuda = useId();
  const g = useGuardado();
  const gPrueba = useGuardado();
  const [probando, setProbando] = useState(false);
  const guardado = datos.guardada.sistema.avisos?.comercial?.telefono;
  const prefijo = datos.activa.regional.prefijo;
  // Se enseña como lo lee una persona («+34 612 345 678»); el servidor lo guarda normalizado.
  const valor = typeof guardado === "string" && guardado !== "" ? formatoTelefono(guardado, prefijo) : "";
  const sinGuardar = guardado === null || guardado === undefined;
  const aviso = plantillas?.find((e) => e.id === "aviso");
  const prueba = useEstado()?.modoWhatsApp === "prueba";
  const sinAprobar = !prueba && !!aviso && aviso.estado !== "APROBADA" && aviso.estado !== "SIN_CLAVES";

  const probar = async () => {
    setProbando(true);
    gPrueba.limpiar();
    const error = await enviarAvisoPrueba();
    setProbando(false);
    if (error === null) confirmar("Aviso enviado: vê no teu telemóvel");
    else gPrueba.fallar(error);
    void releerPlantillas();
  };

  return (
    <Fila
      etiqueta="Quando for a tua vez, avisa-me pelo WhatsApp para:"
      para={id}
      g={g}
      extra={
        <>
          <div className="mt-3 flex items-center gap-3 max-lg:flex-wrap">
            <button type="button" onClick={() => void probar()} disabled={probando} aria-describedby={gPrueba.error ? gPrueba.idError : undefined} className={BOTON}>
              {probando ? "A enviar…" : "Enviar-me um aviso de teste"}
            </button>
          </div>
          <ErrorCampo id={gPrueba.idError} error={gPrueba.error} />
          {sinAprobar && <LineaAtencion className="mt-3">Para os avisos te chegarem, escreve «olá» ao número do negócio uma vez por dia</LineaAtencion>}
          {prueba && <AvisoEnModoPrueba guardado={guardado ?? null} />}
        </>
      }
    >
      <CampoTexto
        id={id}
        idAyuda={sinGuardar ? idAyuda : undefined}
        valor={valor}
        g={g}
        tipo="tel"
        inputMode="tel"
        placeholder={prefijo === "34" ? "+34 612 345 678" : `+${prefijo} …`}
        className="max-w-[260px] tabular-nums max-lg:max-w-none"
        // Vacío sin nada guardado: se sigue usando el móvil de la instalación, si lo hay.
        ignorar={(t) => t.trim() === "" && sinGuardar}
        guardar={async (t) => {
          const limpio = t.trim();
          const bien = await g.ejecutar(() => guardarCampo("sistema.avisos.comercial.telefono", limpio));
          if (bien) {
            // El error de la prueba anterior («Pon antes tu móvil») ya no vale con el móvil nuevo.
            gPrueba.limpiar();
            void recargar();
          }
          return bien;
        }}
      />
      {sinGuardar && (
        <Ayuda id={idAyuda} className="mt-2">
          Se o deixares vazio, usa-se o telemóvel indicado na instalação, se houver.
        </Ayuda>
      )}
    </Fila>
  );
}
