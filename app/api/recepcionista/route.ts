import { resumoRecepcionista } from "@/lib/recepcionista";

/** Chamadas da recepcionista e minutos usados no mês (só com sessão do painel). */
export async function GET() {
  const resumo = await resumoRecepcionista();
  return Response.json({ ok: true, ...resumo });
}
