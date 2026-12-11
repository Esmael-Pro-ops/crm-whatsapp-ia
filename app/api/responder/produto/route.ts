import { leerCatalogoEntregas, leerLead } from "@/lib/bd";
import { configuracionParaPintar } from "@/lib/configuracion-servidor";
import { buscarProducto } from "@/lib/entregas";
import { enviarFotoProduto } from "@/lib/fotos-produtos";
import { ventana24h } from "@/lib/hilo";
import { esEjemplo } from "@/lib/negocio";
import { formatoImporte } from "@/lib/regional";

export const dynamic = "force-dynamic";

/** Mandar ao cliente a foto de um produto do catálogo (com a descrição e o preço), a partir da conversa. */
export async function POST(request: Request) {
  const c = (await request.json().catch(() => null)) as { leadId?: unknown; produto?: unknown } | null;
  const lead = await leerLead(typeof c?.leadId === "string" ? c.leadId : "");
  if (!lead) return Response.json({ ok: false, error: "Esse cliente já não existe" }, { status: 404 });
  if (lead.estado === "spam" || esEjemplo(lead) || lead.silenciadoEn) return Response.json({ ok: false, error: "Não se pode escrever a este cliente" }, { status: 409 });
  const cfg = await configuracionParaPintar();
  if (cfg.sistema.asistente.activo && lead.estado !== "persona") return Response.json({ ok: false, error: "Enquanto o assistente lhe responde, carrega primeiro em «Fico eu com ele»" }, { status: 409 });
  if (!ventana24h(lead, Date.now()).abierta) return Response.json({ ok: false, error: "Passaram 24 h desde a última mensagem dele: o WhatsApp não deixa mandar fotos" }, { status: 409 });
  const p = buscarProducto(typeof c?.produto === "string" ? c.produto : "", await leerCatalogoEntregas());
  if (!p) return Response.json({ ok: false, error: "Esse produto não está no catálogo" }, { status: 400 });
  const ok = await enviarFotoProduto(lead, p, (n) => formatoImporte(n, cfg.regional.moneda), { manual: true });
  if (!ok) return Response.json({ ok: false, error: "Não foi enviada (o produto tem foto?)" }, { status: 502 });
  return Response.json({ ok: true });
}
