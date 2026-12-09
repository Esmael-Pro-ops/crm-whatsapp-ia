import { fechaEn } from "@/lib/agenda";
import { apagarLancamento, dinheiroDosEntregadores, guardarLancamento, leerCatalogoEntregas, leerEntregasDomicilio, leerLancamentos } from "@/lib/bd";
import { configuracionActiva } from "@/lib/configuracion-servidor";
import { calcularStock, lancamentoDeCorpo, resumirFinancas, saldoDeCaixa } from "@/lib/financas";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };
const MES = /^\d{4}-\d{2}$/;

function ultimoDia(mes: string): string {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
}

/** ?mes=AAAA-MM (por defecto, el de hoy): el resumen del mes, sus lanzamientos, el saldo y el stock. */
export async function GET(request: Request) {
  const { config } = await configuracionActiva();
  const hoy = fechaEn(new Date(), config.calendario.zona).fecha;
  const pedido = new URL(request.url).searchParams.get("mes") ?? "";
  const mes = MES.test(pedido) ? pedido : hoy.slice(0, 7);
  const desde = `${mes}-01`;
  const hasta = ultimoDia(mes);
  const [todos, entregas, catalogo, dinheiro] = await Promise.all([leerLancamentos(), leerEntregasDomicilio(), leerCatalogoEntregas(), dinheiroDosEntregadores()]);
  return Response.json(
    {
      ok: true,
      mes,
      moneda: config.regional.moneda,
      resumo: resumirFinancas(todos, entregas, desde, hasta),
      lancamentos: todos.filter((l) => l.data >= desde && l.data <= hasta),
      saldoCaixa: saldoDeCaixa(todos, entregas),
      comEntregadores: dinheiro.reduce((s, d) => s + Math.max(0, d.emMao), 0),
      stock: calcularStock(todos, entregas, catalogo.productos.map((p) => p.nombre)),
      produtos: catalogo.productos.map((p) => p.nombre),
      fornecedores: [...new Set(todos.map((l) => l.fornecedor).filter(Boolean))].slice(0, 50),
    },
    SEM_CACHE,
  );
}

/** Un lanzamiento nuevo o corregido. */
export async function POST(request: Request) {
  const l = lancamentoDeCorpo(await request.json().catch(() => null), Date.now());
  if (typeof l === "string") return Response.json({ ok: false, error: l }, { status: 400, ...SEM_CACHE });
  await guardarLancamento(l);
  return Response.json({ ok: true, lancamento: l }, SEM_CACHE);
}

/** ?id=…: borra un lanzamiento. */
export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!(await apagarLancamento(id))) return Response.json({ ok: false, error: "Esse lançamento já não existe" }, { status: 404, ...SEM_CACHE });
  return Response.json({ ok: true }, SEM_CACHE);
}
