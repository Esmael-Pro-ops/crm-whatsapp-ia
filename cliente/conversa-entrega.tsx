"use client";

import { LoaderCircle, Mic, SendHorizontal, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

// La conversación entre el equipo y el entregador sobre una entrega: texto y audios, en los dos
// sentidos. La usan el panel (Entregas) y la página del entregador; cambia la dirección de la API.

interface Mensagem {
  id: string;
  de: "entregador" | "equipa";
  autor: string;
  texto: string;
  temAudio: boolean;
  criadoEm: number;
}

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
 */
export function ConversaEntrega({ base, eu, recarregar, grande }: { base: string; eu: "entregador" | "equipa"; recarregar?: unknown; grande?: boolean }) {
  const [lista, setLista] = useState<Mensagem[] | null>(null);
  const [texto, setTexto] = useState("");
  const [aEnviar, setAEnviar] = useState(false);
  const [aGravar, setAGravar] = useState(false);
  const [erro, setErro] = useState("");
  const gravador = useRef<MediaRecorder | null>(null);
  const pedacos = useRef<Blob[]>([]);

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

  const enviar = async (corpo: { texto?: string; audio?: { mime: string; datos: string } }) => {
    setAEnviar(true);
    setErro("");
    try {
      const r = await pedir<{ mensagens: Mensagem[] }>(`${base}/mensagens`, { method: "POST", body: JSON.stringify(corpo) });
      setLista(r.mensagens);
      if (corpo.texto) setTexto("");
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setAEnviar(false);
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

  const hora = (ts: number) => new Date(ts).toLocaleString("pt-PT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const tamanho = grande ? "text-[15px]" : "text-[13px]";
  const botao = grande ? "size-12" : "size-9";

  return (
    <div className="flex flex-col gap-2 rounded-[10px] bg-fondo/60 p-2">
      {lista && lista.length > 0 && (
        <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
          {lista.map((m) => {
            const meu = m.de === eu;
            return (
              <li key={m.id} className={`flex flex-col gap-1 rounded-[10px] px-2.5 py-1.5 ${meu ? "ml-8 self-end bg-tinta text-white" : "mr-8 self-start border border-linea bg-white"} max-w-[85%]`}>
                <span className={`text-[11px] leading-4 ${meu ? "opacity-70" : "text-secundario"}`}>
                  {meu ? "Tu" : m.autor} · {hora(m.criadoEm)}
                </span>
                {m.temAudio && <audio controls preload="none" src={`${base}/mensagens/${encodeURIComponent(m.id)}/audio`} className="h-9 w-56 max-w-full" />}
                {m.texto && <span className={`${tamanho} whitespace-pre-wrap`}>{m.texto}</span>}
              </li>
            );
          })}
        </ul>
      )}
      <form
        className="flex items-center gap-1.5"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (texto.trim() && !aEnviar) void enviar({ texto: texto.trim() });
        }}
      >
        <input
          value={texto}
          onChange={(ev) => setTexto(ev.target.value)}
          placeholder={eu === "equipa" ? "Escreve ao entregador…" : "Escreve à loja…"}
          disabled={aGravar}
          className={`min-w-0 flex-1 rounded-[10px] border border-linea bg-white px-3 ${grande ? "py-3 text-[16px]" : "py-1.5 text-[14px]"}`}
        />
        {texto.trim() ? (
          <button type="submit" disabled={aEnviar} aria-label="Enviar" className={`flex ${botao} shrink-0 cursor-pointer items-center justify-center rounded-full bg-tinta text-white disabled:opacity-50`}>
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
      {aGravar && <p className={`${tamanho} text-error`}>A gravar… toca no quadrado para parar e enviar.</p>}
      {erro && (
        <p role="alert" className={`${tamanho} text-error-texto`}>
          {erro}
        </p>
      )}
    </div>
  );
}
