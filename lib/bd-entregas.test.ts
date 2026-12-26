import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ajustarFechoPendente,
  dinheiroDaEmpresa,
  fechoPendenteTpa,
  registarFechoTpa,
  semearBaseFechoPendente,
  dinheiroDoEntregador,
  dinheiroDosEntregadores,
  registarAcertoParcial,
  apagarLancamento,
  guardarConfigFinancas,
  leerConfigFinancas,
  apagarPagamentoDespesaFixa,
  pagarDespesaFixa,
  leerLancamentos,
  leerPagamentosEntregador,
  registrarPagamentoEntregadorComDespesa,
  registarDeposito,
  definirTaxaExtra,
  desfazerEntregaDomicilio,
  editarEntregaDomicilio,
  eliminarEntregaDomicilio,
  zerarDinheiroEntregador,
  guardarAjustes,
  guardarCatalogoEntregas,
  guardarMutaciones,
  leerCatalogoEntregas,
  leerCatalogoEntregasActivo,
  leerEntregasDomicilio,
  leerLead,
  leerPedidoActivo,
  lembretePorResponder,
  libertarMensagemAutomatica,
  reclamarMensagemAutomatica,
  registarRespostaLembrete,
  registarResultadoAutomatica,
  reiniciarBd,
  reintentarComprasMeta,
  remarcarEntregaDomicilio,
} from "./bd";
import { CATALOGO_POR_DEFECTO, trocaLocalEntrega, type Entrega } from "./entregas";
import { calcularStock, criarAjusteStock, criarMovimentoRedotPay, ganhosDosEntregadores, saldoRedotPayCentimos } from "./financas";
import { crearLead } from "./negocio";

const lead = crearLead({ telefono: "244923000000", perfilId: "p", perfilNombre: "E.I Store", nombre: "Ana", origen: "whatsapp", creadoEn: 1 });

function entrega(campos: Partial<Entrega> = {}): Entrega {
  return {
    id: "e1", leadId: lead.id, nombre: "Ana", telefono: lead.telefono, producto: "Sabão preto", cantidad: 1, precio: 6000, subtotal: 6000,
    zona: "Lobito", taxa: 3000, total: 9000, dia: "2026-12-07", hora: "15:00", local: "Lobito", localPorConfirmar: false,
    estado: "agendada", motivo: null, pagamento: null, audio: null, creadoEn: 10, actualizadoEn: 10, ...campos,
  };
}

beforeEach(async () => {
  await guardarAjustes({ leadsPrueba: false });
  await reiniciarBd();
});

describe("entregas a domicilio en la base de datos", () => {
  it("guarda la entrega, la lee por día y deja actividad", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    const del7 = await leerEntregasDomicilio({ dia: "2026-12-07" });
    expect(del7).toHaveLength(1);
    expect(del7[0]).toMatchObject({ total: 9000, taxa: 3000, hora: "15:00", estado: "agendada" });
    expect(await leerEntregasDomicilio({ dia: "2026-12-08" })).toHaveLength(0);
    expect((await leerPedidoActivo(lead.id))?.id).toBe("e1");
    expect((await leerLead(lead.id))?.actividad?.some((a) => a.texto.startsWith("Entrega marcada"))).toBe(true);
  });

  it("una entrega nueva sustituye a la agendada anterior", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "e2", dia: "2026-12-08", creadoEn: 20, actualizadoEn: 20 }) }]);
    const todas = await leerEntregasDomicilio();
    expect(todas.find((e) => e.id === "e1")?.estado).toBe("cancelada");
    expect((await leerPedidoActivo(lead.id))?.id).toBe("e2");
  });

  it("repetir el lote no duplica", async () => {
    const lote = [{ t: "lead" as const, lead }, { t: "pedido" as const, entrega: entrega() }];
    await guardarMutaciones(lote);
    await guardarMutaciones(lote);
    expect(await leerEntregasDomicilio()).toHaveLength(1);
  });

  it("cancelar la anula", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    await guardarMutaciones([{ t: "pedidoCancelar", leadId: lead.id, ts: 30 }]);
    expect(await leerPedidoActivo(lead.id)).toBeNull();
  });

  it("el entregador marca el desenlace y el pago", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    const e = await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "tpa" }, 40);
    expect(e).toMatchObject({ estado: "entregue", pagamento: "tpa", actualizadoEn: 40 });
    expect(await editarEntregaDomicilio("no-existe", { estado: "entregue" })).toBeNull();
  });

  it("borrar el cliente borra sus entregas", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    await reiniciarBd(undefined, { ejemplos: false });
    expect(await leerEntregasDomicilio()).toHaveLength(0);
  });
});

describe("catálogo de entregas", () => {
  it("sin catálogo guardado, las entregas están apagadas", async () => {
    expect(await leerCatalogoEntregasActivo()).toBeNull();
    expect(await leerCatalogoEntregas()).toEqual(CATALOGO_POR_DEFECTO);
  });

  it("al guardarlo, se activan", async () => {
    await guardarCatalogoEntregas(CATALOGO_POR_DEFECTO);
    expect(await leerCatalogoEntregasActivo()).toEqual(CATALOGO_POR_DEFECTO);
  });

  it("no guarda un catálogo roto", async () => {
    await expect(guardarCatalogoEntregas({ productos: [{ nombre: "", alias: [], precio: -1 }], zonas: [], zonaGratisPorDefecto: null })).rejects.toThrow();
  });
});

describe("dinero en mano de los entregadores", () => {
  it("suma lo cobrado en dinero por cada uno; zerar lo deja a cero y lo nuevo vuelve a sumar", async () => {
    await guardarMutaciones([
      { t: "lead", lead },
      { t: "pedido", entrega: entrega({ id: "d1" }) },
    ]);
    await editarEntregaDomicilio("d1", { estado: "entregue", pagamento: "dinheiro", entregador: "João" });
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "d2", dia: "2026-12-08", total: 6000, taxa: 0, creadoEn: 20, actualizadoEn: 20 }) }]);
    await editarEntregaDomicilio("d2", { estado: "entregue", pagamento: "tpa", entregador: "João" });
    expect(await dinheiroDoEntregador("João")).toMatchObject({ cobrado: 9000, emMao: 9000, ultimoAcerto: null });

    expect(await zerarDinheiroEntregador("João", 100)).toBe(9000);
    expect(await dinheiroDoEntregador("João")).toMatchObject({ emMao: 0, entregue: 9000, ultimoAcerto: { valor: 9000, ts: 100 } });
    // Sin nada en mano, zerar otra vez no apunta nada.
    expect(await zerarDinheiroEntregador("João", 200)).toBe(0);

    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "d3", dia: "2026-12-09", total: 7000, creadoEn: 30, actualizadoEn: 30 }) }]);
    await editarEntregaDomicilio("d3", { estado: "entregue", pagamento: "dinheiro", entregador: "João" });
    expect((await dinheiroDoEntregador("João")).emMao).toBe(7000);
    expect((await dinheiroDosEntregadores()).map((d) => d.entregador)).toEqual(["João"]);
  });

  it("acerto parcial: desconta do em mão, soma à empresa e recusa valor a mais, zero ou negativo", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "p1", total: 20000 }) }]);
    await editarEntregaDomicilio("p1", { estado: "entregue", pagamento: "dinheiro", entregador: "João" });
    expect(await registarAcertoParcial("João", 25000, 100)).toBeNull();
    expect(await registarAcertoParcial("João", 0, 100)).toBeNull();
    expect(await registarAcertoParcial("João", -5, 100)).toBeNull();
    expect((await dinheiroDoEntregador("João")).emMao).toBe(20000);
    expect(await registarAcertoParcial("João", 12000, 200)).toBe(12000);
    expect(await dinheiroDoEntregador("João")).toMatchObject({ emMao: 8000, entregue: 12000 });
    expect(await dinheiroDaEmpresa()).toMatchObject({ recebidoDosEntregadores: 12000, emMao: 12000 });
  });
});

