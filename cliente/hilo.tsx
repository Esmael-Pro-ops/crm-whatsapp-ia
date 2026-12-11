"use client";

import { Check, CheckCheck, ChevronDown, CircleAlert, Copy, FileText, Forward, Mic, Pencil, Pin, PinOff, Reply, Trash2, X } from "lucide-react";
import { traducirServidor } from "@/lib/pt";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CUERPOS_CONOCIDOS } from "@/lib/configuracion";
import { agruparMensajes, asistenteCallado, esperaDesde, type Grupo } from "@/lib/hilo";
import type { Lead, Mensaje } from "@/lib/tipos";
import { apagarMensagem, fixarMensagem, reagirMensagem, responderAMano } from "./datos";
import { porNaCaixa, recarregarFixados, responderA, useFixados } from "./fixados";
import { useNegocio } from "./negocio";
import { haceCuanto } from "./piezas";

// La conversación con el cliente, como en WhatsApp: el cliente a la izquierda, lo que sale del
// negocio a la derecha, la hora dentro de cada burbuja con las marcas de entrega de Meta, los días
// separados y los mensajes seguidos agrupados. Un hilo corto se queda pegado abajo, junto a la caja.

/** El verde de la burbuja del asistente: el color de la marca, muy claro. */
// Con var(--color-white) también sirve en el tema escuro: allí la burbuja es oscura y la letra clara.
const FONDO_ASISTENTE = "color-mix(in oklab, var(--color-marca) 14%, var(--color-white))";

/** Los emojis rápidos para reaccionar, como en el WhatsApp. */
export const REACOES = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

// La etiqueta que pone el webhook a un archivo («(foto)», «(audio)»): con el archivo a la vista sobra.
const ETIQUETA_MIDIA = /^\((foto|v[ií]deo|documento|sticker|audio|áudio)\)\s*/i;

function textoVisivel(m: Mensaje): string {
  return m.midia && m.midia !== "audio" ? m.texto.replace(ETIQUETA_MIDIA, "") : m.texto;
}

/** La foto, la nota de voz, el vídeo o el documento del mensaje, guardados en el CRM. */
function Midia({ m }: { m: Mensaje }) {
  const [falhou, setFalhou] = useState(false);
  const src = `/api/midia/${encodeURIComponent(m.id)}`;
  if (!m.midia) return null;
  if (falhou) return <p className="text-[12px] text-secundario">(o ficheiro já não está guardado)</p>;
  switch (m.midia) {
    case "imagem":
    case "sticker":
      return (
        <a href={src} target="_blank" rel="noreferrer" className="mb-1 block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={m.midia === "sticker" ? "Sticker" : "Foto do cliente"}
            loading="lazy"
            onError={() => setFalhou(true)}
            className={`rounded-[8px] object-cover ${m.midia === "sticker" ? "max-h-32" : "max-h-72 w-full"}`}
          />
        </a>
      );
    case "audio":
      return <audio controls preload="none" src={src} onError={() => setFalhou(true)} className="mb-1 h-10 w-64 max-w-full" />;
    case "video":
      return <video controls preload="metadata" src={src} onError={() => setFalhou(true)} className="mb-1 max-h-72 w-full rounded-[8px]" />;
    case "documento":
      return (
        <a href={src} download className="mb-1 flex items-center gap-2 rounded-[8px] border border-linea px-2.5 py-2 text-[13px] underline-offset-2 hover:underline">
          <FileText aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
          Abrir documento
        </a>
      );
  }
}

/** El mensaje citado dentro de una respuesta; tocarlo lleva a él. */
function Citacao({ m, irPara }: { m?: Mensaje; irPara: (id: string) => void }) {
  return (
    <button
      type="button"
      disabled={!m}
      onClick={() => m && irPara(m.id)}
      className="mb-1 block w-full cursor-pointer rounded-[8px] border-l-[3px] border-marca bg-black/5 px-2 py-1 text-left text-[12px] leading-4 disabled:cursor-default"
    >
      <span className="block font-medium text-marca-texto">{m ? (m.de === "cliente" ? "Cliente" : "Tu") : "Mensagem"}</span>
      <span className="line-clamp-2 text-secundario">{m ? textoVisivel(m) || "(ficheiro)" : "Mensagem antiga"}</span>
    </button>
  );
}

