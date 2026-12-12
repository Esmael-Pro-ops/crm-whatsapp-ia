"use client";

import { ImagePlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type CatalogoEntregas, fundirCatalogo, normalizarTexto } from "@/lib/entregas";
import { useNegocio } from "./negocio";

// Abas Catálogo (produtos e fotos) e Zonas (zonas e taxas de entrega). Saíram do fundo da aba
// Entregas para terem aba própria. Por baixo guardam no mesmo catálogo (/api/entregas/catalogo):
// ao guardar, cada aba relê o catálogo fresco e funde só a sua parte (fundirCatalogo), para
// guardar produtos nunca apagar as zonas e guardar zonas nunca apagar os produtos.

async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "content-type": "application/json", ...init?.headers }, cache: "no-store" });
  const cuerpo = (await r.json().catch(() => null)) as (T & { ok?: boolean; error?: string }) | null;
  if (!r.ok || !cuerpo || cuerpo.ok === false) throw new Error(cuerpo?.error ?? `Erro ${r.status}`);
  return cuerpo;
}

function Boton({ children, onClick, tono }: { children: React.ReactNode; onClick: () => unknown; tono?: "ok" | "mal" }) {
  const clase = tono === "ok" ? "border-ok/40 text-ok-texto hover:bg-ok/10" : tono === "mal" ? "border-error/30 text-error hover:bg-error/5" : "border-linea hover:bg-fondo";
  return (
    <button type="button" onClick={() => void onClick()} className={`cursor-pointer rounded-[8px] border bg-white px-3 py-1.5 text-[13px] leading-[18px] ${clase}`}>
      {children}
    </button>
  );
}

type FilaProducto = { nombre: string; precio: string; alias: string; descricao: string; beneficios: string; modoUso: string };
type FilaZona = { nombre: string; taxa: string; sinEntrega: boolean; alias: string };

const lista = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/** O catálogo carregado e o guardar de cada parte sobre o catálogo relido no momento de guardar. */
function useEditorCatalogo() {
  const [activo, setActivo] = useState<boolean | null>(null);
  const [productos, setProductos] = useState<FilaProducto[]>([]);
  const [zonas, setZonas] = useState<FilaZona[]>([]);
  const [mensaje, setMensaje] = useState("");
  const [fotos, setFotos] = useState<Record<string, number>>({});
  const lerFotos = () =>
    pedir<{ fotos?: Record<string, number> }>("/api/entregas/catalogo")
      .then((r) => setFotos(r.fotos ?? {}))
      .catch(() => {});

  useEffect(() => {
    pedir<{ catalogo: CatalogoEntregas; activo: boolean; fotos?: Record<string, number> }>("/api/entregas/catalogo")
      .then(({ catalogo, activo: a, fotos: f }) => {
        setActivo(a);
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

  const guardarParte = async (parte: Partial<Pick<CatalogoEntregas, "productos" | "zonas">>, feito: string) => {
    try {
      // Relê o catálogo fresco e funde só esta parte: a outra fica como está guardada agora.
      const { catalogo: actual } = await pedir<{ catalogo: CatalogoEntregas }>("/api/entregas/catalogo");
      await pedir("/api/entregas/catalogo", { method: "PUT", body: JSON.stringify({ catalogo: fundirCatalogo(actual, parte) }) });
      setActivo(true);
      setMensaje(feito);
    } catch (e) {
      setMensaje(e instanceof Error ? e.message : String(e));
    }
  };

  const guardarProdutos = () =>
    guardarParte(
      {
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
      },
      "Guardado. O assistente já marca entregas com estes preços.",
    );

  const guardarZonas = () =>
    guardarParte(
      { zonas: zonas.filter((z) => z.nombre.trim()).map((z) => ({ nombre: z.nombre.trim(), taxa: z.sinEntrega ? null : Number(z.taxa || 0), alias: lista(z.alias) })) },
      "Guardado. O assistente já marca entregas com estas taxas.",
    );

  return { activo, productos, setProductos, zonas, setZonas, mensaje, fotos, lerFotos, guardarProdutos, guardarZonas };
}

function SeloActivo({ activo }: { activo: boolean | null }) {
  if (activo === null) return null;
  return (
    <span className={`ml-2 rounded-full px-2 py-0.5 text-[12px] ${activo ? "bg-ok/12 text-ok-texto" : "bg-atencion/15 text-atencion-texto"}`}>
      {activo ? "Ativo" : "Ainda não ativo"}
    </span>
  );
}

const campo = "min-w-0 rounded-[8px] border border-linea px-2.5 py-1.5 text-[14px]";

export function VistaCatalogo() {
  const { moneda } = useNegocio();
  const { activo, productos, setProductos, mensaje, fotos, lerFotos, guardarProdutos } = useEditorCatalogo();

  return (
    <section className="flex flex-col gap-4" aria-label="Catálogo">
      <div className="rounded-[12px] border border-linea bg-white">
        <p className="px-4 py-3 text-[15px] font-medium">
          Catálogo: produtos <SeloActivo activo={activo} />
        </p>
        <div className="flex flex-col gap-5 border-t border-linea px-4 py-4">
          {!activo && (
            <p className="text-[13px] leading-[18px] text-secundario">
              Revê os produtos e as taxas (na aba Zonas) e carrega em «Guardar e ativar». A partir daí o assistente marca entregas (dia, hora e local escolhidos pelo cliente) em vez de propor horários da agenda.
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

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void guardarProdutos()} className="cursor-pointer rounded-[8px] bg-tinta px-4 py-2 text-[14px] font-medium text-white">
              {activo ? "Guardar" : "Guardar e ativar"}
            </button>
            {mensaje && <p className="text-[13px] text-secundario">{mensaje}</p>}
          </div>
        </div>
      </div>
    </section>
  );
}

export function VistaZonas() {
  const { activo, zonas, setZonas, mensaje, guardarZonas } = useEditorCatalogo();

  return (
    <section className="flex flex-col gap-4" aria-label="Zonas de entrega">
      <div className="rounded-[12px] border border-linea bg-white">
        <p className="px-4 py-3 text-[15px] font-medium">
          Zonas de entrega <SeloActivo activo={activo} />
        </p>
        <div className="flex flex-col gap-5 border-t border-linea px-4 py-4">
          {!activo && (
            <p className="text-[13px] leading-[18px] text-secundario">
              Revê as zonas e as taxas e carrega em «Guardar e ativar». A partir daí o assistente marca entregas (dia, hora e local escolhidos pelo cliente) em vez de propor horários da agenda.
            </p>
          )}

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
            <button type="button" onClick={() => void guardarZonas()} className="cursor-pointer rounded-[8px] bg-tinta px-4 py-2 text-[14px] font-medium text-white">
              {activo ? "Guardar" : "Guardar e ativar"}
            </button>
            {mensaje && <p className="text-[13px] text-secundario">{mensaje}</p>}
          </div>
        </div>
      </div>
    </section>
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