describe("taxa adicional y mensajes de una entrega", () => {
  it("la taxa adicional se suma al total, se cambia y se quita; los mensajes van en orden y con su audio", async () => {
    const { definirTaxaExtra, guardarMensagemEntrega, leerAudioMensagemEntrega, leerMensagensEntrega } = await import("./bd");
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "t1" }) }]);
    expect(await definirTaxaExtra("t1", 1000, "João", "Mudou para a Catumbela", 50)).toMatchObject({ taxaExtra: 1000, total: 10000 });
    expect(await definirTaxaExtra("t1", 1500, "João", null, 60)).toMatchObject({ taxaExtra: 1500, total: 10500 });
    expect(await definirTaxaExtra("t1", 0, "João", null, 70)).toMatchObject({ taxaExtra: 0, total: 9000 });

    expect(await guardarMensagemEntrega({ entregaId: "t1", de: "entregador", autor: "João", texto: "Cliente não atende" }, 100)).toBeTruthy();
    const id = await guardarMensagemEntrega({ entregaId: "t1", de: "equipa", autor: "Loja", texto: "", audio: { mime: "audio/webm", datos: new Uint8Array([1, 2, 3]) } }, 200);
    expect(await guardarMensagemEntrega({ entregaId: "nao-existe", de: "equipa", autor: "Loja", texto: "Olá" })).toBeNull();
    expect((await leerMensagensEntrega("t1")).map((m) => [m.de, m.texto, m.temAudio])).toEqual([
      ["entregador", "Cliente não atende", false],
      ["equipa", "", true],
    ]);
    expect(Array.from((await leerAudioMensagemEntrega("t1", id!))!.datos)).toEqual([1, 2, 3]);

    await editarEntregaDomicilio("t1", { estado: "entregue", pagamento: "dinheiro" });
    expect(await definirTaxaExtra("t1", 500, "João", null)).toBeNull();
  });

  it("trocar o local retira a taxa adicional antiga do total e do resumo do entregador", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "t2", entregador: "João" }) }]);
    // Local longe: taxa da zona 3 000 + adicional 1 000 do entregador.
    expect(await definirTaxaExtra("t2", 1000, "João", "Cliente longe", 50)).toMatchObject({ taxaExtra: 1000, total: 10000 });
    // Cliente mudou para zona grátis (Benguela): o painel baixa e o resumo acompanha.
    const [actual] = await leerEntregasDomicilio({ dia: "2026-12-07" });
    const r = trocaLocalEntrega(actual, "Benguela, perto do mercado", "Benguela (cidade)", CATALOGO_POR_DEFECTO);
    if (!r.ok) throw new Error(r.error);
    const trocada = await editarEntregaDomicilio("t2", { local: r.local, zona: r.zona, taxa: r.taxa, taxaExtra: r.taxaExtra, total: r.total, localPorConfirmar: false }, 60);
    expect(trocada).toMatchObject({ zona: "Benguela (cidade)", taxa: 0, taxaExtra: 0, total: 6000 });
    await editarEntregaDomicilio("t2", { estado: "entregue", pagamento: "dinheiro", entregador: "João" }, 70);
    const todas = await leerEntregasDomicilio();
    // Ganho = base 1 000 + taxa atual 0 + adicional atual 0 (a antiga já não soma).
    expect(ganhosDosEntregadores(todas, [], ["João"], 1000, ["2026-12-01", "2026-12-31"])[0]).toMatchObject({ semana: 1000, aReceber: 1000 });
    // E ao contrário: local novo com taxa da zona entra no ganho; adicional nova também.
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "t3", entregador: "João", zona: "Benguela (cidade)", taxa: 0, total: 6000, local: "Benguela" }) }]);
    const [actual3] = (await leerEntregasDomicilio({ dia: "2026-12-07" })).filter((e) => e.id === "t3");
    const r3 = trocaLocalEntrega(actual3, "Lobito, perto do mercado", "Lobito", CATALOGO_POR_DEFECTO);
    if (!r3.ok) throw new Error(r3.error);
    await editarEntregaDomicilio("t3", { local: r3.local, zona: r3.zona, taxa: r3.taxa, taxaExtra: r3.taxaExtra, total: r3.total, localPorConfirmar: false }, 80);
    await definirTaxaExtra("t3", 500, "João", null, 90);
    await editarEntregaDomicilio("t3", { estado: "entregue", pagamento: "dinheiro", entregador: "João" }, 100);
    const todas2 = await leerEntregasDomicilio();
    // 1 000 (t2) + base 1 000 + zona 3 000 + adicional nova 500 (t3).
    expect(ganhosDosEntregadores(todas2, [], ["João"], 1000, ["2026-12-01", "2026-12-31"])[0]).toMatchObject({ semana: 5500, aReceber: 5500 });
  });

  it("a conversa/IA a mudar o local também retira a taxa adicional antiga; mesmo local mantém", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "t4", entregador: "João" }) }]);
    await definirTaxaExtra("t4", 1000, "João", null, 50);
    // Snapshot da análise com o mesmo local: a adicional fica.
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "t4", entregador: "João", actualizadoEn: 60 }) }]);
    let [e] = await leerEntregasDomicilio({ dia: "2026-12-07" });
    expect(e).toMatchObject({ taxaExtra: 1000, total: 10000 });
    // Snapshot com local/zona novos (grátis): a adicional antiga sai do total.
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "t4", entregador: "João", zona: "Benguela (cidade)", taxa: 0, total: 6000, local: "Benguela, centro", actualizadoEn: 70 }) }]);
    [e] = await leerEntregasDomicilio({ dia: "2026-12-07" });
    expect(e).toMatchObject({ zona: "Benguela (cidade)", taxa: 0, taxaExtra: 0, total: 6000 });
  });
});

describe("limpeza e finanças na base de dados", () => {
  it("os áudios antigos apagam-se e os lançamentos guardam-se e apagam-se", async () => {
    const { apagarAudiosAntigos, guardarMensagemEntrega, leerMensagensEntrega, guardarLancamento, leerLancamentos, apagarLancamento } = await import("./bd");
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "a1" }) }]);
    await guardarMensagemEntrega({ entregaId: "a1", de: "entregador", autor: "João", texto: "", audio: { mime: "audio/webm", datos: new Uint8Array([1]) } }, 100);
    await guardarMensagemEntrega({ entregaId: "a1", de: "entregador", autor: "João", texto: "novo", audio: { mime: "audio/webm", datos: new Uint8Array([2]) } }, 5000);
    expect(await apagarAudiosAntigos(1000)).toBe(1);
    expect((await leerMensagensEntrega("a1")).map((m) => [m.texto, m.temAudio])).toEqual([
      ["(áudio apagado: tinha mais de 3 meses)", false],
      ["novo", true],
    ]);

    await guardarLancamento({ id: "l1", tipo: "compra", data: "2026-12-05", descricao: "", categoria: "", fornecedor: "Mercado", produto: "Sabão preto", quantidade: 10, valor: 30000, criadoEm: 1 });
    expect((await leerLancamentos({ desde: "2026-12-01", hasta: "2026-12-31" })).map((x) => [x.fornecedor, x.quantidade, x.valor])).toEqual([["Mercado", 10, 30000]]);
    expect(await apagarLancamento("l1")).toBe(true);
    expect(await leerLancamentos()).toEqual([]);
  });

  it("ajuste direto de stock guarda na base: 5 → 0 regista a saída e relê 0", async () => {
    const { guardarLancamento, leerLancamentos } = await import("./bd");
    await guardarLancamento({ id: "c1", tipo: "compra", data: "2026-12-20", descricao: "", categoria: "", fornecedor: "Mercado", produto: "Clareador labial", quantidade: 5, valor: 5000, criadoEm: 1 });
    const ajuste = criarAjusteStock(await leerLancamentos(), [], ["Clareador labial"], "Clareador labial", 0, "2026-12-24", 100);
    if (typeof ajuste === "string" || !ajuste.lancamento) throw new Error("ajuste devia registar a saída");
    expect(ajuste).toMatchObject({ antes: 5, depois: 0, diferenca: -5 });
    await guardarLancamento(ajuste.lancamento);
    const relidos = await leerLancamentos();
    expect(relidos.find((l) => l.tipo === "ajuste")).toMatchObject({ produto: "Clareador labial", quantidade: -5, valor: 0 });
    expect(calcularStock(relidos, [], ["Clareador labial"])[0].stock).toBe(0);
    // O reinício entre testes não apaga lançamentos: limpar os deste teste.
    const { apagarLancamento } = await import("./bd");
    expect(await apagarLancamento(ajuste.lancamento.id)).toBe(true);
    expect(await apagarLancamento("c1")).toBe(true);
  });

  it("movimento RedotPay guarda na base: carregar $20 e pagar $3 relê saldo $17", async () => {
    const { guardarLancamento, leerLancamentos, apagarLancamento } = await import("./bd");
    // Tipo novo «redotpay»: sem a migração da regra de tipos, a base recusava (Erro 500).
    const carga = criarMovimentoRedotPay([], { acao: "carregamento", dia: "2026-12-24", usd: 20, cambio: 1200, chaveIdempotencia: "carga-bd01" }, "2026-12-24", 100);
    if (typeof carga === "string" || !carga.lancamento) throw new Error("carregamento devia registar");
    await guardarLancamento(carga.lancamento);
    const pagamento = criarMovimentoRedotPay(await leerLancamentos(), { acao: "pagamento", dia: "2026-12-24", usd: 3, chaveIdempotencia: "pag-bd0001" }, "2026-12-24", 200);
    if (typeof pagamento === "string" || !pagamento.lancamento) throw new Error("pagamento devia registar");
    await guardarLancamento(pagamento.lancamento);
    const relidos = await leerLancamentos();
    expect(relidos.filter((l) => l.tipo === "redotpay")).toHaveLength(2);
    expect(saldoRedotPayCentimos(relidos)).toBe(1700);
    // O reinício entre testes não apaga lançamentos: limpar os deste teste.
    expect(await apagarLancamento(pagamento.lancamento.id)).toBe(true);
    expect(await apagarLancamento(carga.lancamento.id)).toBe(true);
  });
});