/** Lo que se puede hacer con un mensaje: reaccionar, copiar, reencaminhar o apagar. */
function MenuMensagem(p: { m: Mensaje; lead: Lead; deCliente: boolean; fixada: boolean; fechar: () => void; reencaminhar: () => void; aviso: (s: string) => void }) {
  const { m, lead } = p;
  const [confirmarApagar, setConfirmarApagar] = useState(false);
  const texto = textoVisivel(m).trim();
  const reagir = async (emoji: string) => {
    p.fechar();
    const fallo = await reagirMensagem(lead.id, m.id, m.reacao === emoji ? "" : emoji);
    if (fallo) p.aviso(fallo);
  };
  const copiar = async () => {
    p.fechar();
    try {
      await navigator.clipboard.writeText(texto);
      p.aviso("Mensagem copiada");
    } catch {
      p.aviso("Não foi possível copiar");
    }
  };
  const apagar = async () => {
    p.fechar();
    const fallo = await apagarMensagem(lead.id, m.id);
    p.aviso(fallo ?? "Mensagem apagada do CRM");
  };
  const botao = "flex h-9 cursor-pointer items-center gap-1.5 rounded-[8px] px-2.5 text-[13px] hover:bg-lienzo focus-visible:outline-2 focus-visible:outline-tinta";
  return (
    <div id={`menu-${m.id}`} role="menu" className={`dash-entra z-10 mt-1 flex flex-col gap-1 rounded-[12px] border border-linea bg-white p-1.5 shadow-[0_4px_16px_rgba(0,0,0,0.12)] ${p.deCliente ? "self-start" : "self-end"}`}>
      <div className="flex items-center gap-0.5">
        {REACOES.map((e) => (
          <button
            key={e}
            type="button"
            role="menuitem"
            aria-label={`Reagir com ${e}`}
            onClick={() => void reagir(e)}
            className={`size-9 cursor-pointer rounded-full text-[20px] leading-none hover:bg-lienzo ${m.reacao === e ? "bg-lienzo ring-1 ring-linea" : ""}`}
          >
            {e}
          </button>
        ))}
        <button type="button" aria-label="Fechar" onClick={p.fechar} className="ml-1 flex size-9 cursor-pointer items-center justify-center rounded-full text-secundario hover:bg-lienzo">
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-0.5 border-t border-linea pt-1">
        {m.id.startsWith("wamid.") && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              p.fechar();
              responderA(lead.id, m);
            }}
            className={botao}
          >
            <Reply aria-hidden className="size-4" strokeWidth={1.75} /> Responder
          </button>
        )}
        <button
          type="button"
          role="menuitem"
          onClick={async () => {
            p.fechar();
            const fallo = await fixarMensagem(lead.id, p.fixada ? null : m.id);
            await recarregarFixados();
            p.aviso(fallo ?? (p.fixada ? "Mensagem desafixada" : "Mensagem fixada"));
          }}
          className={botao}
        >
          {p.fixada ? <PinOff aria-hidden className="size-4" strokeWidth={1.75} /> : <Pin aria-hidden className="size-4" strokeWidth={1.75} />}
          {p.fixada ? "Desafixar" : "Fixar"}
        </button>
        {texto && (
          <button type="button" role="menuitem" onClick={() => void copiar()} className={botao}>
            <Copy aria-hidden className="size-4" strokeWidth={1.75} /> Copiar
          </button>
        )}
        {texto && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              p.fechar();
              p.reencaminhar();
            }}
            className={botao}
          >
            <Forward aria-hidden className="size-4" strokeWidth={1.75} /> Reencaminhar
          </button>
        )}
        {!p.deCliente && texto && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              p.fechar();
              porNaCaixa(lead.id, texto);
            }}
            className={botao}
          >
            <Pencil aria-hidden className="size-4" strokeWidth={1.75} /> Editar e reenviar
          </button>
        )}
        {confirmarApagar ? (
          <button type="button" role="menuitem" onClick={() => void apagar()} className={`${botao} font-medium text-error-texto`}>
            <Trash2 aria-hidden className="size-4" strokeWidth={1.75} /> Confirmar: apagar do CRM
          </button>
        ) : (
          <button type="button" role="menuitem" onClick={() => setConfirmarApagar(true)} className={`${botao} text-error-texto`}>
            <Trash2 aria-hidden className="size-4" strokeWidth={1.75} /> Apagar
          </button>
        )}
      </div>
      {confirmarApagar && <p className="px-2.5 pb-1 text-[12px] text-secundario">Sai só do CRM: o WhatsApp não deixa apagar no telemóvel do cliente.</p>}
    </div>
  );
}

