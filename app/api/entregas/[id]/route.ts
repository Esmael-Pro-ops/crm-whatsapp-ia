import { fechaEn } from "@/lib/agenda";
import { desfazerEntregaDomicilio, editarEntregaDomicilio, eliminarEntregaDomicilio, leerCatalogoEntregas, leerEntregaDomicilio, leerEntregadores, remarcarEntregaDomicilio, editarProdutosEntrega } from "@/lib/bd";
import { itensDeCorpo } from "@/lib/entregador-servidor";
import { avisarCambioAoEntregador } from "@/lib/push";
import { erroRemarcar, trocaLocalEntrega, validarReparticaoPagamento, ESTADOS_ENTREGA, type EstadoEntregaDomicilio, horaValida, type Pagamento, PAGAMENTOS } from "@/lib/entregas";

const DIA = /^\d{4}-\d{2}-\d{2}$/;

/** El equipo cambia una entrega: desenlace, motivo, pago, día, hora o local. */
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const c = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!c) return Response.json({ ok: false, error: "Falta el cuerpo" }, { status: 400 });
  if (c.desfazer === true) {
    const r = await desfazerEntregaDomicilio(id);
    if (!r) return Response.json({ ok: false, error: "No existe" }, { status: 404 });
    if (r.resultado === "conflito") return Response.json({ ok: false, error: "A entrega mudou entretanto: já não dá para desfazer essa ação." }, { status: 409 });
    void avisarCambioAoEntregador(r.entrega, "Entrega corrigida").catch(() => {});
    return Response.json({ ok: true, entrega: r.entrega, resultado: r.resultado });
  }
  if (c.remarcarPara !== undefined) {
    if (typeof c.remarcarPara !== "string" || !DIA.test(c.remarcarPara)) return Response.json({ ok: false, error: "Escolhe o novo dia" }, { status: 400 });
    const horaNova = c.remarcarHora === undefined || c.remarcarHora === null || c.remarcarHora === "" ? null : c.remarcarHora;
    if (horaNova !== null && (typeof horaNova !== "string" || !horaValida(horaNova))) return Response.json({ ok: false, error: "Escolhe uma hora válida" }, { status: 400 });
    const motivo = typeof c.motivo === "string" && c.motivo.trim() ? c.motivo.trim().slice(0, 500) : null;
    const actualRemarcar = await leerEntregaDomicilio(id);
    if (!actualRemarcar) return Response.json({ ok: false, error: "No existe" }, { status: 404 });
    const erro = erroRemarcar(actualRemarcar, c.remarcarPara, horaNova, fechaEn(new Date(), "Africa/Luanda"));
    if (erro) return Response.json({ ok: false, error: erro }, { status: 400 });
    const nova = await remarcarEntregaDomicilio(id, c.remarcarPara, motivo, Date.now(), null, horaNova);
    if (!nova) return Response.json({ ok: false, error: "No existe" }, { status: 404 });
    void avisarCambioAoEntregador(nova, "Entrega remarcada").catch(() => {});
    return Response.json({ ok: true, entrega: nova });
  }
  if (c.itens !== undefined || c.produto !== undefined) {
    // Editar produtos: trocar, quantidades, adicionar adicionais e eliminar linhas erradas.
    // Só agendada/em rota; entregue/cancelada/remarcada corrige-se primeiro o estado.
    const actualProdutos = await leerEntregaDomicilio(id);
    if (!actualProdutos) return Response.json({ ok: false, error: "No existe" }, { status: 404 });
    const corpo = c.itens !== undefined ? c : { itens: [{ produto: c.produto, quantidade: c.quantidade, preco: c.preco }] };
    const itens = itensDeCorpo(corpo, await leerCatalogoEntregas(), actualProdutos, true);
    if (typeof itens === "string") return Response.json({ ok: false, error: itens }, { status: 400 });
    const entrega = await editarProdutosEntrega(id, itens, "Loja");
    if (!entrega) return Response.json({ ok: false, error: "Só dá para editar os produtos de uma entrega agendada ou em rota. Se já foi entregue ou cancelada, corrige primeiro o estado." }, { status: 409 });
    void avisarCambioAoEntregador(entrega, "Produtos alterados").catch(() => {});
    return Response.json({ ok: true, entrega });
  }
  if (c.local !== undefined) {
    // Trocar o local de uma entrega agendada: zona escolhida (ou detetada pelo texto) manda
    // na taxa e o total acompanha. Entregue/cancelada recusa — corrige-se primeiro o estado.
    if (typeof c.local !== "string" || c.local.length > 300) return Response.json({ ok: false, error: "Escreve o novo local de entrega." }, { status: 400 });
    const zonaNome = c.zona === undefined || c.zona === null || c.zona === "" ? null : c.zona;
    if (zonaNome !== null && typeof zonaNome !== "string") return Response.json({ ok: false, error: "Escolhe uma zona válida." }, { status: 400 });
    const actual = await leerEntregaDomicilio(id);
    if (!actual) return Response.json({ ok: false, error: "No existe" }, { status: 404 });
    const r = trocaLocalEntrega(actual, c.local, zonaNome, await leerCatalogoEntregas());
    if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: actual.estado === "agendada" || actual.estado === "em_rota" ? 400 : 409 });
    const entrega = await editarEntregaDomicilio(id, { local: r.local, zona: r.zona, taxa: r.taxa, taxaExtra: r.taxaExtra, total: r.total, localPorConfirmar: false });
    if (!entrega) return Response.json({ ok: false, error: "No existe" }, { status: 404 });
    void avisarCambioAoEntregador(entrega, "Local alterado").catch(() => {});
    return Response.json({ ok: true, entrega });
  }
  const cambios: Parameters<typeof editarEntregaDomicilio>[1] = {};
  if (c.estado !== undefined) {
    if (!ESTADOS_ENTREGA.includes(c.estado as EstadoEntregaDomicilio)) return Response.json({ ok: false, error: "Estado no válido" }, { status: 400 });
    cambios.estado = c.estado as EstadoEntregaDomicilio;
  }
  if (c.pagamentos !== undefined) {
    // Pagamento dividido (ou correção dele numa já entregue): a soma tem de bater com o
    // total atual da entrega; o método principal acompanha para compatibilidade.
    if (c.pagamentos === null) {
      cambios.pagamentos = null;
    } else {
      const actual = await leerEntregaDomicilio(id);
      if (!actual) return Response.json({ ok: false, error: "No existe" }, { status: 404 });
      const r = validarReparticaoPagamento(c.pagamentos, actual.total);
      if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: 400 });
      cambios.pagamentos = r.pagamentos;
      cambios.pagamento = r.pagamento;
    }
  } else if (c.pagamento !== undefined) {
    if (c.pagamento !== null && !PAGAMENTOS.includes(c.pagamento as Pagamento)) return Response.json({ ok: false, error: "Pago no válido" }, { status: 400 });
    cambios.pagamento = c.pagamento as Pagamento | null;
    // Método único outra vez: a repartição dividida sai, para não contar duas vezes.
    cambios.pagamentos = null;
  }
  if (c.motivo !== undefined) {
    if (c.motivo !== null && (typeof c.motivo !== "string" || c.motivo.length > 500)) return Response.json({ ok: false, error: "Motivo no válido" }, { status: 400 });
    cambios.motivo = (c.motivo as string | null) || null;
  }
  // Quem fez a entrega: conta no resumo dele, no que recebe ao domingo e no dinheiro em mão.
  if (c.entregador !== undefined) {
    if (c.entregador !== null && (typeof c.entregador !== "string" || c.entregador.trim().length > 60)) return Response.json({ ok: false, error: "Entregador não válido" }, { status: 400 });
    cambios.entregador = typeof c.entregador === "string" && c.entregador.trim() ? c.entregador.trim() : null;
  }
  if (cambios.estado && ["entregue", "cancelada", "imprevisto"].includes(cambios.estado) && cambios.entregador === undefined) {
    // Fechada no painel sem dizer quem: se só há um entregador, foi ele.
    const actual = await leerEntregaDomicilio(id);
    const todos = await leerEntregadores();
    if (actual && !(actual.entregador ?? "").trim() && todos.length === 1) cambios.entregador = todos[0].nombre;
  }
  if (c.dia !== undefined) {
    if (typeof c.dia !== "string" || !DIA.test(c.dia)) return Response.json({ ok: false, error: "Día no válido" }, { status: 400 });
    cambios.dia = c.dia;
  }
  if (c.hora !== undefined) {
    if (typeof c.hora !== "string" || !horaValida(c.hora)) return Response.json({ ok: false, error: "Hora no válida" }, { status: 400 });
    cambios.hora = c.hora;
  }
  const entrega = await editarEntregaDomicilio(id, cambios);
  if (!entrega) return Response.json({ ok: false, error: "No existe" }, { status: 404 });
  // El entregador se entera si le cambian el día, la hora o el sitio, o si se anula.
  if ((c.dia !== undefined || c.hora !== undefined) && entrega.estado === "agendada") {
    void avisarCambioAoEntregador(entrega, "Entrega alterada").catch(() => {});
  } else if (cambios.estado === "cancelada") {
    void avisarCambioAoEntregador(entrega, "Entrega cancelada").catch(() => {});
  } else if (cambios.estado === "agendada") {
    void avisarCambioAoEntregador(entrega, "Entrega voltou a agendada").catch(() => {});
  }
  return Response.json({ ok: true, entrega });
}

/**
 * Eliminar por completo um agendamento (só painel: esta rota exige a sessão da equipa no
 * proxy; a app do entregador tem as suas rotas e não apaga entregas). «Entregue» recusa:
 * primeiro Desfazer/corrigir o estado. Duplo clique devolve «ja_eliminada» sem erro.
 */
export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const r = await eliminarEntregaDomicilio(id);
  if (!r) return Response.json({ ok: false, error: "No existe" }, { status: 404 });
  if (r.resultado === "recusada") {
    return Response.json(
      { ok: false, error: "Uma entrega entregue ou em rota não se elimina direto. Primeiro usa Desfazer ou corrige o estado, depois elimina." },
      { status: 409 },
    );
  }
  if (r.resultado === "eliminada" && r.entrega) {
    void avisarCambioAoEntregador(r.entrega, "Entrega eliminada").catch(() => {});
  }
  return Response.json({ ok: true, resultado: r.resultado });
}