describe("editar produtos da entrega", () => {
  it("adiciona adicional, muda quantidades e elimina a linha errada; total acompanha com as taxas", async () => {
    const { editarProdutosEntrega, definirTaxaExtra } = await import("./bd");
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "x1" }) }]);
    await definirTaxaExtra("x1", 200, "João", null, 10);
    const e = await editarProdutosEntrega("x1", [
      { producto: "Sabão preto", cantidad: 2, precio: 6000 },
      { producto: "Sabão mulato", cantidad: 1, precio: 7000 },
    ], "João", 20);
    expect(e).toMatchObject({ producto: "Sabão preto", cantidad: 3, subtotal: 19000, total: 19000 + 3000 + 200 });
    expect(e?.itens).toEqual([
      { producto: "Sabão preto", cantidad: 2, precio: 6000 },
      { producto: "Sabão mulato", cantidad: 1, precio: 7000 },
    ]);
    // Eliminar o adicional errado: volta a um só produto e o total baixa.
    const semAdicional = await editarProdutosEntrega("x1", [{ producto: "Sabão preto", cantidad: 2, precio: 6000 }], "Loja", 25);
    expect(semAdicional).toMatchObject({ cantidad: 2, subtotal: 12000, total: 12000 + 3000 + 200 });
    expect(semAdicional?.itens).toHaveLength(1);
    // Mínimo 1 produto e quantidades válidas.
    expect(await editarProdutosEntrega("x1", [], "Loja")).toBeNull();
    expect(await editarProdutosEntrega("x1", [{ producto: "Sabão preto", cantidad: 0, precio: 6000 }], "Loja")).toBeNull();
  });

  it("entregue/cancelada não edita produtos: primeiro corrige-se o estado", async () => {
    const { editarProdutosEntrega } = await import("./bd");
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "x2" }) }]);
    await editarEntregaDomicilio("x2", { estado: "entregue", pagamento: "dinheiro" });
    expect(await editarProdutosEntrega("x2", [{ producto: "Sabão mulato", cantidad: 1, precio: 7000 }], "Loja")).toBeNull();
    await editarEntregaDomicilio("x2", { estado: "agendada", pagamento: null });
    expect(await editarProdutosEntrega("x2", [{ producto: "Sabão mulato", cantidad: 1, precio: 7000 }], "Loja")).toMatchObject({ producto: "Sabão mulato", total: 10000 });
    await editarEntregaDomicilio("x2", { estado: "cancelada" });
    expect(await editarProdutosEntrega("x2", [{ producto: "Sabão preto", cantidad: 1, precio: 6000 }], "Loja")).toBeNull();
  });

  it("remarcar leva os adicionais e snapshot da IA não os apaga", async () => {
    const { editarProdutosEntrega } = await import("./bd");
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "x3" }) }]);
    await editarProdutosEntrega("x3", [
      { producto: "Sabão preto", cantidad: 1, precio: 6000 },
      { producto: "Sabão mulato", cantidad: 2, precio: 7000 },
    ], "Loja", 20);
    // Snapshot velho da IA/análise, só com o produto único, a mudar a hora:
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "x3", hora: "16:00", actualizadoEn: 30 }) }]);
    const lida = (await leerEntregasDomicilio()).find((e) => e.id === "x3");
    expect(lida).toMatchObject({ hora: "16:00", subtotal: 20000, total: 23000 });
    expect(lida?.itens).toHaveLength(2);
    const nova = await remarcarEntregaDomicilio("x3", "2026-12-08", null, Date.parse("2026-12-07T10:00:00Z"), null, "10:00");
    expect(nova?.itens).toEqual([
      { producto: "Sabão preto", cantidad: 1, precio: 6000 },
      { producto: "Sabão mulato", cantidad: 2, precio: 7000 },
    ]);
    expect(nova).toMatchObject({ subtotal: 20000, total: 23000 });
  });
});

describe("fotos, reações e mensagens apagadas", () => {
  it("guarda o ficheiro, marca o tipo na mensagem, reage e apaga só no CRM", async () => {
    const { guardarMidia, leerMidia, definirReacao, apagarMensagem, apagarMidiasAntigas } = await import("./bd");
    await guardarMutaciones([{ t: "lead", lead }, { t: "mensaje", leadId: lead.id, mensaje: { id: "wamid.f1", de: "cliente", texto: "(foto)", ts: 1 } }]);
    await guardarMidia("wamid.f1", { tipo: "imagem", mime: "image/jpeg", datos: new Uint8Array([1, 2, 3]) });
    expect((await leerMidia("wamid.f1"))?.datos).toEqual(new Uint8Array([1, 2, 3]));
    expect((await leerLead(lead.id))?.mensajes[0].midia).toBe("imagem");

    expect(await definirReacao("wamid.f1", "👍", "loja", lead.id)).toBe(true);
    expect(await definirReacao("wamid.f1", "❤️", "cliente")).toBe(true);
    expect((await leerLead(lead.id))?.mensajes[0]).toMatchObject({ reacao: "👍", reacaoCliente: "❤️" });

    expect(await apagarMidiasAntigas(0)).toBe(0);
    expect(await apagarMensagem(lead.id, "wamid.f1")).toBe(true);
    expect((await leerLead(lead.id))?.mensajes).toEqual([]);
    expect(await leerMidia("wamid.f1")).toBeNull();
  });
});

describe("fixar, citar e editar", () => {
  it("guarda a mensagem citada, a edição e o que está fixado", async () => {
    const { editarTextoMensagem, fixar, leerFixados } = await import("./bd");
    await guardarMutaciones([
      { t: "lead", lead },
      { t: "mensaje", leadId: lead.id, mensaje: { id: "wamid.a", de: "cliente", texto: "Quero um", ts: 1 } },
      { t: "mensaje", leadId: lead.id, mensaje: { id: "wamid.b", de: "agente", texto: "Qual?", ts: 2, respondeA: "wamid.a" } },
    ]);
    expect(await editarTextoMensagem("wamid.a", "Quero dois")).toBe(true);
    const ms = (await leerLead(lead.id))!.mensajes;
    expect(ms[0]).toMatchObject({ texto: "Quero dois", editada: true });
    expect(ms[1].respondeA).toBe("wamid.a");

    await fixar(lead.id, { conversa: true, mensagemId: "wamid.b" });
    let f = await leerFixados();
    expect(f.mensagens[lead.id]).toBe("wamid.b");
    expect(f.conversas[lead.id]).toBeGreaterThan(0);
    await fixar(lead.id, { conversa: false, mensagemId: null });
    f = await leerFixados();
    expect(f).toEqual({ conversas: {}, mensagens: {} });
  });
});

describe("conversa com o entregador", () => {
  it("edita e apaga só as próprias; reações dos dois lados", async () => {
    const { acaoMensagemEntrega, guardarMensagemEntrega, leerMensagensEntrega } = await import("./bd");
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "c1" }) }]);
    const id = (await guardarMensagemEntrega({ entregaId: "c1", de: "equipa", autor: "Loja", texto: "Olá" }))!;
    expect(await acaoMensagemEntrega("c1", id, "entregador", { acao: "editar", texto: "x" })).toBeTypeOf("string");
    expect(await acaoMensagemEntrega("c1", id, "equipa", { acao: "editar", texto: "Olá João" })).toBeNull();
    expect(await acaoMensagemEntrega("c1", id, "entregador", { acao: "reagir", emoji: "👍" })).toBeNull();
    expect((await leerMensagensEntrega("c1"))[0]).toMatchObject({ texto: "Olá João", editada: true, reacoes: { entregador: "👍" } });
    expect(await acaoMensagemEntrega("c1", id, "entregador", { acao: "apagar" })).toBeTypeOf("string");
    expect(await acaoMensagemEntrega("c1", id, "equipa", { acao: "apagar" })).toBeNull();
    expect(await leerMensagensEntrega("c1")).toEqual([]);
  });
});

describe("fotos dos produtos", () => {
  it("guarda, troca e tira", async () => {
    const { guardarFotoProduto, leerFotoProduto, apagarFotoProduto, fotosDosProdutos } = await import("./bd");
    await guardarFotoProduto("sabao preto", "image/jpeg", new Uint8Array([1]));
    await guardarFotoProduto("sabao preto", "image/png", new Uint8Array([2, 3]));
    expect(await leerFotoProduto("sabao preto")).toMatchObject({ mime: "image/png", datos: new Uint8Array([2, 3]) });
    expect(Object.keys(await fotosDosProdutos())).toEqual(["sabao preto"]);
    await apagarFotoProduto("sabao preto");
    expect(await leerFotoProduto("sabao preto")).toBeNull();
  });
});

