"use client";

import { Copy, Forward, LoaderCircle, Mic, Pencil, SendHorizontal, Smile, Square, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

// La conversación entre el equipo y el entregador sobre una entrega: texto y audios, en los dos
// sentidos, con lo del WhatsApp: reacciones, copiar, reencaminhar, editar y apagar los propios, y
// emojis. La usan el panel (Entregas) y la página del entregador; cambia la dirección de la API.

interface Mensagem {
  id: string;
  de: "entregador" | "equipa";
  autor: string;
  texto: string;
  temAudio: boolean;
  criadoEm: number;
  editada?: boolean;
  reacoes?: { equipa?: string; entregador?: string };
}

const REACOES = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
const EMOJIS = ["😀", "😂", "😊", "😍", "😉", "😎", "🤔", "😅", "😢", "🙏", "👍", "👌", "👏", "💪", "🤝", "✅", "❌", "⚠️", "📦", "🚚", "🛵", "📍", "⏰", "💰", "💵", "🔥", "❤️", "🎉"];

async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: "no-store", ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const c = (await r.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
  if (!r.ok || c.ok === false) throw new Error(c.error ?? `Erro ${r.status}`);
  return c;
}

function emBase64(blob: Blob): Promise<string> {
  return new Promise((ok, falha) => {
    const leitor = new FileReader();
    leitor.onload = () => ok(String(leitor.result).split(",")[1] ?? "");
    leitor.onerror = () => falha(leitor.error);
    leitor.readAsDataURL(blob);
  });
}

/**
 * `base`: «/api/entregas/ID» (panel) o «/api/entregador/entregas/ID» (entregador). `eu`: quién escribe
 * aquí, para poner sus mensajes a la derecha. `recarregar` cambia cuando hay novedades (el panel).
 * `destinos`: las otras entregas a las que se puede reencaminhar un mensaje.
 */
export function ConversaEntrega({
  base,
  eu,
  recarregar,
  grande,
  destinos = [],
}: {
  base: string;
  eu: "entregador" | "equipa";
  recarregar?: unknown;
  grande?: boolean;
  destinos?: { id: string; nome: string }[];
}) {
  const [lista, setLista] = useState<Mensagem[] | null>(null);
  const [texto, setTexto] = useState("");
  const [aEnviar, setAEnviar] = useState(false);
  const [aGravar, setAGravar] = useState(false);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [menu, setMenu] = useState<string | null>(null);
  const [aEditar, setAEditar] = useState<Mensagem | null>(null);
  const [reencaminhar, setReencaminhar] = useState<Mensagem | null>(null);
  const [emojis, setEmojis] = useState(false);
  const gravador = useRef<MediaRecorder | null>(null);
  const pedacos = useRef<Blob[]>([]);
  const campo = useRef<HTMLInputElement>(null);
  const raiz = base.slice(0, base.lastIndexOf("/"));

  const ler = useCallback(async () => {
    try {
      const r = await pedir<{ mensagens: Mensagem[] }>(`${base}/mensagens`);
      setLista(r.mensagens);
    } catch {
      setLista((l) => l ?? []);
    }
  }, [base]);

  // Solo mientras la página se ve: un móvil en el bolsillo no gasta datos ni batería.
  useEffect(() => {
    void ler();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void ler();
    }, 30_000);
    const aoVoltar = () => document.visibilityState === "visible" && void ler();
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [ler, recarregar]);

  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(""), 2500);
    return () => clearTimeout(t);
  }, [aviso]);

  const enviar = async (corpo: { texto?: string; audio?: { mime: string; datos: string } }) => {
    setAEnviar(true);
    setErro("");
    try {
      const r = await pedir<{ mensagens: Mensagem[] }>(`${base}/mensagens`, { method: "POST", body: JSON.stringify(corpo) });
      setLista(r.mensagens);
      if (corpo.texto) setTexto("");
      setEmojis(false);
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setAEnviar(false);
    }
  };

  const agir = async (m: Mensagem, corpo: { acao: "editar"; texto: string } | { acao: "apagar" } | { acao: "reagir"; emoji: string }) => {
    setMenu(null);
    setErro("");
    try {
      const r = await pedir<{ mensagens: Mensagem[] }>(`${base}/mensagens/${encodeURIComponent(m.id)}`, { method: "PATCH", body: JSON.stringify(corpo) });
      setLista(r.mensagens);
      return true;
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
      return false;
    }
  };

  const gravar = async () => {
    setErro("");
    try {
      const fluxo = await navigator.mediaDevices.getUserMedia({ audio: true });
      const g = new MediaRecorder(fluxo);
      pedacos.current = [];
      g.ondataavailable = (ev) => ev.data.size > 0 && pedacos.current.push(ev.data);
      g.onstop = async () => {
        fluxo.getTracks().forEach((t) => t.stop());
        const blob = new Blob(pedacos.current, { type: g.mimeType || "audio/webm" });
        if (blob.size === 0) return;
        await enviar({ audio: { mime: blob.type || "audio/webm", datos: await emBase64(blob) } });
      };
      gravador.current = g;
      g.start();
      setAGravar(true);
    } catch {
      setErro("Não foi possível usar o microfone. Dá permissão ao navegador.");
    }
  };

  const parar = () => {
    gravador.current?.stop();
    setAGravar(false);
  };

  const porEmoji = (e: string) => {
    const n = campo.current;
    const ini = n?.selectionStart ?? texto.length;
    const fim = n?.selectionEnd ?? texto.length;
    setTexto(texto.slice(0, ini) + e + texto.slice(fim));
    requestAnimationFrame(() => {
      n?.focus();
      n?.setSelectionRange(ini + e.length, ini + e.length);
    });
  };

  const submeter = async () => {
    const t = texto.trim();
    if (aEnviar) return;
    if (aEditar) {
      if (t && (await agir(aEditar, { acao: "editar", texto: t }))) {
        setAEditar(null);
        setTexto("");
        setAviso("Mensagem editada");
      }
      return;
    }
    if (t) void enviar({ texto: t });
  };

  const hora = (ts: number) => new Date(ts).toLocaleString("pt-PT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const tamanho = grande ? "text-[15px]" : "text-[13px]";
  const botao = grande ? "size-12" : "size-9";
  const item = `flex cursor-pointer items-center gap-1.5 rounded-[8px] px-2.5 ${grande ? "h-11 text-[15px]" : "h-9 text-[13px]"} hover:bg-lienzo`;

  return (
    <div className="flex flex-col gap-2 rounded-[12px] bg-fondo/60 p-2">
      {lista && lista.length > 0 && (
        <ul className="flex max-h-80 flex-col gap-1.5 overflow-y-auto pr-0.5">
          {lista.map((m) => {
            const meu = m.de === eu;
            const minhaReacao = m.reacoes?.[eu];
            const reacoes = [m.reacoes?.entregador, m.reacoes?.equipa].filter((r): r is string => !!r);
            return (
              <li key={m.id} className={`flex max-w-[85%] flex-col ${meu ? "ml-8 items-end self-end" : "mr-8 items-start self-start"}`}>
                <div
                  role="button"
                  tabIndex={0}
                  aria-label="Opções da mensagem"
                  onKeyDown={(e) => {
                    if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && m.id !== "antigo") {
                      e.preventDefault();
                      setMenu(menu === m.id ? null : m.id);
                    }
                  }}
                  onClick={() => m.id !== "antigo" && setMenu(menu === m.id ? null : m.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (m.id !== "antigo") setMenu(m.id);
                  }}
                  className={`flex cursor-pointer flex-col gap-1 rounded-[12px] px-2.5 py-1.5 text-left shadow-[0_1px_1px_rgba(0,0,0,0.05)] transition active:scale-[0.99] ${
                    meu ? "bg-tinta text-white" : "border border-linea bg-white"
                  }`}
                >
                  <span className={`text-[11px] leading-4 ${meu ? "opacity-70" : "text-secundario"}`}>
                    {meu ? "Tu" : m.autor} · {hora(m.criadoEm)}
                    {m.editada ? " · editada" : ""}
                  </span>
                  {m.temAudio && (
                    <audio controls preload="none" src={`${base}/mensagens/${encodeURIComponent(m.id)}/audio`} onClick={(e) => e.stopPropagation()} className="h-9 w-56 max-w-full" />
                  )}
                  {m.texto && <span className={`${tamanho} whitespace-pre-wrap`}>{m.texto}</span>}
                </div>
                {reacoes.length > 0 && (
                  <span className="-mt-1.5 rounded-full border border-linea bg-white px-1.5 text-[14px] leading-5 shadow-sm" aria-label={`Reações: ${reacoes.join(" ")}`}>
                    {reacoes.join("")}
                  </span>
                )}
                {menu === m.id && (
                  <div role="menu" className="dash-entra z-10 mt-1 flex flex-col gap-1 rounded-[12px] border border-linea bg-white p-1.5 text-tinta shadow-[0_6px_20px_rgba(0,0,0,0.12)]">
                    <div className="flex items-center gap-0.5">
                      {REACOES.map((e) => (
                        <button
                          key={e}
                          type="button"
                          aria-label={`Reagir com ${e}`}
                          onClick={() => void agir(m, { acao: "reagir", emoji: minhaReacao === e ? "" : e })}
                          className={`${grande ? "size-11" : "size-9"} cursor-pointer rounded-full text-[20px] leading-none hover:bg-lienzo ${minhaReacao === e ? "bg-lienzo ring-1 ring-linea" : ""}`}
                        >
                          {e}
                        </button>
                      ))}
                      <button type="button" aria-label="Fechar" onClick={() => setMenu(null)} className="ml-1 flex size-9 cursor-pointer items-center justify-center rounded-full text-secundario hover:bg-lienzo">
                        <X className="size-4" aria-hidden />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-0.5 border-t border-linea pt-1">
                      {m.texto && (
                        <button
                          type="button"
                          className={item}
                          onClick={async () => {
                            setMenu(null);
                            try {
                              await navigator.clipboard.writeText(m.texto);
                              setAviso("Copiada");
                            } catch {
                              setAviso("Não foi possível copiar");
                            }
                          }}
                        >
                          <Copy className="size-4" aria-hidden /> Copiar
                        </button>
                      )}
                      {m.texto && destinos.length > 0 && (
                        <button
                          type="button"
                          className={item}
                          onClick={() => {
                            setMenu(null);
                            setReencaminhar(m);
                          }}
                        >
                          <Forward className="size-4" aria-hidden /> Reencaminhar
                        </button>
                      )}
                      {meu && (
                        <button
                          type="button"
                          className={item}
                          onClick={() => {
                            setMenu(null);
                            setAEditar(m);
                            setTexto(m.texto);
                            requestAnimationFrame(() => campo.current?.focus());
                          }}
                        >
                          <Pencil className="size-4" aria-hidden /> Editar
                        </button>
                      )}
                      {meu && (
                        <button type="button" className={`${item} text-error-texto`} onClick={() => void agir(m, { acao: "apagar" }).then((ok) => ok && setAviso("Mensagem apagada"))}>
                          <Trash2 className="size-4" aria-hidden /> Apagar
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {reencaminhar && (
        <div className="flex flex-col gap-1 rounded-[10px] border border-linea bg-white p-2">
          <p className={`flex items-center justify-between ${tamanho} font-medium`}>
            Reencaminhar para…
            <button type="button" aria-label="Fechar" onClick={() => setReencaminhar(null)} className="flex size-8 cursor-pointer items-center justify-center rounded-full hover:bg-lienzo">
              <X className="size-4" aria-hidden />
            </button>
          </p>
          <ul className="flex max-h-48 flex-col overflow-y-auto">
            {destinos.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  className={`w-full cursor-pointer rounded-[8px] px-2 py-2 text-left ${tamanho} hover:bg-lienzo`}
                  onClick={async () => {
                    try {
                      await pedir(`${raiz}/${encodeURIComponent(d.id)}/mensagens`, { method: "POST", body: JSON.stringify({ texto: reencaminhar.texto }) });
                      setAviso(`Reencaminhada para ${d.nome}`);
                    } catch (e) {
                      setErro(e instanceof Error ? e.message : String(e));
                    }
                    setReencaminhar(null);
                  }}
                >
                  {d.nome}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {aEditar && (
        <p className={`flex items-center gap-2 rounded-[10px] border-l-[3px] border-marca bg-white px-2.5 py-1.5 ${tamanho}`}>
          <Pencil className="size-4 shrink-0 text-secundario" aria-hidden />
          <span className="flex-1 truncate">A editar a mensagem</span>
          <button
            type="button"
            aria-label="Cancelar edição"
            onClick={() => {
              setAEditar(null);
              setTexto("");
            }}
            className="flex size-7 cursor-pointer items-center justify-center rounded-full hover:bg-lienzo"
          >
            <X className="size-4" aria-hidden />
          </button>
        </p>
      )}

      {emojis && (
        <div className={`grid gap-0.5 rounded-[10px] border border-linea bg-white p-1.5 ${grande ? "grid-cols-7" : "grid-cols-10"}`}>
          {EMOJIS.map((e) => (
            <button key={e} type="button" aria-label={e} onClick={() => porEmoji(e)} className={`${grande ? "h-11" : "h-9"} cursor-pointer rounded-[8px] text-[20px] hover:bg-lienzo`}>
              {e}
            </button>
          ))}
        </div>
      )}

      <form
        className="flex items-center gap-1.5"
        onSubmit={(ev) => {
          ev.preventDefault();
          void submeter();
        }}
      >
        <button
          type="button"
          aria-label="Emojis"
          aria-pressed={emojis}
          onClick={() => setEmojis(!emojis)}
          className={`flex ${botao} shrink-0 cursor-pointer items-center justify-center rounded-full text-secundario hover:bg-white ${emojis ? "bg-white text-tinta" : ""}`}
        >
          <Smile className="size-5" aria-hidden />
        </button>
        <input
          ref={campo}
          value={texto}
          onChange={(ev) => setTexto(ev.target.value)}
          placeholder={aEditar ? "Escreve o texto novo…" : eu === "equipa" ? "Escreve ao entregador…" : "Escreve à loja…"}
          disabled={aGravar}
          className={`min-w-0 flex-1 rounded-full border border-linea bg-white px-4 ${grande ? "py-3 text-[16px]" : "py-2 text-[14px]"}`}
        />
        {texto.trim() || aEditar ? (
          <button type="submit" disabled={aEnviar || !texto.trim()} aria-label={aEditar ? "Guardar edição" : "Enviar"} className={`flex ${botao} shrink-0 cursor-pointer items-center justify-center rounded-full bg-tinta text-white disabled:opacity-50`}>
            {aEnviar ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <SendHorizontal className="size-5" aria-hidden />}
          </button>
        ) : (
          <button
            type="button"
            disabled={aEnviar}
            onClick={() => (aGravar ? parar() : void gravar())}
            aria-label={aGravar ? "Parar e enviar o áudio" : "Gravar áudio"}
            className={`flex ${botao} shrink-0 cursor-pointer items-center justify-center rounded-full ${aGravar ? "bg-error text-white" : "bg-tinta text-white"} disabled:opacity-50`}
          >
            {aEnviar ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : aGravar ? <Square className="size-5" aria-hidden /> : <Mic className="size-5" aria-hidden />}
          </button>
        )}
      </form>
      {aGravar && <p className={`${tamanho} text-error`}>A gravar… toca no quadrado para enviar.</p>}
      {aviso && <p className={`${tamanho} text-secundario`}>{aviso}</p>}
      {erro && (
        <p role="alert" className={`${tamanho} text-error-texto`}>
          {erro}
        </p>
      )}
    </div>
  );
}
