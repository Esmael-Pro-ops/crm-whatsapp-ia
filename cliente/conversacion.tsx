"use client";

import { BellOff, ChevronDown, Contact, LoaderCircle, Paperclip, Pin, PinOff, PowerOff, Reply, SendHorizontal, ShoppingBag, Smile, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { esperaDecisaoContacto } from "@/lib/contacto-telemovel";
import { textoFuente, vinoDeLaWeb } from "@/lib/fuente";
import { textoVentana, ventana24h, volvioAEscribir } from "@/lib/hilo";
import { esEjemplo } from "@/lib/negocio";
import type { Lead } from "@/lib/tipos";
import { confirmar } from "./confirmaciones";
import { cerrarVisita, decidirContacto, desfaseServidor, enviarArquivoAoCliente, fixarConversa, permitirMensajes, responderAMano } from "./datos";
import { normalizarTexto } from "@/lib/entregas";
import { recarregarFixados, responderA, useFixados, useRascunho, useRespondendo } from "./fixados";
import { Ficha } from "./ficha";
import { Hilo } from "./hilo";
import { useNegocio } from "./negocio";
import { llevarloYo, PastillaEtapa } from "./pastilla-etapa";
import { Avatar } from "./piezas";
import { CajaRetomar } from "./retomar";

// La ficha de un cliente: la conversación primero (a la izquierda, ancha) y la ficha a la derecha.
// Se abre encima del panel como un diálogo; Escape la cierra (los menús y diálogos de dentro paran
// su propio Escape) y el tabulador no sale de ella. En el móvil (menos de 640 px) ocupa toda la
// pantalla: la cabecera arriba, la caja de escribir abajo y la ficha plegada bajo la conversación.

const LARGO_MAXIMO = 4_096;
const ALTO_MAXIMO_PX = 124;
const RELOJ_MS = 15_000;

const CON_EL_ASISTENTE = ["nuevo", "conversacion", "visita"];

const BOTON_SECUNDARIO =
  "inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-linea bg-white px-3.5 text-[13px] font-medium transition-colors duration-150 ease-out hover:bg-lienzo focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tinta disabled:cursor-wait";

const ESTRECHA = "(max-width: 639.98px)";

function suscribirAncho(aviso: () => void): () => void {
  const consulta = window.matchMedia(ESTRECHA);
  consulta.addEventListener("change", aviso);
  return () => consulta.removeEventListener("change", aviso);
}

/** Si la pantalla es de móvil (por debajo de 640 px, el `sm` de Tailwind). En el servidor, no. */
function usePantallaEstrecha(): boolean {
  return useSyncExternalStore(
    suscribirAncho,
    () => window.matchMedia(ESTRECHA).matches,
    () => false,
  );
}

/** La hora del servidor, cada 15 s: «hace 3 min», la ventana de 24 h y los 2 minutos sin contestar. */
function useReloj(activo: boolean): number {
  const [ahora, setAhora] = useState(() => Date.now() + desfaseServidor());
  useEffect(() => {
    if (!activo) return;
    setAhora(Date.now() + desfaseServidor());
    const intervalo = setInterval(() => setAhora(Date.now() + desfaseServidor()), RELOJ_MS);
    return () => clearInterval(intervalo);
  }, [activo]);
  return ahora;
}

// ---- Cabecera ----

function Chip({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className="inline-flex h-[18px] max-w-full shrink items-center gap-1 truncate rounded-[5px] bg-fondo px-1.5 text-[11px] leading-4 font-medium text-tinta/75">
      {children}
    </span>
  );
}

function Cabecera({ lead, idTitulo, cerrar, refrescar }: { lead: Lead; idTitulo: string; cerrar: () => void; refrescar: () => Promise<void> }) {
  const { cfg, formato } = useNegocio();
  const fecha = formato.corta(lead.creadoEn);
  const zona = lead.zona && cfg.vocabulario.zona !== null ? ` · ${lead.zona}` : "";
  const linea =
    lead.origen === "formulario"
      ? `Chegou pelo teu site · ${fecha}${zona}`
      : vinoDeLaWeb(lead)
        ? `Escreveu-te a partir do teu site · ${fecha}${zona}`
        : lead.origen === "whatsapp"
        ? `Escreveu-te pelo WhatsApp · ${fecha}${zona}`
        : lead.origen === "manual"
          ? `Adicionaste-o tu · ${fecha}`
          : `Exemplo · ${fecha}`;
  const ejemplo = esEjemplo(lead);
  const otroNegocio = lead.perfilId !== cfg.perfil.id && !ejemplo;
  const fixadaConversa = !!useFixados(lead.id).conversas[lead.id];

  return (
    <header className="flex items-start justify-between gap-4 border-b border-linea px-5 py-4 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-2 max-sm:gap-y-2.5 max-sm:px-4 max-sm:py-3">
      <div className="flex min-w-0 items-start gap-3">
        <Avatar nombre={lead.nombre} grande />
        <div className="min-w-0 pt-0.5">
          <h2 id={idTitulo} tabIndex={-1} className="line-clamp-2 text-[18px] leading-6 font-medium break-words outline-none">
            {lead.nombre}
          </h2>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="text-[13px] leading-[18px] text-secundario tabular-nums">{linea}</p>
            {lead.fuente?.landing && <Chip title={textoFuente(lead.fuente)}>{textoFuente(lead.fuente)}</Chip>}
            {ejemplo && <Chip>Exemplo</Chip>}
            {lead.silenciadoEn && (
              <Chip>
                <BellOff aria-hidden className="size-3" strokeWidth={2} />
                Não quer mensagens
              </Chip>
            )}
            {otroNegocio && <Chip title="É de outro tipo de negócio">{lead.perfilNombre}</Chip>}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 pt-1.5 max-sm:contents">
        <div className="max-sm:col-span-2 max-sm:row-start-2">
          <PastillaEtapa lead={lead} refrescar={refrescar} />
        </div>
        <div className="flex items-center gap-1 max-sm:col-start-2 max-sm:row-start-1 max-sm:-mt-1 max-sm:-mr-2">
          {!ejemplo && (
            <button
              type="button"
              onClick={async () => {
                await fixarConversa(lead.id, !fixadaConversa);
                await recarregarFixados();
              }}
              aria-label={fixadaConversa ? "Desafixar conversa" : "Fixar conversa"}
              title={fixadaConversa ? "Desafixar conversa" : "Fixar conversa"}
              aria-pressed={fixadaConversa}
              className={`flex size-8 cursor-pointer items-center justify-center rounded-[8px] transition-colors duration-150 ease-out hover:bg-lienzo hover:text-tinta max-sm:size-11 ${fixadaConversa ? "text-tinta" : "text-secundario"}`}
            >
              {fixadaConversa ? <PinOff className="size-[18px]" strokeWidth={1.75} /> : <Pin className="size-[18px]" strokeWidth={1.75} />}
            </button>
          )}
          <button
            type="button"
            onClick={cerrar}
            aria-label="Fechar"
            title="Fechar"
            className="flex size-8 cursor-pointer items-center justify-center rounded-[8px] text-secundario transition-colors duration-150 ease-out hover:bg-lienzo hover:text-tinta focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tinta max-sm:size-11"
          >
            <X className="size-[18px]" strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </header>
  );
}

// ---- Avisos encima del hilo ----

/** Un contacto del móvil ha escrito: el asistente no le contesta hasta que decides. */
function ContactoTelemovel({ lead, refrescar }: { lead: Lead; refrescar: () => Promise<void> }) {
  const [enviando, setEnviando] = useState<"sim" | "nao" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decidir = async (responder: boolean) => {
    setEnviando(responder ? "sim" : "nao");
    setError(null);
    const fallo = await decidirContacto(lead.id, responder);
    setEnviando(null);
    if (fallo) return setError(fallo);
    confirmar(responder ? "O assistente vai responder-lhe agora" : "Respondes tu a este contacto");
    await refrescar();
  };

  return (
    <div role="status" className="border-b border-linea bg-white px-5 py-3.5 text-[13px] leading-[18px]">
      <div className="flex gap-3">
        <Contact aria-hidden className="mt-px size-4 shrink-0 text-atencion-texto" strokeWidth={1.75} />
        <div className="min-w-0 flex-1">
          <p>
            <span className="font-medium">É um contacto guardado no teu telemóvel.</span>{" "}
            <span className="text-secundario">O assistente ainda não lhe respondeu. Queres que responda?</span>
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void decidir(true)}
              disabled={enviando !== null}
              className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-[8px] bg-tinta px-3.5 text-[13px] font-medium text-white transition-colors duration-150 ease-out hover:bg-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tinta disabled:cursor-wait"
            >
              {enviando === "sim" && <LoaderCircle aria-hidden className="size-4 animate-spin" strokeWidth={1.75} />}
              Sim, o assistente responde
            </button>
            <button type="button" onClick={() => void decidir(false)} disabled={enviando !== null} className={BOTON_SECUNDARIO}>
              {enviando === "nao" && <LoaderCircle aria-hidden className="size-4 animate-spin" strokeWidth={1.75} />}
              Não, respondo eu
            </button>
          </div>
          {error && (
            <p role="alert" className="mt-2 text-[12px] leading-4 text-error-texto">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function Silenciado({ lead }: { lead: Lead }) {
  const { formato } = useNegocio();
  const [preguntando, setPreguntando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const permitir = async () => {
    setEnviando(true);
    setError(null);
    const fallo = await permitirMensajes(lead.id);
    setEnviando(false);
    if (fallo) return setError(fallo);
    setPreguntando(false);
    confirmar("Pode-se voltar a escrever-lhe");
  };

  return (
    <div role="status" className="border-b border-linea bg-white px-5 py-3.5 text-[13px] leading-[18px]">
      <div className="flex gap-3">
        <BellOff aria-hidden className="mt-px size-4 shrink-0 text-secundario" strokeWidth={1.75} />
        <div className="min-w-0 flex-1">
          <p>
            <span className="font-medium">Pediu para não lhe escrevermos · {formato.corta(lead.silenciadoEn ?? 0)}.</span>{" "}
            <span className="text-secundario">
              O teu assistente não lhe responde e não se lhe pode escrever pelo WhatsApp. Se voltar a escrever algo mais do que um «obrigado», volta a ser atendido.
            </span>
          </p>
          {!esEjemplo(lead) &&
            (preguntando ? (
              <div className="mt-3 rounded-[10px] border border-linea bg-lienzo px-3.5 py-3">
                <p>Pediu-te para lhe voltarmos a escrever? Fá-lo só se to disse por telefone ou pessoalmente.</p>
                <div className="mt-2.5 flex justify-end gap-2">
                  <button type="button" onClick={() => setPreguntando(false)} className={BOTON_SECUNDARIO}>
                    Cancelar
                  </button>
                  <button
                    type="button"
                    autoFocus
                    onClick={() => void permitir()}
                    disabled={enviando}
                    className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-[8px] bg-tinta px-3.5 text-[13px] font-medium text-white transition-colors duration-150 ease-out hover:bg-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tinta disabled:cursor-wait"
                  >
                    {enviando && <LoaderCircle aria-hidden className="size-4 animate-spin" strokeWidth={1.75} />}
                    Permitir
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => setPreguntando(true)} className={`${BOTON_SECUNDARIO} mt-2.5 h-8 px-3 font-normal`}>
                Voltar a permitir mensagens
              </button>
            ))}
          {error && (
            <p role="alert" className="mt-2 text-[12px] leading-4 text-error-texto">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

// ---- Abajo: la caja para escribir, o por qué no la hay ----

/** La clave de un producto (la de las fotos del catálogo): sin acentos ni mayúsculas. */
function clave(nome: string): string {
  return normalizarTexto(nome);
}

/** Los emojis que más se usan con los clientes, para escribirlos sin teclado de emojis. */
const EMOJIS = ["😀", "😁", "😂", "😊", "😍", "🥰", "😘", "😉", "😎", "🤗", "🤔", "😅", "😢", "😭", "😮", "🙄", "😴", "🙏", "👍", "👎", "👌", "👏", "🤝", "💪", "✌️", "👋", "❤️", "🧡", "💙", "💚", "🔥", "✨", "⭐", "🎉", "🎁", "✅", "❌", "⚠️", "📦", "🚚", "🛵", "📍", "⏰", "📅", "💰", "💵", "🛍️", "🧼", "💄", "🌸"];

function Caja({ lead, ahora, refrescar, conLlevarloYo }: { lead: Lead; ahora: number; refrescar: () => Promise<void>; conLlevarloYo: boolean }) {
  const { zona } = useNegocio();
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const ejemplo = esEjemplo(lead);
  const [emojis, setEmojis] = useState(false);
  const citada = useRespondendo(lead.id);
  const [arquivo, setArquivo] = useState<File | null>(null);
  // O catálogo: tocar num produto manda a foto dele, com a descrição e o preço.
  const [catalogo, setCatalogo] = useState<{ produtos: { nombre: string; precio: number }[]; fotos: Record<string, number> } | null>(null);
  const [mostrarCatalogo, setMostrarCatalogo] = useState(false);
  const abrirCatalogo = async () => {
    setMostrarCatalogo(!mostrarCatalogo);
    if (catalogo || mostrarCatalogo) return;
    try {
      const r = await fetch("/api/entregas/catalogo", { cache: "no-store" });
      const c = (await r.json()) as { catalogo?: { productos: { nombre: string; precio: number }[] }; fotos?: Record<string, number> };
      setCatalogo({ produtos: c.catalogo?.productos ?? [], fotos: c.fotos ?? {} });
    } catch {
      setError("Não foi possível abrir o catálogo");
    }
  };
  const mandarProduto = async (nome: string) => {
    setEnviando(true);
    setError(null);
    try {
      const r = await fetch("/api/responder/produto", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ leadId: lead.id, produto: nome }) });
      const c = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!r.ok || c.ok === false) setError(c.error ?? "Não foi enviada");
      else {
        setMostrarCatalogo(false);
        refrescar();
      }
    } finally {
      setEnviando(false);
    }
  };
  const escolherArquivo = useRef<HTMLInputElement>(null);
  const previa = useMemo(() => (arquivo?.type.startsWith("image/") ? URL.createObjectURL(arquivo) : null), [arquivo]);
  useEffect(() => () => void (previa && URL.revokeObjectURL(previa)), [previa]);
  // «Editar e reenviar» de uma mensagem: o texto dela entra na caixa.
  const rascunho = useRascunho(lead.id);
  useEffect(() => {
    if (!rascunho) return;
    setTexto(rascunho.texto.slice(0, LARGO_MAXIMO));
    requestAnimationFrame(() => campo.current?.focus());
  }, [rascunho]);

  // El emoji entra donde está el cursor, como en el WhatsApp.
  const porEmoji = (e: string) => {
    const nodo = campo.current;
    const ini = nodo?.selectionStart ?? texto.length;
    const fim = nodo?.selectionEnd ?? texto.length;
    const novo = (texto.slice(0, ini) + e + texto.slice(fim)).slice(0, LARGO_MAXIMO);
    setTexto(novo);
    requestAnimationFrame(() => {
      nodo?.focus();
      const pos = ini + e.length;
      nodo?.setSelectionRange(pos, pos);
    });
  };

  // Crece con el texto hasta unas cinco líneas; a partir de ahí se desplaza.
  useLayoutEffect(() => {
    const nodo = campo.current;
    if (!nodo) return;
    nodo.style.height = "auto";
    // scrollHeight no cuenta el borde: sin sumarlo, sale una barra de desplazamiento con una línea.
    const borde = nodo.offsetHeight - nodo.clientHeight;
    nodo.style.height = `${Math.min(nodo.scrollHeight + borde, ALTO_MAXIMO_PX)}px`;
  }, [texto]);

  const enviar = async () => {
    const limpio = texto.trim();
    if ((!limpio && !arquivo) || enviando || ejemplo) return;
    setEnviando(true);
    setError(null);
    const fallo = arquivo ? await enviarArquivoAoCliente(lead.id, arquivo, limpio, citada?.id) : await responderAMano(lead.id, limpio, citada?.id);
    if (!fallo) setArquivo(null);
    setEnviando(false);
    if (fallo) {
      setError(fallo);
    } else {
      setTexto("");
      setEmojis(false);
      responderA(lead.id, null);
      void refrescar();
    }
    campo.current?.focus();
  };

  const ventana = textoVentana(ventana24h(lead, ahora), ahora, zona);

  return (
    <form
      onSubmit={(evento) => {
        evento.preventDefault();
        void enviar();
      }}
      aria-busy={enviando}
      className="border-t border-linea bg-white px-5 pt-3 pb-3.5 max-sm:sticky max-sm:bottom-0 max-sm:z-[1] max-sm:px-4"
    >
      {citada && (
        <div className="mb-2 flex items-center gap-2 rounded-[10px] border-l-[3px] border-marca bg-lienzo px-3 py-2">
          <Reply aria-hidden className="size-4 shrink-0 text-secundario" strokeWidth={1.75} />
          <p className="min-w-0 flex-1 truncate text-[13px]">
            <span className="font-medium">{citada.de === "cliente" ? "Cliente" : "Tu"}: </span>
            {citada.texto}
          </p>
          <button type="button" aria-label="Não responder a esta mensagem" onClick={() => responderA(lead.id, null)} className="flex size-7 cursor-pointer items-center justify-center rounded-full text-secundario hover:bg-white">
            <X className="size-4" strokeWidth={1.75} />
          </button>
        </div>
      )}
      {arquivo && (
        <div className="mb-2 flex items-center gap-2 rounded-[10px] border border-linea bg-lienzo px-3 py-2">
          {previa ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={previa} alt="" className="size-12 rounded-[8px] object-cover" />
          ) : (
            <Paperclip aria-hidden className="size-5 text-secundario" strokeWidth={1.75} />
          )}
          <p className="min-w-0 flex-1 truncate text-[13px]">
            {arquivo.name}
            <span className="block text-[12px] text-secundario">O que escreveres vai como legenda</span>
          </p>
          <button type="button" aria-label="Tirar o ficheiro" onClick={() => setArquivo(null)} className="flex size-7 cursor-pointer items-center justify-center rounded-full text-secundario hover:bg-white">
            <X className="size-4" strokeWidth={1.75} />
          </button>
        </div>
      )}
      {mostrarCatalogo && !ejemplo && (
        <div className="mb-2 flex gap-2 overflow-x-auto rounded-[10px] border border-linea bg-white p-2">
          {catalogo === null ? (
            <p className="px-2 py-3 text-[13px] text-secundario">A carregar…</p>
          ) : catalogo.produtos.filter((p) => catalogo.fotos[clave(p.nombre)]).length === 0 ? (
            <p className="px-2 py-3 text-[13px] text-secundario">Põe fotos aos produtos em Entregas → Catálogo.</p>
          ) : (
            catalogo.produtos
              .filter((p) => catalogo.fotos[clave(p.nombre)])
              .map((p) => (
                <button
                  key={p.nombre}
                  type="button"
                  disabled={enviando}
                  onClick={() => void mandarProduto(p.nombre)}
                  className="flex w-28 shrink-0 cursor-pointer flex-col gap-1 rounded-[10px] p-1 text-left hover:bg-lienzo disabled:opacity-50"
                  title={`Mandar a foto de ${p.nombre}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/entregas/catalogo/foto?produto=${encodeURIComponent(p.nombre)}&v=${catalogo.fotos[clave(p.nombre)]}`} alt="" className="aspect-square w-full rounded-[8px] object-cover" />
                  <span className="truncate text-[12px] font-medium">{p.nombre}</span>
                </button>
              ))
          )}
        </div>
      )}
      {emojis && !ejemplo && (
        <div role="listbox" aria-label="Emojis" className="mb-2 grid max-h-40 grid-cols-10 gap-0.5 overflow-y-auto rounded-[10px] border border-linea bg-white p-1.5 max-sm:grid-cols-8">
          {EMOJIS.map((e) => (
            <button key={e} type="button" aria-label={e} onClick={() => porEmoji(e)} className="size-9 cursor-pointer rounded-[8px] text-[20px] leading-none hover:bg-lienzo">
              {e}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-end gap-2">
        <button
          type="button"
          aria-label={emojis ? "Fechar emojis" : "Emojis"}
          aria-expanded={emojis}
          disabled={ejemplo}
          onClick={() => setEmojis(!emojis)}
          className={`flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-secundario hover:bg-lienzo hover:text-tinta disabled:cursor-default disabled:opacity-40 ${emojis ? "bg-lienzo text-tinta" : ""}`}
        >
          <Smile className="size-[20px]" strokeWidth={1.75} />
        </button>
        <input
          ref={escolherArquivo}
          type="file"
          accept="image/jpeg,image/png,application/pdf"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            e.target.value = "";
            if (f && f.size > (f.type.startsWith("image/") ? 5 : 16) * 1024 * 1024) {
              setError(f.type.startsWith("image/") ? "A foto passa de 5 MB" : "O ficheiro passa de 16 MB");
              return;
            }
            setArquivo(f);
          }}
        />
        <button
          type="button"
          aria-label="Catálogo de produtos"
          title="Mandar a foto de um produto"
          aria-pressed={mostrarCatalogo}
          disabled={ejemplo}
          onClick={() => void abrirCatalogo()}
          className={`flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-secundario hover:bg-lienzo hover:text-tinta disabled:cursor-default disabled:opacity-40 ${mostrarCatalogo ? "bg-lienzo text-tinta" : ""}`}
        >
          <ShoppingBag className="size-[20px]" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          aria-label="Anexar foto ou documento"
          title="Anexar foto ou documento"
          disabled={ejemplo}
          onClick={() => escolherArquivo.current?.click()}
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-secundario hover:bg-lienzo hover:text-tinta disabled:cursor-default disabled:opacity-40"
        >
          <Paperclip className="size-[20px]" strokeWidth={1.75} />
        </button>
        <label htmlFor="respuesta-manual" className="sr-only">
          Mensagem para {lead.nombre}
        </label>
        <textarea
          ref={campo}
          id="respuesta-manual"
          rows={1}
          value={texto}
          disabled={ejemplo}
          maxLength={LARGO_MAXIMO}
          onChange={(evento) => setTexto(evento.target.value)}
          onKeyDown={(evento) => {
            // Intro envía, como en WhatsApp Web. Mayús+Intro hace un salto de línea.
            if (evento.key === "Enter" && !evento.shiftKey && !evento.nativeEvent.isComposing) {
              evento.preventDefault();
              void enviar();
            }
          }}
          placeholder={`Escreve a ${lead.nombre}`}
          aria-describedby="respuesta-ayuda"
          aria-invalid={!!error}
          className="min-h-11 flex-1 resize-none rounded-[10px] border border-linea bg-white px-3.5 py-3 text-[14px] leading-5 outline-none placeholder:text-secundario focus-visible:border-tinta/40 focus-visible:ring-2 focus-visible:ring-tinta/10 disabled:cursor-not-allowed disabled:bg-lienzo"
        />
        <button
          type="submit"
          aria-label="Enviar pelo WhatsApp"
          disabled={ejemplo || (!texto.trim() && !arquivo) || enviando}
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] bg-tinta text-white transition-colors duration-150 ease-out hover:bg-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tinta disabled:cursor-default disabled:bg-tinta/25"
        >
          {enviando ? <LoaderCircle className="size-[18px] animate-spin" strokeWidth={1.75} /> : <SendHorizontal className="size-[18px]" strokeWidth={1.75} />}
        </button>
      </div>
      <div id="respuesta-ayuda" className="mt-2 flex items-start justify-between gap-3 px-1 text-[12px] leading-4">
        {ejemplo ? (
          <p className="text-secundario">Contacto de exemplo: as mensagens não saem pelo WhatsApp</p>
        ) : error ? (
          <p role="alert" className="text-error-texto">
            {error}
          </p>
        ) : (
          <p className="text-secundario">{ventana && <span className="text-tinta/80">{ventana}</span>}</p>
        )}
        {conLlevarloYo && !ejemplo && (
          <button
            type="button"
            onClick={() => void llevarloYo(lead, refrescar)}
            className="shrink-0 cursor-pointer rounded-[4px] font-medium text-tinta underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tinta"
          >
            Fico eu com ele
          </button>
        )}
      </div>
    </form>
  );
}

function Nota({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[60px] items-center justify-between gap-3 border-t border-linea bg-white px-5 py-3 text-[13px] leading-[18px] max-sm:sticky max-sm:bottom-0 max-sm:z-[1] max-sm:flex-wrap max-sm:px-4">
      {children}
    </div>
  );
}

function Abajo({ lead, ahora, refrescar }: { lead: Lead; ahora: number; refrescar: () => Promise<void> }) {
  const { cfg } = useNegocio();
  const activo = cfg.sistema.asistente.activo;

  if (esEjemplo(lead)) return <Caja lead={lead} ahora={ahora} refrescar={refrescar} conLlevarloYo={false} />;
  if (lead.silenciadoEn) return null;
  if (lead.estado === "spam") {
    return (
      <Nota>
        <p className="text-secundario">É publicidade: o teu assistente não lhe responde.</p>
      </Nota>
    );
  }

  const escribible = lead.estado === "persona" || (!activo && CON_EL_ASISTENTE.includes(lead.estado));
  const ventana = ventana24h(lead, ahora);
  if (escribible && ventana.abierta) {
    return <Caja lead={lead} ahora={ahora} refrescar={refrescar} conLlevarloYo={lead.estado !== "persona"} />;
  }
  // Ventana cerrada: si le escribes tú o si el cliente escribió hace más de 24 h (tampoco el asistente
  // puede contestarle ya), solo queda un mensaje aprobado o llamarle.
  if (!ventana.abierta && (escribible || ventana.hasta !== null)) return <CajaRetomar lead={lead} refrescar={refrescar} />;

  return (
    <Nota>
      <p className="text-secundario">Responde-lhe o teu assistente.</p>
      <button type="button" onClick={() => void llevarloYo(lead, refrescar)} className={BOTON_SECUNDARIO}>
        Fico eu com ele
      </button>
    </Nota>
  );
}

// ---- El cajón ----

function Contenido({ lead, escribiendo, cerrar, refrescar, idTitulo }: {
  lead: Lead;
  escribiendo: boolean;
  cerrar: () => void;
  refrescar: () => Promise<void>;
  idTitulo: string;
}) {
  const { cfg } = useNegocio();
  const ahora = useReloj(true);
  const estrecha = usePantallaEstrecha();
  const apagado = !cfg.sistema.asistente.activo && CON_EL_ASISTENTE.includes(lead.estado) && !lead.silenciadoEn;
  const ficha = <Ficha key={lead.id} lead={lead} ahora={ahora} refrescar={refrescar} cerrar={cerrar} />;

  return (
    <>
      <Cabecera lead={lead} idTitulo={idTitulo} cerrar={cerrar} refrescar={refrescar} />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain md:grid md:grid-cols-[minmax(0,1fr)_300px] md:overflow-hidden">
        <section aria-label="Conversa" className="flex min-h-[60vh] flex-col bg-lienzo md:min-h-0 max-sm:h-full max-sm:shrink-0">
          {esperaDecisaoContacto(lead) && <ContactoTelemovel lead={lead} refrescar={refrescar} />}
          {lead.silenciadoEn && <Silenciado lead={lead} />}
          {apagado && (
            <p role="status" className="flex items-center gap-2 border-b border-linea bg-white px-5 py-3 text-[13px] leading-[18px]">
              <PowerOff aria-hidden className="size-4 shrink-0 text-atencion-texto" strokeWidth={1.75} />
              O teu assistente está desligado: respondes tu.
            </p>
          )}
          <Hilo lead={lead} escribiendo={escribiendo} ahora={ahora} contestarYo={() => void llevarloYo(lead, refrescar)} />
          <Abajo lead={lead} ahora={ahora} refrescar={refrescar} />
        </section>
        {estrecha ? (
          <details aria-label="Ficha" className="group shrink-0 border-t border-linea bg-white">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 text-[14px] leading-5 font-medium outline-none focus-visible:bg-lienzo [&::-webkit-details-marker]:hidden">
              Ficha
              <ChevronDown aria-hidden className="size-4 text-secundario transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none" strokeWidth={1.75} />
            </summary>
            {ficha}
          </details>
        ) : (
          <section aria-label="Ficha" className="border-t border-linea bg-white md:min-h-0 md:overflow-y-auto md:border-t-0 md:border-l">
            {ficha}
          </section>
        )}
      </div>
    </>
  );
}

/** La ficha y la conversación de un cliente. Se queda montada para poder animar también la salida. */
export function Conversacion(props: { lead?: Lead; negocio?: string; escribiendo?: boolean; cerrar: () => void; refrescar: () => Promise<void> }) {
  const { lead, cerrar, refrescar } = props;
  const [ultimo, setUltimo] = useState(lead);
  const abierto = !!lead;
  const cajon = useRef<HTMLElement>(null);
  const marcadoVisto = useRef<string | null>(null);
  const idTitulo = "titulo-cliente";

  useEffect(() => {
    if (lead) setUltimo(lead);
  }, [lead]);

  // Escape cierra la ficha. Lo que se abre encima (menús, diálogos, el formulario de editar, el
  // buscador) para su propio Escape antes de que llegue aquí.
  useEffect(() => {
    if (!abierto) return;
    const alPulsar = (evento: globalThis.KeyboardEvent) => {
      if (evento.key === "Escape" && !evento.defaultPrevented) cerrar();
    };
    window.addEventListener("keydown", alPulsar);
    return () => window.removeEventListener("keydown", alPulsar);
  }, [abierto, cerrar]);

  // Al abrir (o al cambiar de cliente), el foco entra en la ficha.
  const leadId = lead?.id;
  useEffect(() => {
    if (!leadId) return;
    const t = requestAnimationFrame(() => {
      // En el nombre (tabIndex -1, sin anillo): el lector de pantalla lo lee y el tabulador sigue desde ahí.
      if (cajon.current && !cajon.current.contains(document.activeElement)) document.getElementById(idTitulo)?.focus();
    });
    return () => cancelAnimationFrame(t);
  }, [leadId]);

  // «Ha vuelto a escribir» se apaga al abrir su ficha: una vez por apertura.
  useEffect(() => {
    if (!lead) {
      marcadoVisto.current = null;
      return;
    }
    if (marcadoVisto.current === lead.id || !volvioAEscribir(lead)) return;
    marcadoVisto.current = lead.id;
    void cerrarVisita(lead.id, { accion: "visto" });
  }, [lead]);

  // El tabulador da la vuelta dentro de la ficha, sin robar el foco a lo que se abra encima.
  const alTabular = useCallback((evento: KeyboardEvent<HTMLElement>) => {
    if (evento.key !== "Tab" || !cajon.current) return;
    const enfocables = [
      ...cajon.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((n) => n.getClientRects().length > 0 && !n.closest("[inert]"));
    if (enfocables.length === 0) return;
    const primero = enfocables[0];
    const ultimoNodo = enfocables[enfocables.length - 1];
    const activo = document.activeElement;
    if (evento.shiftKey && (activo === primero || activo === cajon.current || activo?.id === idTitulo)) {
      evento.preventDefault();
      ultimoNodo.focus();
    } else if (!evento.shiftKey && activo === ultimoNodo) {
      evento.preventDefault();
      primero.focus();
    }
  }, []);

  const mostrado = lead ?? ultimo;

  return (
    <>
      <div
        aria-hidden
        onClick={cerrar}
        className={`fixed inset-0 z-40 bg-black/20 transition-opacity duration-200 ease-out motion-reduce:transition-none ${abierto ? "opacity-100" : "pointer-events-none opacity-0"}`}
      />
      <aside
        ref={cajon}
        role="dialog"
        aria-modal="true"
        aria-labelledby={idTitulo}
        aria-hidden={!abierto}
        inert={!abierto}
        onKeyDown={alTabular}
        className={`fixed inset-y-0 right-0 z-50 flex w-[min(920px,100vw)] flex-col bg-white max-sm:left-0 max-sm:h-[100dvh] max-sm:w-full shadow-[0_8px_40px_rgba(0,0,0,0.16)] transition-[transform,opacity] duration-[250ms] ease-out motion-reduce:transition-none ${
          abierto ? "translate-x-0 opacity-100" : "pointer-events-none translate-x-12 opacity-0"
        }`}
      >
        {mostrado && (
          <Contenido
            key={mostrado.id}
            lead={mostrado}
            escribiendo={abierto && !!props.escribiendo}
            cerrar={cerrar}
            refrescar={refrescar}
            idTitulo={idTitulo}
          />
        )}
      </aside>
    </>
  );
}