describe("compra a Meta al entregar", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("sin configuración no envía nada, pero la entrega queda marcada y el aviso registrado", async () => {
    vi.stubEnv("META_DATASET_ID", undefined);
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", undefined);
    const pedir = vi.fn();
    vi.stubGlobal("fetch", pedir);
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    const e = await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "dinheiro" }, 50);
    expect(e?.estado).toBe("entregue");
    expect(pedir).not.toHaveBeenCalled();
  });

  it("envía una sola vez aunque se desmarque y se vuelva a marcar", async () => {
    vi.stubEnv("META_DATASET_ID", "1730681771949453");
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "token-de-prueba");
    const pedir = vi.fn(async () => new Response(JSON.stringify({ events_received: 1 }), { status: 200 }));
    vi.stubGlobal("fetch", pedir);
    const conClic = { ...lead, fuente: { tipo: "anuncio" as const, plataforma: "Meta", anuncioId: "120", ctwaClid: "ARclic123" } };
    await guardarMutaciones([{ t: "lead", lead: conClic }, { t: "pedido", entrega: entrega() }]);
    await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "tpa" }, 60);
    await editarEntregaDomicilio("e1", { estado: "agendada" }, 61);
    await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "tpa" }, 62);
    expect(pedir).toHaveBeenCalledTimes(1);
    const cuerpo = JSON.parse(String((pedir.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(cuerpo.data[0].user_data.ctwa_clid).toBe("ARclic123");
    expect(cuerpo.data[0].custom_data).toMatchObject({ currency: "AOA", value: 9000 });
  });

  it("un fallo de Meta no tumba el marcado y se puede reintentar al volver a marcar", async () => {
    vi.stubEnv("META_DATASET_ID", "1730681771949453");
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "token-de-prueba");
    let veces = 0;
    const pedir = vi.fn(async () => {
      veces += 1;
      return veces === 1
        ? new Response(JSON.stringify({ error: { message: "boom", code: 2 } }), { status: 500 })
        : new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
    });
    vi.stubGlobal("fetch", pedir);
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    const e = await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "dinheiro" }, 70);
    expect(e?.estado).toBe("entregue");
    await editarEntregaDomicilio("e1", { estado: "agendada" }, 71);
    await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "dinheiro" }, 72);
    expect(pedir).toHaveBeenCalledTimes(2);
  });

  it("el reintento periódico rescata una compra fallida sin volver a marcar, y no repite la enviada", async () => {
    vi.stubEnv("META_DATASET_ID", "1730681771949453");
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "token-de-prueba");
    let veces = 0;
    const pedir = vi.fn(async () => {
      veces += 1;
      return veces === 1
        ? new Response(JSON.stringify({ error: { message: "boom", code: 2 } }), { status: 500 })
        : new Response(JSON.stringify({ events_received: 1 }), { status: 200 });
    });
    vi.stubGlobal("fetch", pedir);
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "dinheiro" }, 80);
    expect(pedir).toHaveBeenCalledTimes(1);
    // Sin tocar la entrega: el ciclo de reintento la vuelve a enviar con el mismo event_id.
    expect(await reintentarComprasMeta()).toBe(1);
    expect(pedir).toHaveBeenCalledTimes(2);
    const cuerpo = JSON.parse(String((pedir.mock.calls[1] as unknown as [string, RequestInit])[1].body));
    expect(cuerpo.data[0].event_id).toBe("compra-e1");
    // Ya enviada: otro ciclo no la repite.
    expect(await reintentarComprasMeta()).toBe(0);
    expect(pedir).toHaveBeenCalledTimes(2);
  });
});

describe("dinheiro em mão da empresa e depósito no banco", () => {
  it("acertos + dinheiro sem entregador − depósitos; depositar zera e repetir não regista", async () => {
    // Sem nada em mão, depositar não regista depósito de 0.
    expect(await registarDeposito(50)).toBe(0);
    expect(await dinheiroDaEmpresa()).toMatchObject({ emMao: 0, depositos: 0, ultimosDepositos: [] });

    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "m1" }) }]);
    await editarEntregaDomicilio("m1", { estado: "entregue", pagamento: "dinheiro", entregador: "João" });
    // Entrega em dinheiro sem entregador: esse dinheiro está com a empresa.
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "m2", dia: "2026-12-08", total: 6000, taxa: 0, creadoEn: 20, actualizadoEn: 20 }) }]);
    await editarEntregaDomicilio("m2", { estado: "entregue", pagamento: "dinheiro" });
    // TPA nunca passa pela mão.
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "m3", dia: "2026-12-09", total: 7000, creadoEn: 30, actualizadoEn: 30 }) }]);
    await editarEntregaDomicilio("m3", { estado: "entregue", pagamento: "tpa" });

    expect(await dinheiroDaEmpresa()).toMatchObject({ recebidoDosEntregadores: 0, dinheiroSemEntregador: 6000, emMao: 6000 });

    // Zerar o entregador move os 9 000 para em mão com a empresa.
    expect(await zerarDinheiroEntregador("João", 100)).toBe(9000);
    expect(await dinheiroDaEmpresa()).toMatchObject({ recebidoDosEntregadores: 9000, emMao: 15000 });

    // «Depositei»: regista os 15 000, em mão fica a zero e o segundo clique não regista nada.
    expect(await registarDeposito(200)).toBe(15000);
    expect(await dinheiroDaEmpresa()).toMatchObject({ depositos: 15000, emMao: 0, ultimosDepositos: [{ valor: 15000, ts: 200 }] });
    expect(await registarDeposito(300)).toBe(0);
    expect((await dinheiroDaEmpresa()).ultimosDepositos).toHaveLength(1);
  });

  it("o catálogo guarda benefícios e modo de uso e volta a lê-los", async () => {
    const catalogo = {
      ...CATALOGO_POR_DEFECTO,
      productos: [{ nombre: "Sabão preto", alias: ["sabão"], precio: 6000, descricao: "d", beneficios: "b", modoUso: "u" }],
    };
    await guardarCatalogoEntregas(catalogo);
    expect((await leerCatalogoEntregas()).productos[0]).toMatchObject({ descricao: "d", beneficios: "b", modoUso: "u" });
    await expect(
      guardarCatalogoEntregas({ ...catalogo, productos: [{ nombre: "Sabão preto", alias: [], precio: 6000, beneficios: "x".repeat(601) }] }),
    ).rejects.toThrow();
  });
});

describe("corrigir uma entrega marcada entregue por engano", () => {
  it("volta a agendada e o dinheiro sai da mão do entregador; remarcar outra vez volta a contar", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ entregador: "João" }) }]);
    await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "dinheiro", entregador: "João" }, 40);
    expect((await dinheiroDoEntregador("João")).emMao).toBe(9000);
    const corrigida = await editarEntregaDomicilio("e1", { estado: "agendada", pagamento: null }, 41);
    expect(corrigida).toMatchObject({ estado: "agendada", pagamento: null });
    expect((await dinheiroDoEntregador("João")).emMao).toBe(0);
    await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "dinheiro", entregador: "João" }, 42);
    expect((await dinheiroDoEntregador("João")).emMao).toBe(9000);
  });

  it("entregue para cancelada limpa o pagamento e sai das contas", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ entregador: "João" }) }]);
    await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "dinheiro", entregador: "João" }, 40);
    const c = await editarEntregaDomicilio("e1", { estado: "cancelada", pagamento: null, motivo: "marcada por engano" }, 41);
    expect(c).toMatchObject({ estado: "cancelada", pagamento: null, motivo: "marcada por engano" });
    expect((await dinheiroDoEntregador("João")).emMao).toBe(0);
  });

  it("entregue para remarcada: original remarcada sem pagamento e nova agendada no dia novo", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ entregador: "João" }) }]);
    await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "dinheiro", entregador: "João" }, 40);
    const nova = await remarcarEntregaDomicilio("e1", "2026-12-09", "marcada por engano", 41, "João");
    expect(nova).toMatchObject({ dia: "2026-12-09", estado: "agendada", pagamento: null });
    const todas = await leerEntregasDomicilio();
    expect(todas.find((e) => e.id === "e1")).toMatchObject({ estado: "remarcada", pagamento: null });
    expect((await dinheiroDoEntregador("João")).emMao).toBe(0);
  });
});

