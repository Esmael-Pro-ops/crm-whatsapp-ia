import { apagarFotoProduto, guardarFotoProduto, leerFotoProduto } from "@/lib/bd";
import { chaveProduto, FORMATOS_FOTO_PRODUTO, MAXIMO_FOTO_PRODUTO } from "@/lib/fotos-produtos";
import { cabecerasMidia } from "@/lib/midias";

export const dynamic = "force-dynamic";

// A foto de um produto do catálogo: ver (?produto=), pôr ou trocar (POST) e tirar (DELETE).

const erro = (status: number, mensagem: string) => Response.json({ ok: false, error: mensagem }, { status });

export async function GET(request: Request) {
  const produto = new URL(request.url).searchParams.get("produto") ?? "";
  const foto = produto ? await leerFotoProduto(chaveProduto(produto)) : null;
  if (!foto) return new Response("Sem foto", { status: 404 });
  return new Response(Buffer.from(foto.datos), { headers: cabecerasMidia(foto.mime, produto) });
}

export async function POST(request: Request) {
  const c = (await request.json().catch(() => null)) as { produto?: unknown; mime?: unknown; datos?: unknown } | null;
  const produto = typeof c?.produto === "string" ? c.produto.trim() : "";
  if (!produto) return erro(400, "Escolhe o produto");
  const mime = typeof c?.mime === "string" ? c.mime.toLowerCase() : "";
  if (!FORMATOS_FOTO_PRODUTO.test(mime)) return erro(400, "A foto tem de ser JPG ou PNG");
  const datos = new Uint8Array(Buffer.from(typeof c?.datos === "string" ? c.datos : "", "base64"));
  if (datos.byteLength === 0) return erro(400, "A foto está vazia");
  if (datos.byteLength > MAXIMO_FOTO_PRODUTO) return erro(400, "A foto passa de 5 MB");
  await guardarFotoProduto(chaveProduto(produto), mime, datos);
  return Response.json({ ok: true });
}

export async function DELETE(request: Request) {
  const produto = new URL(request.url).searchParams.get("produto") ?? "";
  if (!produto) return erro(400, "Escolhe o produto");
  await apagarFotoProduto(chaveProduto(produto));
  return Response.json({ ok: true });
}
