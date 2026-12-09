import { createReadStream, statSync } from "node:fs";
import { Readable } from "node:stream";
import { ultimaCopia } from "@/lib/copias";

export const dynamic = "force-dynamic";

/** La copia de seguridad más nueva (modo servidor), para guardarla en el ordenador. */
export async function GET() {
  const copia = ultimaCopia();
  if (!copia) return new Response("Ainda não há nenhuma cópia (só existem no modo servidor, uma por dia).", { status: 404 });
  const tamanho = statSync(copia.ruta).size;
  return new Response(Readable.toWeb(createReadStream(copia.ruta)) as ReadableStream, {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Length": String(tamanho),
      "Content-Disposition": `attachment; filename="${copia.nombre}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