/** Elegir a quién reencaminhar el texto de un mensaje. Sale por WhatsApp como «Tú». */
function Reencaminhar({ texto, fechar, aviso }: { texto: string; fechar: () => void; aviso: (s: string) => void }) {
  const [contatos, setContatos] = useState<{ id: string; nombre: string; telefono: string }[] | null>(null);
  const [busca, setBusca] = useState("");
  const [enviando, setEnviando] = useState<string | null>(null);
  const [erro, setErro] = useState("");
  useEffect(() => {
    void fetch("/api/mensagens", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ contatos?: { id: string; nombre: string; telefono: string }[] }>)
      .then((r) => setContatos(r.contatos ?? []))
      .catch(() => setContatos([]));
  }, []);
  const filtro = busca.trim().toLowerCase();
  const lista = (contatos ?? []).filter((c) => !filtro || c.nombre.toLowerCase().includes(filtro) || c.telefono.includes(filtro.replace(/\D/g, "") || "§")).slice(0, 60);
  const enviar = async (id: string, nome: string) => {
    setEnviando(id);
    setErro("");
    const fallo = await responderAMano(id, texto);
    setEnviando(null);
    if (fallo) setErro(`${nome}: ${fallo}`);
    else {
      aviso(`Mensagem reencaminhada para ${nome}`);
      fechar();
    }
  };
  return (
    <div role="dialog" aria-modal="true" aria-label="Reencaminhar mensagem" className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center" onClick={fechar}>
      <div className="flex max-h-[80dvh] w-full max-w-md flex-col gap-2 rounded-[14px] bg-white p-4 text-tinta" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-[16px] font-medium">Reencaminhar para…</h2>
          <button type="button" aria-label="Fechar" onClick={fechar} className="flex size-9 cursor-pointer items-center justify-center rounded-full hover:bg-lienzo">
            <X className="size-4" strokeWidth={1.75} />
          </button>
        </div>
        <p className="line-clamp-3 rounded-[8px] bg-lienzo px-3 py-2 text-[13px] text-secundario">{texto}</p>
        <input
          autoFocus
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Procurar cliente ou número"
          className="h-11 rounded-[10px] border border-linea bg-white px-3 text-[15px] outline-none focus-visible:border-tinta/40"
        />
        {erro && <p role="alert" className="text-[13px] text-error-texto">{erro}</p>}
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {contatos === null && <li className="px-2 py-3 text-[13px] text-secundario">A carregar…</li>}
          {contatos !== null && lista.length === 0 && <li className="px-2 py-3 text-[13px] text-secundario">Ninguém encontrado</li>}
          {lista.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                disabled={enviando !== null}
                onClick={() => void enviar(c.id, c.nombre)}
                className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[8px] px-2 py-2.5 text-left hover:bg-lienzo disabled:opacity-50"
              >
                <span className="min-w-0 truncate text-[14px]">{c.nombre}</span>
                <span className="shrink-0 text-[12px] text-secundario tabular-nums">{enviando === c.id ? "A enviar…" : `+${c.telefono}`}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="text-[12px] text-secundario">Só chega se o cliente escreveu nas últimas 24 h, como no WhatsApp.</p>
      </div>
    </div>
  );
}