describe("fecho pendente do TPA", () => {
  async function entregaTpa(id: string, total = 7000) {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id, total, taxa: 0, creadoEn: 10, actualizadoEn: 10 }) }]);
    await editarEntregaDomicilio(id, { estado: "entregue", pagamento: "tpa", entregador: "João" });
  }

  it("TPA entregue entra no pendente (não na mão do entregador); fecho parcial e total movem para a conta", async () => {
    await entregaTpa("t1", 7000);
    await entregaTpa("t2", 6000);
    expect((await fechoPendenteTpa()).pendente).toBe(13000);
    expect((await dinheiroDoEntregador("João")).emMao).toBe(0);
    // Validação: zero, negativo e mais que o pendente não registam.
    expect(await registarFechoTpa(0)).toBeNull();
    expect(await registarFechoTpa(-5)).toBeNull();
    expect(await registarFechoTpa(13001)).toBeNull();
    expect(await registarFechoTpa(7000, 100)).toBe(7000);
    expect(await fechoPendenteTpa()).toMatchObject({ pendente: 6000, fechos: 7000, ultimosFechos: [{ valor: 7000, ts: 100 }] });
    expect(await registarFechoTpa(6000, 200)).toBe(6000);
    expect((await fechoPendenteTpa()).pendente).toBe(0);
    // Segundo clique com pendente a zero não regista nada.
    expect(await registarFechoTpa(6000, 300)).toBeNull();
  });

  it("correções acompanham: sair de entregue e mudar pagamento tiram do pendente; pós-fecho fica negativo visível", async () => {
    await entregaTpa("t1", 7000);
    await editarEntregaDomicilio("t1", { estado: "agendada", pagamento: null });
    expect((await fechoPendenteTpa()).pendente).toBe(0);
    await editarEntregaDomicilio("t1", { estado: "entregue", pagamento: "tpa", entregador: "João" });
    expect((await fechoPendenteTpa()).pendente).toBe(7000);
    await editarEntregaDomicilio("t1", { pagamento: "dinheiro" });
    expect((await fechoPendenteTpa()).pendente).toBe(0);
    await editarEntregaDomicilio("t1", { pagamento: "tpa" });
    expect(await registarFechoTpa(7000, 100)).toBe(7000);
    // Corrigir depois do fecho: pendente negativo, mostrado em vez de escondido.
    await editarEntregaDomicilio("t1", { estado: "cancelada", pagamento: null, motivo: "engano" });
    expect((await fechoPendenteTpa()).pendente).toBe(-7000);
    // O ajuste manual acerta-o.
    expect(await ajustarFechoPendente(0, 50000)).toBe(0);
    expect((await fechoPendenteTpa()).pendente).toBe(0);
  });

  it("ajuste manual define o pendente atual sem passar do máximo", async () => {
    await entregaTpa("t1", 7000);
    expect(await ajustarFechoPendente(20000, 15000)).toBeNull();
    expect(await ajustarFechoPendente(-1, 15000)).toBeNull();
    expect(await ajustarFechoPendente(12000, 15000)).toBe(12000);
    expect((await fechoPendenteTpa()).pendente).toBe(12000);
    // TPA novo soma por cima do ajuste.
    await entregaTpa("t2", 6000);
    expect((await fechoPendenteTpa()).pendente).toBe(18000);
  });

  it("arranque: TPA já entregue antes da função não entra no pendente; o ajuste põe o pendente atual", async () => {
    // Simula o arranque da função com TPA antigo já entregue: a base regista-o e ele não
    // entra no pendente (pode já ter caído na conta).
    await entregaTpa("antiga", 9000);
    await semearBaseFechoPendente();
    expect((await fechoPendenteTpa()).pendente).toBe(0);
    // O dono diz que desses, 9 000 ainda estão pendentes de fecho.
    expect(await ajustarFechoPendente(9000, 9000)).toBe(9000);
    await entregaTpa("nova", 7000);
    expect((await fechoPendenteTpa()).pendente).toBe(16000);
  });
});

describe("mensagens automáticas (follow-up e lembrete)", () => {
  it("a chave só se reclama uma vez: enviado nunca se repete (idempotência em restart/retry)", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    const m = { chave: "lembrete-e1-2026-12-07-15:00", tipo: "lembrete" as const, leadId: lead.id, entregaId: "e1" };
    expect(await reclamarMensagemAutomatica(m, 1_000_000)).toBe(true);
    // Outro ciclo ao mesmo tempo, ou um restart a repetir: não reclama.
    expect(await reclamarMensagemAutomatica(m, 1_001_000)).toBe(false);
    await registarResultadoAutomatica(m.chave, "enviado", "Texto livre", 1_002_000);
    expect(await reclamarMensagemAutomatica(m, 9_999_999)).toBe(false);
    expect((await leerEntregasDomicilio({ dia: "2026-12-07" }))[0].lembreteEstado).toBe("enviado");
  });

  it("«não enviado» (template por aprovar) volta a tentar mais tarde e nunca esgota tentativas", async () => {
    await guardarMutaciones([{ t: "lead", lead }]);
    const m = { chave: `followup-${lead.id}-100`, tipo: "followup" as const, leadId: lead.id };
    const t0 = 2_000_000;
    expect(await reclamarMensagemAutomatica(m, t0)).toBe(true);
    await registarResultadoAutomatica(m.chave, "nao_enviado", "Template por aprovar", t0);
    expect(await reclamarMensagemAutomatica(m, t0 + 60_000)).toBe(false); // ainda é cedo
    expect(await reclamarMensagemAutomatica(m, t0 + 31 * 60_000)).toBe(true);
    await registarResultadoAutomatica(m.chave, "nao_enviado", "Template por aprovar", t0 + 31 * 60_000);
    expect(await reclamarMensagemAutomatica(m, t0 + 62 * 60_000)).toBe(true);
    await registarResultadoAutomatica(m.chave, "nao_enviado", "Template por aprovar", t0 + 62 * 60_000);
    // Template por aprovar não queima tentativas: quando a Meta aprovar, ainda sai.
    expect(await reclamarMensagemAutomatica(m, t0 + 200 * 60_000)).toBe(true);
  });

  it("confirmação ao lembrete regista-se uma só vez no cartão da entrega", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    const chave = "lembrete-e1-2026-12-07-15:00";
    await reclamarMensagemAutomatica({ chave, tipo: "lembrete", leadId: lead.id, entregaId: "e1" }, 1_000_000);
    await registarResultadoAutomatica(chave, "enviado", "Texto livre", 1_000_000);
    expect(await lembretePorResponder(lead.id, 1_100_000)).toEqual({ chave, entregaId: "e1" });
    expect(await registarRespostaLembrete(chave, "e1", lead.id, "confirmada", 1_100_000)).toBe(true);
    expect(await registarRespostaLembrete(chave, "e1", lead.id, "outra", 1_200_000)).toBe(false);
    expect(await lembretePorResponder(lead.id, 1_200_000)).toBeNull();
    const [e] = await leerEntregasDomicilio({ dia: "2026-12-07" });
    expect(e.confirmadoEm).toBe(1_100_000);
    expect(e.lembreteEstado).toBe("confirmado");
  });

  it("outra resposta ao lembrete não confirma a entrega", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    const chave = "lembrete-e1-2026-12-07-15:00";
    await reclamarMensagemAutomatica({ chave, tipo: "lembrete", leadId: lead.id, entregaId: "e1" }, 1_000_000);
    await registarResultadoAutomatica(chave, "enviado", "Texto livre", 1_000_000);
    expect(await registarRespostaLembrete(chave, "e1", lead.id, "outra", 1_100_000)).toBe(true);
    const [e] = await leerEntregasDomicilio({ dia: "2026-12-07" });
    expect(e.confirmadoEm).toBeNull();
    expect(e.lembreteEstado).toBe("enviado");
  });
});

describe("«Paguei» ao entregador: pagamento + despesa do mês, sem duplicar", () => {
  it("paga o devido, lança a despesa ligada e o segundo clique não regista nada", async () => {
    await guardarMutaciones([
      { t: "lead", lead },
      // 2 unidades, taxa de zona 3 000, adicional 200: ganho = 2×1000 + 3000 + 200 = 5 200.
      { t: "pedido", entrega: entrega({ id: "pg2", estado: "cancelada", entregador: "João" }) },
      { t: "pedido", entrega: entrega({ id: "pg1", estado: "agendada", entregador: "João", cantidad: 2, taxa: 3000, total: 15000 }) },
    ]);
    await definirTaxaExtra("pg1", 200, "João", null, 50);
    await editarEntregaDomicilio("pg1", { estado: "entregue", pagamento: "dinheiro", entregador: "João" });
    expect(await registrarPagamentoEntregadorComDespesa("João", 1000, "2026-12-15", 100)).toBe(5200);
    // Duplo clique / repetir: devido a zero, nada novo.
    expect(await registrarPagamentoEntregadorComDespesa("João", 1000, "2026-12-15", 101)).toBeNull();
    expect(await leerPagamentosEntregador()).toEqual([{ entregador: "João", valor: 5200, ts: 100 }]);
    const lanc = await leerLancamentos();
    expect(lanc).toHaveLength(1);
    expect(lanc[0]).toMatchObject({
      tipo: "despesa",
      data: "2026-12-15",
      descricao: "Pagamento ao entregador João",
      categoria: "Pagamento a entregadores",
      fornecedor: "João",
      valor: 5200,
    });
    expect(lanc[0].id.startsWith("desp-pag-")).toBe(true);
    // A despesa do «Paguei» não se apaga sozinha (o pagamento continuaria registado).
    expect(await apagarLancamento(lanc[0].id)).toBe(false);
    expect(await leerLancamentos()).toHaveLength(1);
    // Entrega nova depois do pagamento: só o novo devido é pago, com despesa nova.
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "pg3", estado: "entregue", pagamento: "tpa", entregador: "João", cantidad: 1, taxa: 0, taxaExtra: 0, total: 6000 }) }]);
    expect(await registrarPagamentoEntregadorComDespesa("João", 1000, "2026-12-16", 102)).toBe(1000);
    expect((await leerLancamentos()).map((x) => x.valor).sort()).toEqual([1000, 5200]);
  });
});

