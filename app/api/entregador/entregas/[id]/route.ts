import { fechaEn } from "@/lib/agenda";
import { definirTaxaExtra, desfazerEntregaDomicilio, editarEntregaDomicilio, leerCatalogoEntregas, leerEntregaDomicilio, remarcarEntregaDomicilio, editarProdutosEntrega } from "@/lib/bd";
import { entregadorDePeticion, itensDeCorpo, SIN_ENTREGADOR } from "@/lib/entregador-servidor";
import { erroRemarcar, horaValida, resumoItens, trocaLocalEntrega, validarReparticaoPagamento, type Pagamento, PAGAMENTOS } from "@/lib/entregas";
import { avisarDesfecho, avisarPush, avisarTaxaExtra } from "@/lib/push";

export const dynamic = "force-dynamic";

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const DESFECHOS = ["em_rota", "entregue", "cancelada", "imprevisto", "agendada"] as const;

/** El entregador cierra una entrega: salió, entregada (con pago), cancelada, imprevisto o remarcada. */
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const entregador = await entregadorDePeticion(request);
  if (!entregador) return SIN_ENTREGADOR();
  const { id } = await ctx.params;
  const c = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!c) return Response.json({ ok: false, error: "Faltam os dados" }, { status: 400 });
  const actual = await leerEntregaDomicilio(id);
  if (!actual) return Response.json({ ok: false, error: "Essa entrega não existe" }, { status: 404 });
  const motivo = typeof c.motivo === "string" && c.motivo.trim() ? `${c.motivo.trim().slice(0, 500)} (${entregador.nombre})` : null;

  // Editar produtos no sítio: trocar, quantidades, adicionar adicionais e eliminar linhas
  // erradas. Preço do catálogo (o já combinado fica); só agendada/em rota.
  if (c.itens !== undefined || c.produto !== undefined) {
    const corpo = c.itens !== undefined ? c : { itens: [{ produto: c.produto, quantidade: c.quantidade }] };
    const itens = itensDeCorpo(corpo, await leerCatalogoEntregas(), actual);
    if (typeof itens === "string") return Response.json({ ok: false, error: itens }, { status: 400 });
    const entrega = await editarProdutosEntrega(id, itens, entregador.nombre);
    if (!entrega) return Response.json({ ok: false, error: "Só dá para editar os produtos de uma entrega agendada ou em rota. Se já foi entregue ou cancelada, corrige primeiro o estado." }, { status: 409 });
    void avisarPush({ a: "equipo" }, { titulo: `Produtos alterados: ${entrega.nombre}`, cuerpo: `${entregador.nombre}: ${resumoItens(entrega)} · total ${entrega.total} Kz`, url: "/panel#entregas", tag: `produtos-${id}` });
    return Response.json({ ok: true, entrega });
  }

  // Tasa adicional en el sitio (cliente lejos u otro sitio): se suma al total a cobrar.
  if (c.taxaExtra !== undefined) {
    const valor = typeof c.taxaExtra === "number" && Number.isInteger(c.taxaExtra) ? c.taxaExtra : NaN;
    if (!(valor >= 0 && valor <= 100_000)) return Response.json({ ok: false, error: "Escreve a taxa em Kz (de 0 a 100 000)" }, { status: 400 });
    const entrega = await definirTaxaExtra(id, valor, entregador.nombre, typeof c.motivo === "string" && c.motivo.trim() ? c.motivo.trim().slice(0, 200) : null);
    if (!entrega) return Response.json({ ok: false, error: "Só dá para mudar a taxa antes de entregar" }, { status: 409 });
    void avisarTaxaExtra(entrega, entregador.nombre).catch(() => {});
    return Response.json({ ok: true, entrega });
  }

  if (c.desfazer === true) {
    const r = await desfazerEntregaDomicilio(id);
    if (!r) return Response.json({ ok: false, error: "Essa entrega não existe" }, { status: 404 });
    if (r.resultado === "conflito") return Response.json({ ok: false, error: "A entrega mudou entretanto: já não dá para desfazer essa ação." }, { status: 409 });
    return Response.json({ ok: true, entrega: r.entrega, resultado: r.resultado });
  }
  if (c.remarcarPara !== undefined) {
    if (typeof c.remarcarPara !== "string" || !DIA.test(c.remarcarPara)) return Response.json({ ok: false, error: "Escolhe o novo dia" }, { status: 400 });
    const horaNova = c.remarcarHora === undefined || c.remarcarHora === null || c.remarcarHora === "" ? null : c.remarcarHora;
    if (horaNova !== null && (typeof horaNova !== "string" || !horaValida(horaNova))) return Response.json({ ok: false, error: "Escolhe uma hora válida" }, { status: 400 });
    const erro = erroRemarcar(actual, c.remarcarPara, horaNova, fechaEn(new Date(), "Africa/Luanda"));
    if (erro) return Response.json({ ok: false, error: erro }, { status: 400 });
    const nova = await remarcarEntregaDomicilio(id, c.remarcarPara, motivo, Date.now(), entregador.nombre, horaNova);
    if (!nova) return Response.json({ ok: false, error: "Não deu para remarcar essa entrega." }, { status: 409 });
    void avisarDesfecho({ ...actual, motivo }, entregador.nombre, c.remarcarPara, nova.hora).catch(() => {});
    return Response.json({ ok: true, entrega: nova });
  }

  // Trocar o local combinado com o cliente: zona escolhida/detetada manda na taxa e no total.
  if (c.local !== undefined) {
    if (typeof c.local !== "string" || c.local.length > 300) return Response.json({ ok: false, error: "Escreve o novo local de entrega." }, { status: 400 });
    const zonaNome = c.zona === undefined || c.zona === null || c.zona === "" ? null : c.zona;
    if (zonaNome !== null && typeof zonaNome !== "string") return Response.json({ ok: false, error: "Escolhe uma zona válida." }, { status: 400 });
    const r = trocaLocalEntrega(actual, c.local, zonaNome, await leerCatalogoEntregas());
    if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: actual.estado === "agendada" || actual.estado === "em_rota" ? 400 : 409 });
    const entrega = await editarEntregaDomicilio(id, { local: r.local, zona: r.zona, taxa: r.taxa, taxaExtra: r.taxaExtra, total: r.total, localPorConfirmar: false });
    if (!entrega) return Response.json({ ok: false, error: "Essa entrega não existe" }, { status: 404 });
    void avisarPush({ a: "equipo" }, { titulo: `Local alterado: ${entrega.nombre}`, cuerpo: `${entregador.nombre}: ${entrega.local} (${entrega.zona}) · total ${entrega.total} Kz`, url: "/panel#entregas", tag: `local-${id}` });
    return Response.json({ ok: true, entrega });
  }

  // Corrigir só o pagamento de uma já entregue (dividido ou método único), sem mexer no
  // estado: as contas derivam da entrega, por isso os fragmentos acompanham sozinhos e a
  // compra à Meta não se repete.
  if (c.estado === undefined && (c.pagamentos !== undefined || c.pagamento !== undefined)) {
    if (actual.estado !== "entregue") return Response.json({ ok: false, error: "Só dá para corrigir o pagamento de uma entrega já entregue." }, { status: 409 });
    if (c.pagamentos !== undefined && c.pagamentos !== null) {
      const r = validarReparticaoPagamento(c.pagamentos, actual.total);
      if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: 400 });
      const entrega = await editarEntregaDomicilio(id, { pagamento: r.pagamento, pagamentos: r.pagamentos, entregador: entregador.nombre });
      if (entrega) void avisarDesfecho(entrega, entregador.nombre).catch(() => {});
      return Response.json({ ok: true, entrega });
    }
    if (!PAGAMENTOS.includes(c.pagamento as Pagamento)) return Response.json({ ok: false, error: "Diz como o cliente pagou" }, { status: 400 });
    const entrega = await editarEntregaDomicilio(id, { pagamento: c.pagamento as Pagamento, pagamentos: null, entregador: entregador.nombre });
    if (entrega) void avisarDesfecho(entrega, entregador.nombre).catch(() => {});
    return Response.json({ ok: true, entrega });
  }
  if (!DESFECHOS.includes(c.estado as (typeof DESFECHOS)[number])) return Response.json({ ok: false, error: "Estado não válido" }, { status: 400 });
  const estado = c.estado as (typeof DESFECHOS)[number];
  let pagamento: Pagamento | null | undefined;
  let pagamentos: Partial<Record<Pagamento, number>> | null | undefined;
  if (estado === "entregue") {
    if (c.pagamentos !== undefined && c.pagamentos !== null) {
      const r = validarReparticaoPagamento(c.pagamentos, actual.total);
      if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: 400 });
      pagamento = r.pagamento;
      pagamentos = r.pagamentos;
    } else {
      if (!PAGAMENTOS.includes(c.pagamento as Pagamento)) return Response.json({ ok: false, error: "Diz como o cliente pagou" }, { status: 400 });
      pagamento = c.pagamento as Pagamento;
      pagamentos = null;
    }
  }
  // Corrigir uma entregue (tirar de entregue) não exige motivo; fechar uma aberta, sim.
  if ((estado === "cancelada" || estado === "imprevisto") && !motivo && actual.estado !== "entregue") {
    return Response.json({ ok: false, error: "Escreve o motivo (ou grava um áudio e escreve uma palavra)" }, { status: 400 });
  }
  const entrega = await editarEntregaDomicilio(id, { estado, entregador: entregador.nombre, ...(pagamento ? { pagamento, pagamentos } : {}), ...(estado !== "entregue" && actual.estado === "entregue" ? { pagamento: null, pagamentos: null } : {}), ...(motivo ? { motivo } : {}) });
  if (entrega) void avisarDesfecho(entrega, entregador.nombre).catch(() => {});
  return Response.json({ ok: true, entrega });
}