function Entrega({ m }: { m: Mensaje }) {
  switch (m.entrega) {
    case "enviado":
      return <Check role="img" aria-label="Enviado" className="size-3.5 text-secundario" strokeWidth={2} />;
    case "entregado":
      return <CheckCheck role="img" aria-label="Entregue" className="size-3.5 text-secundario" strokeWidth={2} />;
    case "leido":
      return <CheckCheck role="img" aria-label="Lido" className="size-3.5 text-[#53bdeb]" strokeWidth={2} />;
    default:
      return null;
  }
}

function Burbuja({ m, tipo, ultima, abrirMenu, citada, irPara }: { m: Mensaje; tipo: Grupo["tipo"]; ultima: boolean; abrirMenu: () => void; citada?: Mensaje; irPara: (id: string) => void }) {
  const { formato } = useNegocio();
  const deCliente = tipo === "cliente";
  const fallido = !deCliente && m.entrega === "fallido";
  const conMarca = !deCliente && (m.entrega === "enviado" || m.entrega === "entregado" || m.entrega === "leido");
  const esquina = ultima ? (deCliente ? "rounded-bl-[4px]" : "rounded-br-[4px]") : "";
  const fondo = deCliente ? "bg-white" : tipo === "manual" ? "bg-fondo" : "";

  const texto = textoVisivel(m);
  const reacoes = [m.reacaoCliente, m.reacao].filter((r): r is string => !!r);

  return (
    <div className={`group/msg relative flex max-w-[78%] flex-col ${deCliente ? "self-start" : "self-end"}`}>
    <div
      className={`relative rounded-[12px] px-3 pt-1.5 pb-1.5 text-[14px] leading-5 text-tinta shadow-[0_1px_1px_rgba(20,20,20,0.05)] ${esquina} ${fondo}`}
      style={!deCliente && tipo !== "manual" ? { background: FONDO_ASISTENTE } : undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        abrirMenu();
      }}
    >
      <button
        type="button"
        aria-label="Opções da mensagem"
        onClick={abrirMenu}
        className={`absolute top-1 z-[1] flex size-7 cursor-pointer items-center justify-center rounded-full border border-linea bg-white text-secundario shadow-sm opacity-70 hover:opacity-100 focus-visible:opacity-100 sm:opacity-0 sm:group-hover/msg:opacity-100 ${deCliente ? "-right-9" : "-left-9"}`}
      >
        <ChevronDown className="size-4" strokeWidth={2} />
      </button>
      {m.respondeA && <Citacao m={citada} irPara={irPara} />}
      <Midia m={m} />
      {m.descricao && (
        <p className="mb-1 rounded-[8px] bg-lienzo/70 px-2 py-1 text-[12px] leading-4 text-secundario">
          <span className="font-medium">O que a IA viu:</span> {m.descricao}
        </p>
      )}
      {m.audio && (
        <span className="mb-0.5 flex items-center gap-1 text-[11px] leading-4 font-medium text-secundario">
          <Mic aria-hidden className="size-3" strokeWidth={2} />
          Nota de voz · transcrita
        </span>
      )}
      <p className="break-words whitespace-pre-wrap">
        {texto}
        {/* El hueco de la hora, para que no pise la última línea. */}
        {!fallido && <span aria-hidden className={`inline-block h-3 ${conMarca ? "w-[58px]" : "w-[42px]"} ${m.editada ? "pl-[46px]" : ""}`} />}
      </p>
      {fallido ? (
        <span className="mt-0.5 flex items-center justify-end gap-1.5 text-[11px] leading-4 tabular-nums">
          <span className="text-secundario">{formato.hora(m.ts)}</span>
          <span className="font-medium text-error-texto" title={m.fallo} aria-label={`Não entregue: ${m.fallo ?? ""}`.trim()}>
            Não entregue
          </span>
        </span>
      ) : (
        <span className="absolute right-2.5 bottom-1.5 flex items-center gap-1 text-[11px] leading-4 text-secundario tabular-nums">
          {m.editada && <span className="italic">editada</span>}
          {formato.hora(m.ts)}
          {conMarca && <Entrega m={m} />}
        </span>
      )}
    </div>
    {reacoes.length > 0 && (
      <span className={`-mt-1.5 flex gap-0.5 rounded-full border border-linea bg-white px-1.5 py-0.5 text-[14px] leading-4 shadow-sm ${deCliente ? "ml-2 self-start" : "mr-2 self-end"}`} aria-label={`Reações: ${reacoes.join(" ")}`}>
        {reacoes.join("")}
      </span>
    )}
    </div>
  );
}