describe("correções urgentes da auditoria de 2026-12-17", () => {
  it("resposta ao lembrete expira: um «sim» dias depois não confirma a entrega", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    const chave = "lembrete-e1-2026-12-07-15:00";
    await reclamarMensagemAutomatica({ chave, tipo: "lembrete", leadId: lead.id, entregaId: "e1" }, 1_000_000);
    await registarResultadoAutomatica(chave, "enviado", "Texto livre", 1_000_000);
    const doisDiasDepois = 1_000_000 + 48 * 3_600_000;
    expect(await lembretePorResponder(lead.id, doisDiasDepois)).toBeNull();
    expect(await registarRespostaLembrete(chave, "e1", lead.id, "confirmada", doisDiasDepois)).toBe(false);
    const [e] = await leerEntregasDomicilio({ dia: "2026-12-07" });
    expect(e.confirmadoEm).toBeNull();
  });

  it("libertar a reclamação não queima a tentativa: pode reclamar logo outra vez", async () => {
    await guardarMutaciones([{ t: "lead", lead }]);
    const m = { chave: `followup-${lead.id}-200`, tipo: "followup" as const, leadId: lead.id };
    expect(await reclamarMensagemAutomatica(m, 3_000_000)).toBe(true);
    await libertarMensagemAutomatica(m.chave);
    expect(await reclamarMensagemAutomatica(m, 3_001_000)).toBe(true);
  });

  it("Zerar/Depositei/Paguei movem exatamente o valor confirmado ou recusam", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "x1", total: 20000 }) }]);
    await editarEntregaDomicilio("x1", { estado: "entregue", pagamento: "dinheiro", entregador: "João" });
    // Confirmou 25 000 mas só há 20 000 em mão: recusa, nada registado.
    expect(await zerarDinheiroEntregador("João", 100, 25000)).toBeNull();
    expect((await dinheiroDoEntregador("João")).emMao).toBe(20000);
    // Confirmou 12 000: regista 12 000 e ficam 8 000 em mão.
    expect(await zerarDinheiroEntregador("João", 101, 12000)).toBe(12000);
    expect((await dinheiroDoEntregador("João")).emMao).toBe(8000);
    // Depositei confirmado acima do em mão da empresa recusa; o exato deposita.
    expect(await registarDeposito(200, 99999)).toBeNull();
    expect(await registarDeposito(201, 12000)).toBe(12000);
    expect((await dinheiroDaEmpresa()).emMao).toBe(0);
    // Paguei: devido = base 1000 + taxa 3000 = 4 000; confirmado a mais recusa.
    await editarEntregaDomicilio("x1", { entregador: "Manuel" });
    expect(await registrarPagamentoEntregadorComDespesa("Manuel", 1000, "2026-12-17", 300, 9999)).toBeNull();
    expect(await registrarPagamentoEntregadorComDespesa("Manuel", 1000, "2026-12-17", 301, 4000)).toBe(4000);
  });

  it("Parciais com valor real: resto fica visível e duplo clique não duplica", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "p1", total: 20000 }) }]);
    await editarEntregaDomicilio("p1", { estado: "entregue", pagamento: "dinheiro", entregador: "Júnior" });
    // Zerar parcial: tinha 20 000 em mão, deu 12 000 → ficam 8 000. Retry com a mesma
    // chave não regista outra vez; mesma chave com outro valor recusa; zero/negativo recusa.
    expect(await zerarDinheiroEntregador("Júnior", 100, 12000, "chave-z1")).toBe(12000);
    expect(await zerarDinheiroEntregador("Júnior", 101, 12000, "chave-z1")).toBe(12000);
    expect(await zerarDinheiroEntregador("Júnior", 102, 8000, "chave-z1")).toBeNull();
    expect(await zerarDinheiroEntregador("Júnior", 103, 0, "chave-z2")).toBeNull();
    expect(await zerarDinheiroEntregador("Júnior", 104, -500, "chave-z3")).toBeNull();
    expect((await dinheiroDoEntregador("Júnior")).emMao).toBe(8000);
    // Depositei parcial: 12 000 com a empresa, depositou 5 000 → ficam 7 000 com a empresa.
    expect(await registarDeposito(200, 5000, "chave-d1")).toBe(5000);
    expect(await registarDeposito(201, 5000, "chave-d1")).toBe(5000);
    expect(await registarDeposito(202, 7000, "chave-d1")).toBeNull();
    expect((await dinheiroDaEmpresa()).emMao).toBe(7000);
    // Paguei parcial: devido = base 1000 + taxa 3000 = 4 000; pagou 1 500 → ficam 2 500 a
    // dever e a despesa nasce só com os 1 500 reais, uma só vez mesmo com retry.
    expect(await registrarPagamentoEntregadorComDespesa("Júnior", 1000, "2026-12-17", 300, 1500, "chave-p1")).toBe(1500);
    expect(await registrarPagamentoEntregadorComDespesa("Júnior", 1000, "2026-12-17", 301, 1500, "chave-p1")).toBe(1500);
    expect(await registrarPagamentoEntregadorComDespesa("Júnior", 1000, "2026-12-17", 302, 2500, "chave-p1")).toBeNull();
    expect(await registrarPagamentoEntregadorComDespesa("Júnior", 1000, "2026-12-17", 303, 9999, "chave-p2")).toBeNull();
    const pagos = (await leerPagamentosEntregador()).filter((x) => x.entregador === "Júnior");
    expect(pagos).toHaveLength(1);
    expect(pagos[0].valor).toBe(1500);
    const despesas = (await leerLancamentos()).filter((l) => l.categoria === "Pagamento a entregadores" && l.fornecedor === "Júnior");
    expect(despesas).toHaveLength(1);
    expect(despesas[0].valor).toBe(1500);
  });

  it("Fecho realizado é idempotente com a mesma chave; ajuste destrava pendente negativo com conta a zero", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "f1", total: 13000, taxa: 0 }) }]);
    await editarEntregaDomicilio("f1", { estado: "entregue", pagamento: "tpa", entregador: "João" });
    expect(await registarFechoTpa(7000, 100, "chave-1")).toBe(7000);
    // Duplo clique/retry com a mesma chave e valor: não regista outra vez.
    expect(await registarFechoTpa(7000, 101, "chave-1")).toBe(7000);
    expect(await fechoPendenteTpa()).toMatchObject({ pendente: 6000, fechos: 7000 });
    // Mesma chave com valor diferente recusa.
    expect(await registarFechoTpa(6000, 102, "chave-1")).toBeNull();
    expect((await fechoPendenteTpa()).pendente).toBe(6000);
    // Fecho total e correção pós-fecho: pendente negativo; ajustar para 0 com teto negativo funciona.
    expect(await registarFechoTpa(6000, 103, "chave-2")).toBe(6000);
    await editarEntregaDomicilio("f1", { estado: "cancelada", pagamento: null, motivo: "engano" });
    expect((await fechoPendenteTpa()).pendente).toBe(-13000);
    expect(await ajustarFechoPendente(0, -13000)).toBe(0);
    expect((await fechoPendenteTpa()).pendente).toBe(0);
  });
});

