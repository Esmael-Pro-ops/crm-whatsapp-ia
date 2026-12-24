import { fechaEn } from "@/lib/agenda";
import { guardarLancamento, leerCatalogoEntregas, leerEntregasDomicilio, leerLancamentos } from "@/lib/bd";
import { configuracionActiva } from "@/lib/configuracion-servidor";
import { calcularStock, criarAjusteStock } from "@/lib/financas";
import { normalizarTexto } from "@/lib/entregas";

export const dynamic = "force-dynamic";

const SEM_CACHE = { headers: { "Cache-Control": "no-store" } };

/**
 * {produto, quantidadeFinal}: ajuste direto do stock disponível para a quantidade certa.
 * O servidor relê os movimentos, calcula a diferença com o sinal certo (saída negativa,
 * entrada positiva) e regista um lançamento «ajuste» sem dinheiro. Igual ao atual: não
 * regista nada. Devolve antes/depois já relidos depois de guardar, para o painel mostrar
 * a quantidade que ficou — nunca se assume que guardou na direção pedida.
 */
export async function POST(request: Request) {
  const c = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!c) return Response.json({ ok: false, error: "Faltam os dados" }, { status: 400, ...SEM_CACHE });
  const { config: cfg } = await configuracionActiva();
  const hoje = fechaEn(new Date(), cfg.calendario.zona).fecha;
  const [lancamentos, entregas, catalogo] = await Promise.all([leerLancamentos(), leerEntregasDomicilio(), leerCatalogoEntregas()]);
  const produtos = catalogo.productos.map((p) => p.nombre);
  const ajuste = criarAjusteStock(lancamentos, entregas, produtos, c.produto, c.quantidadeFinal, hoje, Date.now());
  if (typeof ajuste === "string") return Response.json({ ok: false, error: ajuste }, { status: 400, ...SEM_CACHE });
  if (ajuste.lancamento) await guardarLancamento(ajuste.lancamento);
  // Releitura depois de guardar: o que o painel mostra é o stock que ficou, não o pedido.
  const depois = calcularStock(await leerLancamentos(), entregas, produtos).find(
    (s) => normalizarTexto(s.produto) === normalizarTexto(ajuste.produto),
  );
  return Response.json(
    { ok: true, produto: ajuste.produto, antes: ajuste.antes, depois: depois?.stock ?? ajuste.depois, diferenca: ajuste.diferenca, registado: !!ajuste.lancamento },
    SEM_CACHE,
  );
}