function Escribiendo() {
  return (
    <div className="flex flex-col items-end gap-1" role="status">
      <div className="flex items-center gap-2 rounded-[12px] rounded-br-[4px] px-3 py-2 text-[13px] leading-[18px] text-tinta/70" style={{ background: FONDO_ASISTENTE }}>
        <span aria-hidden className="flex gap-[3px]">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="size-[5px] rounded-full bg-tinta/60 motion-safe:animate-escribiendo"
              style={{ animationDelay: `${i * 160}ms` }}
            />
          ))}
        </span>
        O teu assistente está a escrever…
      </div>
    </div>
  );
}

export function Hilo(p: { lead: Lead; escribiendo: boolean; ahora: number; contestarYo: () => void }) {
  const { lead, escribiendo, ahora } = p;
  const { zona, cfg } = useNegocio();
  const caja = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<string | null>(null);
  // O menu de uma mensagem lá em baixo fica à vista.
  useEffect(() => {
    if (menu) requestAnimationFrame(() => document.getElementById(`menu-${menu}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }, [menu]);
  const fixados = useFixados(lead.id);
  const fixadaId = fixados.mensagens[lead.id] ?? null;
  const porId = useMemo(() => new Map(lead.mensajes.map((x) => [x.id, x])), [lead.mensajes]);
  const fixada = fixadaId ? porId.get(fixadaId) : undefined;
  const [destacada, setDestacada] = useState<string | null>(null);
  // Leva a uma mensagem (a citada ou a fixada) e realça-a um momento.
  const irPara = (id: string) => {
    document.getElementById(`msg-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    setDestacada(id);
    setTimeout(() => setDestacada((x) => (x === id ? null : x)), 1600);
  };
  const [reencaminhar, setReencaminhar] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(""), 3000);
    return () => clearTimeout(t);
  }, [aviso]);

  const bienvenidas = useMemo(() => [cfg.plantilla.nombre, ...Object.keys(CUERPOS_CONOCIDOS)], [cfg.plantilla.nombre]);
  // «Hoy» y «Ayer» dependen del día, no del minuto: con el reloj, el hilo se reagrupa como mucho cada hora.
  const hora = Math.floor(ahora / 3_600_000);
  const items = useMemo(
    () => agruparMensajes(lead.mensajes, { zona, ahora, nombreCliente: lead.nombre, bienvenidas }),
    [lead.mensajes, zona, hora, lead.nombre, bienvenidas],
  );

  const asistente = cfg.sistema.asistente;
  const pausadoEn = asistente.activo ? null : (asistente.pausadoEn ?? ahora);
  const callado = asistenteCallado(lead, ahora, escribiendo, pausadoEn);
  const desde = esperaDesde(lead);

  // Al abrir, al llegar un mensaje y mientras escribe, se baja hasta el final.
  const total = lead.mensajes.length;
  useLayoutEffect(() => {
    const nodo = caja.current;
    if (nodo) nodo.scrollTop = nodo.scrollHeight;
  }, [lead.id, total, escribiendo, callado]);

  return (
    <div ref={caja} className="min-h-0 flex-1 overflow-y-auto bg-lienzo" aria-label="Mensagens" role="log">
      {fixada && (
        <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-linea bg-white/95 px-4 py-2 backdrop-blur">
          <Pin aria-hidden className="size-4 shrink-0 text-secundario" strokeWidth={1.75} />
          <button type="button" onClick={() => irPara(fixada.id)} className="min-w-0 flex-1 cursor-pointer truncate text-left text-[13px]">
            {textoVisivel(fixada) || "(ficheiro)"}
          </button>
          <button
            type="button"
            aria-label="Desafixar"
            onClick={async () => {
              await fixarMensagem(lead.id, null);
              await recarregarFixados();
            }}
            className="flex size-7 cursor-pointer items-center justify-center rounded-full text-secundario hover:bg-lienzo"
          >
            <X className="size-4" strokeWidth={1.75} />
          </button>
        </div>
      )}
      <div className="flex min-h-full flex-col justify-end gap-3 px-5 py-5">
        {total === 0 && <p className="m-auto text-[13px] leading-[18px] text-secundario">Ainda não há mensagens.</p>}

        {items.map((item, i) =>
          item.tipo === "dia" ? (
            <div key={`dia-${i}`} className="flex justify-center pt-1">
              <span className="rounded-full bg-white/80 px-2.5 py-0.5 text-[12px] leading-4 text-secundario shadow-[0_1px_1px_rgba(20,20,20,0.04)]">
                {traducirServidor(item.texto)}
              </span>
            </div>
          ) : (
            <div key={item.grupo.mensajes[0].id} className={`flex flex-col gap-0.5 ${item.grupo.tipo === "cliente" ? "items-start" : "items-end"}`}>
              {item.grupo.tipo !== "cliente" && (
                <span className="mb-0.5 px-1 text-[11px] leading-4 font-medium text-secundario">{traducirServidor(item.grupo.remitente)}</span>
              )}
              {item.grupo.mensajes.map((m, j) => (
                <div key={m.id} className={`flex w-full flex-col ${item.grupo.tipo === "cliente" ? "items-start" : "items-end"}`}>
                  <div id={`msg-${m.id}`} className={`flex w-full flex-col rounded-[12px] transition-colors duration-700 ${item.grupo.tipo === "cliente" ? "items-start" : "items-end"} ${destacada === m.id ? "bg-marca/15" : ""}`}>
                    <Burbuja
                      m={m}
                      tipo={item.grupo.tipo}
                      ultima={j === item.grupo.mensajes.length - 1}
                      abrirMenu={() => setMenu(menu === m.id ? null : m.id)}
                      citada={m.respondeA ? porId.get(m.respondeA) : undefined}
                      irPara={irPara}
                    />
                  </div>
                  {menu === m.id && (
                    <MenuMensagem
                      m={m}
                      lead={lead}
                      fixada={fixadaId === m.id}
                      deCliente={item.grupo.tipo === "cliente"}
                      fechar={() => setMenu(null)}
                      reencaminhar={() => setReencaminhar(textoVisivel(m).trim())}
                      aviso={setAviso}
                    />
                  )}
                </div>
              ))}
            </div>
          ),
        )}

        {escribiendo && <Escribiendo />}
        {aviso && (
          <p role="status" className="sticky bottom-2 self-center rounded-full bg-tinta px-3 py-1.5 text-[13px] text-white shadow">
            {aviso}
          </p>
        )}
        {reencaminhar && <Reencaminhar texto={reencaminhar} fechar={() => setReencaminhar(null)} aviso={setAviso} />}

        {callado === "fallo" && desde !== null && (
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 pt-1 text-[13px] leading-[18px] text-error-texto">
            <span className="flex items-center gap-1.5">
              <CircleAlert aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
              O teu assistente não respondeu · {haceCuanto(desde, new Date(ahora))}
            </span>
            <button
              type="button"
              onClick={p.contestarYo}
              className="h-8 cursor-pointer rounded-[8px] border border-linea bg-white px-3 text-[13px] font-medium text-tinta transition-colors duration-150 ease-out hover:bg-lienzo focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tinta"
            >
              Responder eu
            </button>
          </div>
        )}
        {callado === "pausa" && (
          <p className="flex items-center justify-center gap-1.5 pt-1 text-[13px] leading-[18px] text-atencion-texto">
            <CircleAlert aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
            Assistente desligado · à espera de resposta
          </p>
        )}
      </div>
    </div>
  );
}