describe("despesa fixa a pagar: «Paguei» idempotente e ciclo de 25 dias", () => {
  it("paga uma só vez, lança a despesa do mês e o seguinte só volta 25 dias depois", async () => {
    await guardarConfigFinancas({
      despesasFixas: [{ id: "net", descricao: "Internet", categoria: "Internet e telefone", valor: 10000, dia: 5, desde: "2026-12", moeda: "KZ", proximaData: "2026-12-05" }],
    });
    const r = await pagarDespesaFixa({ id: "net", ciclo: "2026-12-05", mes: "2026-12", valorKz: 9500, chaveIdempotencia: "chave-1" }, "2026-12-09", 100);
    expect(r).toEqual({ estado: "pago", valorKz: 9500, proximaData: "2027-01-03" });
    const lanc = (await leerLancamentos()).filter((l) => l.id.startsWith("fixa-net-"));
    expect(lanc).toHaveLength(1);
    expect(lanc[0]).toMatchObject({ tipo: "despesa", data: "2026-12-09", valor: 9500, categoria: "Internet e telefone" });
    // Retry com a mesma chave e clique novo com outra chave: nada duplica.
    expect((await pagarDespesaFixa({ id: "net", ciclo: "2026-12-05", mes: "2026-12", valorKz: 9500, chaveIdempotencia: "chave-1" }, "2026-12-09", 101)).estado).toBe("ja_registado");
    expect((await pagarDespesaFixa({ id: "net", ciclo: "2026-12-05", mes: "2026-12", valorKz: 9500, chaveIdempotencia: "chave-2" }, "2026-12-10", 102)).estado).toBe("ja_registado");
    expect((await leerLancamentos()).filter((l) => l.id.startsWith("fixa-net-"))).toHaveLength(1);
    const config = await leerConfigFinancas();
    expect(config.despesasFixas[0].proximaData).toBe("2027-01-03");
    expect(config.despesasFixas[0].pagamentos).toHaveLength(1);
    // Antes dos 25 dias não está a pagar; no dia certo, paga o ciclo novo.
    expect((await pagarDespesaFixa({ id: "net", ciclo: "2027-01-03", mes: "2027-01", valorKz: 10000, chaveIdempotencia: "chave-3" }, "2027-01-02", 103)).estado).toBe("nao_pendente");
    expect((await pagarDespesaFixa({ id: "net", ciclo: "2027-01-03", mes: "2027-01", valorKz: 10000, chaveIdempotencia: "chave-3" }, "2027-01-03", 104)).estado).toBe("pago");
    expect((await leerLancamentos()).filter((l) => l.id.startsWith("fixa-net-"))).toHaveLength(2);
  });

  it("data completa do pagamento manda: «Pago em» e volta 25 dias depois dela, não de hoje", async () => {
    await guardarConfigFinancas({
      despesasFixas: [{ id: "net2", descricao: "Internet", categoria: "Internet e telefone", valor: 10000, dia: 5, desde: "2026-12", moeda: "KZ", proximaData: "2026-12-05" }],
    });
    // Pagou a 07/12/2026 mas só regista a 09/12: fica 07/12 e volta 01/01/2027.
    const r = await pagarDespesaFixa({ id: "net2", ciclo: "2026-12-05", mes: "2026-12", diaPagamento: "2026-12-07", valorKz: 9500, chaveIdempotencia: "chave-data" }, "2026-12-09", 100);
    expect(r).toEqual({ estado: "pago", valorKz: 9500, proximaData: "2027-01-01" });
    const config = await leerConfigFinancas();
    expect(config.despesasFixas[0].pagamentos?.[0]).toMatchObject({ dia: "2026-12-07", mes: "2026-12" });
    expect((await leerLancamentos()).find((l) => l.id === "fixa-net2-2026-12-05")).toMatchObject({ data: "2026-12-07", valor: 9500 });
    // Data que não existe recusa sem registar.
    expect((await pagarDespesaFixa({ id: "net2", ciclo: "2027-01-01", mes: "2027-01", diaPagamento: "2027-02-30", valorKz: 9500 }, "2027-01-01", 101)).estado).toBe("conflito");
  });

  it("apagar o pagamento lançado recalcula e deixa lançar outra vez já com a data", async () => {
    await guardarConfigFinancas({
      despesasFixas: [{ id: "net3", descricao: "Internet", categoria: "Internet e telefone", valor: 10000, dia: 5, desde: "2026-12", moeda: "KZ", proximaData: "2026-12-05" }],
      fixasApagadas: ["fixa-net3-2026-12-05"],
    });
    await pagarDespesaFixa({ id: "net3", ciclo: "2026-12-05", mes: "2026-12", valorKz: 9500, chaveIdempotencia: "chave-1" }, "2026-12-09", 100);
    expect((await leerLancamentos()).filter((l) => l.id.startsWith("fixa-net3-"))).toHaveLength(1);
    // Apagar o lançado: sai o lançamento e o pagamento, o ciclo volta a ficar a pagar.
    expect(await apagarPagamentoDespesaFixa("net3", "fixa-net3-2026-12-05")).toBe(true);
    expect((await leerLancamentos()).filter((l) => l.id.startsWith("fixa-net3-"))).toHaveLength(0);
    const config = await leerConfigFinancas();
    expect(config.despesasFixas[0].pagamentos).toHaveLength(0);
    expect(config.despesasFixas[0].proximaData).toBe("2026-12-05");
    expect(config.fixasApagadas).not.toContain("fixa-net3-2026-12-05");
    // Lançar outra vez, agora com a data completa certa: sem bloqueio de duplicado.
    const r = await pagarDespesaFixa({ id: "net3", ciclo: "2026-12-05", mes: "2026-12", diaPagamento: "2026-12-07", valorKz: 9000, chaveIdempotencia: "chave-2" }, "2026-12-09", 101);
    expect(r).toEqual({ estado: "pago", valorKz: 9000, proximaData: "2027-01-01" });
    expect((await leerLancamentos()).find((l) => l.id === "fixa-net3-2026-12-05")).toMatchObject({ data: "2026-12-07", valor: 9000 });
    // Id que não é desta fixa não apaga nada.
    expect(await apagarPagamentoDespesaFixa("net3", "fixa-outra-2026-12-05")).toBe(false);
    expect((await leerLancamentos()).filter((l) => l.id.startsWith("fixa-net3-"))).toHaveLength(1);
  });

  it("em USD guarda dólares, câmbio e Kz final", async () => {
    await guardarConfigFinancas({
      despesasFixas: [{ id: "srv", descricao: "Servidor", categoria: "Outras", valor: 0, dia: 1, desde: "2026-12", moeda: "USD", valorUsdCentimos: 2000, proximaData: "2026-12-01" }],
    });
    const r = await pagarDespesaFixa(
      { id: "srv", ciclo: "2026-12-01", mes: "2026-12", valorKz: 28000, usdCentimos: 2000, cambio: 1400, chaveIdempotencia: "chave-usd" },
      "2026-12-09",
      100,
    );
    expect(r.estado).toBe("pago");
    const config = await leerConfigFinancas();
    expect(config.despesasFixas[0].pagamentos?.[0]).toMatchObject({ valorKz: 28000, usdCentimos: 2000, cambio: 1400, mes: "2026-12" });
    expect((await leerLancamentos()).find((l) => l.id === "fixa-srv-2026-12-01")?.valor).toBe(28000);
  });
});

describe("entrega fechada não ressuscita + botão Desfazer", () => {
  it("snapshot velho da IA com o mesmo id não pisa uma entregue/cancelada", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "dinheiro", entregador: "Júnior" }, 40);
    // A IA leu-a agendada e só guardou depois do fecho, reutilizando o id.
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ actualizadoEn: 50 }), origem: "assistente" }]);
    const todas = await leerEntregasDomicilio({ dia: "2026-12-07" });
    expect(todas).toHaveLength(1);
    expect(todas[0]).toMatchObject({ estado: "entregue", pagamento: "dinheiro" });
  });

  it("a análise da conversa não recria agendada ao lado da entregue/cancelada/remarcada no mesmo horário", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "dinheiro" }, 40);
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "e2", creadoEn: 50, actualizadoEn: 50 }), origem: "analise" }]);
    expect(await leerEntregasDomicilio({ dia: "2026-12-07" })).toHaveLength(1);
    // Pedido novo a sério (assistente/manual) no mesmo horário continua a poder criar entrega nova.
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "e3", creadoEn: 60, actualizadoEn: 60 }), origem: "manual" }]);
    const todas = await leerEntregasDomicilio({ dia: "2026-12-07" });
    expect(todas).toHaveLength(2);
    expect(todas.find((e) => e.id === "e3")?.estado).toBe("agendada");
    expect(todas.find((e) => e.id === "e1")?.estado).toBe("entregue");
  });

  it("remarcar para o mesmo dia não cria gémea e duplo remarcar não duplica", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    expect(await remarcarEntregaDomicilio("e1", "2026-12-07", null, 40)).toBeNull();
    const nova = await remarcarEntregaDomicilio("e1", "2026-12-08", null, 50);
    const outra = await remarcarEntregaDomicilio("e1", "2026-12-08", null, 60);
    expect(outra?.id).toBe(nova?.id);
    expect(await leerEntregasDomicilio({ dia: "2026-12-08" })).toHaveLength(1);
    // E a análise não volta a agendar o dia antigo da remarcada.
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "e9", creadoEn: 70, actualizadoEn: 70 }), origem: "analise" }]);
    expect((await leerEntregasDomicilio({ dia: "2026-12-07" })).filter((e) => e.estado === "agendada")).toHaveLength(0);
  });

  it("remarcar com dia e hora: nova nasce na hora escolhida; mesmo dia hora futura vale; passada não", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]); // 2026-12-07 às 15:00
    // Outro dia com hora nova.
    const nova = await remarcarEntregaDomicilio("e1", "2026-12-08", "cliente pediu", 50, null, "09:30");
    expect(nova).toMatchObject({ dia: "2026-12-08", hora: "09:30", estado: "agendada" });
    // Duplo clique com o mesmo dia+hora devolve a mesma, sem duplicar.
    const outra = await remarcarEntregaDomicilio("e1", "2026-12-08", null, 60, null, "09:30");
    expect(outra?.id).toBe(nova?.id);
    expect(await leerEntregasDomicilio({ dia: "2026-12-08" })).toHaveLength(1);
    // Desfazer repõe dia e hora originais.
    const r = await desfazerEntregaDomicilio("e1", 70);
    expect(r?.entrega).toMatchObject({ estado: "agendada", dia: "2026-12-07", hora: "15:00" });
    // Mesmo dia com hora diferente ainda futura (agora 10:00 em Luanda = 09:00 UTC): vale.
    const manha = Date.UTC(2026, 11, 7, 9, 0);
    const hoje = await remarcarEntregaDomicilio("e1", "2026-12-07", null, manha, null, "16:00");
    expect(hoje).toMatchObject({ dia: "2026-12-07", hora: "16:00", estado: "agendada" });
    await desfazerEntregaDomicilio("e1", manha + 1000);
    // Mesma hora e hora já passada recusam, sem criar gémea.
    expect(await remarcarEntregaDomicilio("e1", "2026-12-07", null, manha + 2000, null, "15:00")).toBeNull();
    expect(await remarcarEntregaDomicilio("e1", "2026-12-07", null, manha + 3000, null, "08:00")).toBeNull();
    expect((await leerEntregasDomicilio({ dia: "2026-12-07" })).filter((e) => e.estado === "agendada")).toHaveLength(1);
  });

  it("desfazer entregue/cancelada volta exatamente ao estado anterior e é idempotente", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ entregador: "Júnior" }) }]);
    const fechada = await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "tpa", entregador: "Júnior" }, 40);
    expect(fechada?.desfazer).toMatchObject({ anterior: "agendada", diaAnterior: "2026-12-07", horaAnterior: "15:00" });
    const r = await desfazerEntregaDomicilio("e1", 50);
    expect(r?.resultado).toBe("desfeito");
    expect(r?.entrega).toMatchObject({ estado: "agendada", dia: "2026-12-07", hora: "15:00", pagamento: null, entregador: "Júnior", desfazer: null });
    expect((await desfazerEntregaDomicilio("e1", 60))?.resultado).toBe("sem_desfazer");

    await editarEntregaDomicilio("e1", { estado: "cancelada", motivo: "não atendeu (Júnior)" }, 70);
    const r2 = await desfazerEntregaDomicilio("e1", 80);
    expect(r2?.entrega).toMatchObject({ estado: "agendada", motivo: null });
  });

  it("desfazer remarcar apaga a nova e repõe a original; se a nova já fechou, conflito", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    const nova = await remarcarEntregaDomicilio("e1", "2026-12-08", "cliente pediu", 40);
    expect(nova?.estado).toBe("agendada");
    const r = await desfazerEntregaDomicilio("e1", 50);
    expect(r?.resultado).toBe("desfeito");
    expect(r?.entrega).toMatchObject({ estado: "agendada", dia: "2026-12-07", hora: "15:00", motivo: null });
    expect(await leerEntregasDomicilio({ dia: "2026-12-08" })).toHaveLength(0);

    const nova2 = await remarcarEntregaDomicilio("e1", "2026-12-09", null, 60);
    await editarEntregaDomicilio(nova2!.id, { estado: "entregue", pagamento: "dinheiro" }, 70);
    expect((await desfazerEntregaDomicilio("e1", 80))?.resultado).toBe("conflito");
    expect((await leerEntregasDomicilio({ dia: "2026-12-07" }))[0].estado).toBe("remarcada");
  });

  it("não desfaz por cima de uma alteração posterior de outra pessoa", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    await editarEntregaDomicilio("e1", { estado: "cancelada", motivo: "engano" }, 40);
    // Outra pessoa corrigiu entretanto para entregue: o snapshot já não corresponde.
    await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "dinheiro" }, 50);
    // O snapshot válido é o da última ação (voltar a cancelada), nunca o antigo.
    expect((await leerEntregasDomicilio({ dia: "2026-12-07" }))[0].desfazer?.anterior).toBe("cancelada");
    const r = await desfazerEntregaDomicilio("e1", 60);
    expect(r?.resultado).toBe("desfeito");
    expect(r?.entrega.estado).toBe("cancelada");
  });
});

describe("eliminar entrega no painel", () => {
  it("elimina agendada/cancelada/remarcada, é idempotente e não apaga o cliente", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    const r = await eliminarEntregaDomicilio("e1", 40);
    expect(r?.resultado).toBe("eliminada");
    expect(await leerEntregasDomicilio({ dia: "2026-12-07" })).toHaveLength(0);
    expect((await eliminarEntregaDomicilio("e1", 50))?.resultado).toBe("ja_eliminada");
    expect(await eliminarEntregaDomicilio("nao-existe", 60)).toBeNull();
    expect(await leerLead(lead.id)).not.toBeNull();
  });

  it("entregue e em_rota não se eliminam direto: primeiro desfazer/corrigir", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    await editarEntregaDomicilio("e1", { estado: "em_rota" }, 40);
    expect((await eliminarEntregaDomicilio("e1", 50))?.resultado).toBe("recusada");
    await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "dinheiro" }, 60);
    expect((await eliminarEntregaDomicilio("e1", 70))?.resultado).toBe("recusada");
    expect(await leerEntregasDomicilio({ dia: "2026-12-07" })).toHaveLength(1);
    // Depois de desfazer o entregue, já elimina.
    await desfazerEntregaDomicilio("e1", 80);
    await editarEntregaDomicilio("e1", { estado: "agendada", pagamento: null }, 90);
    expect((await eliminarEntregaDomicilio("e1", 100))?.resultado).toBe("eliminada");
  });

  it("a análise da conversa não recria a eliminada; pedido novo manual entra", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    await eliminarEntregaDomicilio("e1", 40);
    // Snapshot velho com o mesmo id e inferência da análise no mesmo horário: nada volta.
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ actualizadoEn: 50 }), origem: "assistente" }]);
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "e2", creadoEn: 60, actualizadoEn: 60 }), origem: "analise" }]);
    expect(await leerEntregasDomicilio({ dia: "2026-12-07" })).toHaveLength(0);
    // Pedido novo a sério, com id novo, continua a poder marcar no mesmo horário.
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "e3", creadoEn: 70, actualizadoEn: 70 }), origem: "manual" }]);
    const todas = await leerEntregasDomicilio({ dia: "2026-12-07" });
    expect(todas).toHaveLength(1);
    expect(todas[0].id).toBe("e3");
  });

  it("eliminar só o registo escolhido da remarcação, sem cascata; desfazer não ressuscita", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    const nova = await remarcarEntregaDomicilio("e1", "2026-12-08", null, 40);
    // Eliminar a nova: a remarcada original fica, e desfazer a remarcação já não a ressuscita.
    expect((await eliminarEntregaDomicilio(nova!.id, 50))?.resultado).toBe("eliminada");
    expect((await leerEntregasDomicilio({ dia: "2026-12-07" }))[0].estado).toBe("remarcada");
    expect((await desfazerEntregaDomicilio("e1", 60))?.resultado).toBe("conflito");
    expect((await leerEntregasDomicilio({ dia: "2026-12-07" }))[0].estado).toBe("remarcada");
    // Eliminar a remarcada original também é só esse registo.
    expect((await eliminarEntregaDomicilio("e1", 70))?.resultado).toBe("eliminada");
    expect(await leerEntregasDomicilio({ dia: "2026-12-07" })).toHaveLength(0);
    expect(await desfazerEntregaDomicilio("e1", 80)).toBeNull();
  });
});

describe("pagamento dividido na entrega", () => {
  it("3 000 físico + 3 000 transferência: físico do entregador e fecho TPA contam só a sua parte", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "pd1", total: 6000, taxa: 0 }) }]);
    const e = await editarEntregaDomicilio("pd1", { estado: "entregue", pagamento: "dinheiro", pagamentos: { dinheiro: 3000, transferencia: 3000 }, entregador: "João" });
    expect(e).toMatchObject({ estado: "entregue", pagamentos: { dinheiro: 3000, transferencia: 3000 } });
    // Só os 3 000 físicos estão na mão do entregador; a transferência não passa por ele.
    expect(await dinheiroDoEntregador("João")).toMatchObject({ cobrado: 3000, emMao: 3000 });
    expect((await fechoPendenteTpa()).pendente).toBe(0);
  });

  it("5 000 transferência + 1 000 físico sem entregador: físico cai em «Com a empresa»", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "pd2", total: 6000, taxa: 0 }) }]);
    await editarEntregaDomicilio("pd2", { estado: "entregue", pagamento: "transferencia", pagamentos: { transferencia: 5000, dinheiro: 1000 } });
    expect(await dinheiroDaEmpresa()).toMatchObject({ dinheiroSemEntregador: 1000, emMao: 1000 });
  });

  it("parte TPA entra no fecho pendente só pelo seu valor; corrigir a repartição acompanha", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "pd3", total: 6000, taxa: 0 }) }]);
    await semearBaseFechoPendente();
    await editarEntregaDomicilio("pd3", { estado: "entregue", pagamento: "tpa", pagamentos: { tpa: 4000, dinheiro: 2000 }, entregador: "João" });
    expect((await fechoPendenteTpa()).pendente).toBe(4000);
    expect((await dinheiroDoEntregador("João")).emMao).toBe(2000);
    // Correção posterior: afinal foi tudo transferência.
    await editarEntregaDomicilio("pd3", { pagamento: "transferencia", pagamentos: { transferencia: 6000 } });
    expect((await fechoPendenteTpa()).pendente).toBe(0);
    expect((await dinheiroDoEntregador("João")).emMao).toBe(0);
  });

  it("desfazer repõe o estado anterior sem dinheiro preso; voltar a agendada limpa a repartição", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "pd4", total: 6000, taxa: 0 }) }]);
    await editarEntregaDomicilio("pd4", { estado: "entregue", pagamento: "dinheiro", pagamentos: { dinheiro: 3000, transferencia: 3000 }, entregador: "João" }, 100);
    expect((await dinheiroDoEntregador("João")).emMao).toBe(3000);
    const r = await desfazerEntregaDomicilio("pd4", 200);
    expect(r?.resultado).toBe("desfeito");
    expect(r?.entrega).toMatchObject({ estado: "agendada", pagamento: null, pagamentos: null });
    expect((await dinheiroDoEntregador("João")).emMao).toBe(0);
    // Marcar outra vez e corrigir o estado à mão também limpa.
    await editarEntregaDomicilio("pd4", { estado: "entregue", pagamento: "dinheiro", pagamentos: { dinheiro: 6000 }, entregador: "João" }, 300);
    const volta = await editarEntregaDomicilio("pd4", { estado: "agendada" }, 400);
    expect(volta).toMatchObject({ estado: "agendada", pagamento: null, pagamentos: null });
    expect((await dinheiroDoEntregador("João")).emMao).toBe(0);
  });

  it("método único continua como antes, sem repartição guardada", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega({ id: "pd5", total: 6000, taxa: 0 }) }]);
    const e = await editarEntregaDomicilio("pd5", { estado: "entregue", pagamento: "dinheiro", pagamentos: null, entregador: "João" });
    expect(e).toMatchObject({ pagamento: "dinheiro", pagamentos: null });
    expect((await dinheiroDoEntregador("João")).emMao).toBe(6000);
  });
});
