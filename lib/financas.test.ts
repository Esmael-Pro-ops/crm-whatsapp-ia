import { describe, expect, it } from "vitest";
import type { Entrega } from "./entregas";
import {
  CATEGORIA_PAGAMENTO_ENTREGADOR,
  CATEGORIA_PESSOAL,
  CONFIG_FINANCAS,
  caixa,
  calcularDashboard,
  contaCronologica,
  cambioMedioRedotPay,
  criarAjusteStock,
  criarMovimentoRedotPay,
  erroAoApagarRedotPay,
  movimentosRedotPay,
  saldoRedotPayCentimos,
  calcularStock,
  calcularDinheiroLivre,
  dataCompleta,
  ehDataCompleta,
  despesasFixasPendentes,
  despesasLancadasRecentes,
  estadosDespesasFixas,
  ganhosDosEntregadores,
  gastoEmKz,
  type Lancamento,
  lancamentoDeCorpo,
  repartirSaldo,
  resumirFinancas,
  saldoDeCaixa,
  somarDias,
  taxaAdicionalDaSemana,
} from "./financas";

const l = (x: Partial<Lancamento>): Lancamento => ({ id: "x", tipo: "despesa", data: "2026-12-05", descricao: "d", categoria: "Outras", fornecedor: "", produto: "", quantidade: 0, valor: 0, criadoEm: 1, ...x });
const e = (x: Partial<Entrega>): Entrega =>
  ({ id: "e", leadId: "l", nombre: "Ana", telefono: "1", producto: "Sabão preto", cantidad: 1, precio: 6000, subtotal: 6000, zona: null, taxa: 0, total: 6000, dia: "2026-12-05", hora: "", local: "", localPorConfirmar: true, estado: "entregue", motivo: null, pagamento: "dinheiro", audio: null, creadoEn: 1, actualizadoEn: 1, ...x }) as Entrega;

describe("finanças", () => {
  const lancamentos = [
    l({ id: "c1", tipo: "compra", produto: "Sabão preto", quantidade: 10, valor: 30000, fornecedor: "Mercado" }),
    l({ id: "d1", tipo: "despesa", categoria: "Publicidade", valor: 5000 }),
    l({ id: "i1", tipo: "entrada", descricao: "Saldo inicial", valor: 20000, data: "2026-11-30" }),
  ];
  const entregas = [e({ id: "1", cantidad: 2, total: 12000 }), e({ id: "2", estado: "cancelada", total: 6000 }), e({ id: "3", dia: "2026-11-10", total: 6000 })];

  it("o resumo do mês: vendas entregues, compras, despesas e lucro", () => {
    expect(resumirFinancas(lancamentos, entregas, "2026-12-01", "2026-12-31")).toMatchObject({ vendas: 12000, entregasEntregues: 1, compras: 30000, despesas: 5000, outrasEntradas: 0, lucro: -23000 });
  });

  it("o saldo de caixa conta tudo desde o início", () => {
    expect(saldoDeCaixa(lancamentos, entregas)).toBe(20000 + 12000 + 6000 - 30000 - 5000);
  });

  it("o stock: comprado menos vendido, com o custo médio", () => {
    expect(calcularStock(lancamentos, entregas, ["Sabão preto", "Clareador labial"])).toEqual([
      { produto: "Sabão preto", comprado: 10, vendido: 3, ajuste: 0, stock: 7, custoMedio: 3000 },
      { produto: "Clareador labial", comprado: 0, vendido: 0, ajuste: 0, stock: 0, custoMedio: 0 },
    ]);
  });

  it("stock e custo contam todos os produtos da entrega (adicional incluído)", () => {
    const multi = e({
      id: "m", cantidad: 3, subtotal: 19000, total: 19000,
      itens: [
        { producto: "Sabão preto", cantidad: 2, precio: 6000 },
        { producto: "Clareador labial", cantidad: 1, precio: 7000 },
      ],
    });
    const compras = [...lancamentos, l({ id: "c2", tipo: "compra", produto: "Clareador labial", quantidade: 5, valor: 10000 })];
    expect(calcularStock(compras, [multi], ["Sabão preto", "Clareador labial"])).toEqual([
      { produto: "Sabão preto", comprado: 10, vendido: 2, ajuste: 0, stock: 8, custoMedio: 3000 },
      { produto: "Clareador labial", comprado: 5, vendido: 1, ajuste: 0, stock: 4, custoMedio: 2000 },
    ]);
    const dash = calcularDashboard({ lancamentos: compras, entregas: [multi], gastoAnuncios: [], config: CONFIG_FINANCAS }, "2026-12-01", "2026-12-31");
    expect(dash.custoProdutos).toBe(2 * 3000 + 1 * 2000);
    expect(dash.faturamento).toBe(19000);
  });

  it("ajuste direto de stock: quantidade final manda, diferença com o sinal certo e sem dinheiro", () => {
    const compras = [l({ id: "c9", tipo: "compra", produto: "Clareador labial", quantidade: 5, valor: 10000 })];
    const catalogo = ["Clareador labial"];
    // 5 → 0: saída de −5 (nunca +5), valor 0, nota com antes → depois.
    const paraZero = criarAjusteStock(compras, [], catalogo, "Clareador labial", 0, "2026-12-24", 99);
    expect(paraZero).toMatchObject({ produto: "Clareador labial", antes: 5, depois: 0, diferenca: -5 });
    if (typeof paraZero === "string" || !paraZero.lancamento) throw new Error("devia registar");
    expect(paraZero.lancamento).toMatchObject({ tipo: "ajuste", categoria: "Ajuste de stock", quantidade: -5, valor: 0, data: "2026-12-24", descricao: "Ajuste de stock: 5 → 0 un" });
    const comAjuste = [...compras, paraZero.lancamento];
    expect(calcularStock(comAjuste, [], catalogo)).toEqual([
      { produto: "Clareador labial", comprado: 5, vendido: 0, ajuste: -5, stock: 0, custoMedio: 2000 },
    ]);
    // Sem dinheiro: resumo e caixa iguais com e sem o ajuste; apagar volta a 5.
    expect(resumirFinancas(comAjuste, [], "2026-12-01", "2026-12-31")).toEqual(resumirFinancas(compras, [], "2026-12-01", "2026-12-31"));
    expect(saldoDeCaixa(comAjuste, [])).toBe(saldoDeCaixa(compras, []));
    // Maior que o atual: entrada positiva. Igual: não regista nada.
    expect(criarAjusteStock(comAjuste, [], catalogo, "clareador labial", 3, "2026-12-24", 100)).toMatchObject({ antes: 0, depois: 3, diferenca: 3 });
    expect(criarAjusteStock(compras, [], catalogo, "Clareador labial", 5, "2026-12-24", 101)).toMatchObject({ antes: 5, depois: 5, diferenca: 0, lancamento: null });
    // Inválidos recusam sem alterar nada; produto desconhecido também.
    for (const q of [-1, 1.5, "0", null, NaN]) {
      expect(typeof criarAjusteStock(compras, [], catalogo, "Clareador labial", q, "2026-12-24", 102)).toBe("string");
    }
    expect(typeof criarAjusteStock(compras, [], catalogo, "Produto que não existe", 0, "2026-12-24", 103)).toBe("string");
    // O formulário genérico nunca cria ajuste: o tipo não é aceite por lancamentoDeCorpo.
    expect(lancamentoDeCorpo({ tipo: "ajuste", data: "2026-12-24", produto: "Clareador labial", quantidade: -5, valor: 0 }, 9)).toBe("Escolhe o tipo: compra, despesa ou entrada");
  });

  it("revê o que chega do painel", () => {
    expect(lancamentoDeCorpo({ tipo: "compra", data: "2026-12-05", produto: "Sabão preto", quantidade: 5, valor: 15000, fornecedor: "Ana" }, 9)).toMatchObject({ tipo: "compra", quantidade: 5, fornecedor: "Ana" });
    expect(lancamentoDeCorpo({ tipo: "despesa", data: "2026-12-05", valor: 100 }, 9)).toBe("Escreve uma descrição");
    expect(lancamentoDeCorpo({ tipo: "x", data: "2026-12-05", valor: 1 }, 9)).toBe("Escolhe o tipo: compra, despesa ou entrada");
  });
});

describe("dashboard", () => {
  const config = { ...CONFIG_FINANCAS, cambio: [{ desde: "2026-12-01", kz: 1000 }, { desde: "2026-12-10", kz: 1100 }] };
  const lanc = [
    l({ id: "c1", tipo: "compra", produto: "Sabão preto", quantidade: 10, valor: 30000, data: "2026-11-20" }),
    l({ id: "d1", tipo: "despesa", categoria: "Publicidade", valor: 5000 }),
    l({ id: "p1", tipo: "despesa", categoria: CATEGORIA_PESSOAL, valor: 2000 }),
  ];
  const ents = [
    e({ id: "1", cantidad: 2, total: 15000, taxa: 3000, taxaExtra: 200, entregador: "João" }),
    e({ id: "2", estado: "cancelada", entregador: "João" }),
  ];
  const gasto = [
    { dia: "2026-12-05", centimos: 1000, moeda: "USD" },
    { dia: "2026-12-12", centimos: 1000, moeda: "USD" },
  ];

  it("o lucro real desconta o custo do vendido, o entregador, os anúncios e as despesas; o pessoal não", () => {
    expect(calcularDashboard({ lancamentos: lanc, entregas: ents, gastoAnuncios: gasto, config }, "2026-12-01", "2026-12-31")).toMatchObject({
      // A taxa adicional (200) é do entregador: não entra no faturamento nem no custo.
      faturamento: 15000 - 200,
      custoProdutos: 6000,
      // 2 produtos entregues: 2 × 1000, mais a taxa da zona.
      entregadores: 2 * 1000 + 3000,
      anuncios: 10000 + 11000,
      despesas: 5000,
      retiradas: 2000,
      lucro: 14800 - 6000 - 5000 - 21000 - 5000,
    });
  });

  it("«Paguei»: a despesa aparece nas despesas, mas lucro e caixa não contam duas vezes", () => {
    // Entrega: 2× Sabão, total 15 000 (taxa zona 3 000, adicional 200 do entregador).
    // Ganho do entregador = 2×1000 + 3000 + 200 = 5 200; custo no lucro = 5 000 (sem a adicional).
    const despesaPaguei = l({ id: "desp-pag-1", tipo: "despesa", categoria: CATEGORIA_PAGAMENTO_ENTREGADOR, descricao: "Pagamento ao entregador João", valor: 5200 });
    const antes = calcularDashboard({ lancamentos: lanc, entregas: ents, gastoAnuncios: gasto, config }, "2026-12-01", "2026-12-31");
    const depois = calcularDashboard({ lancamentos: [...lanc, despesaPaguei], entregas: ents, gastoAnuncios: gasto, config }, "2026-12-01", "2026-12-31");
    // Despesas do mês sobem o valor pago e a categoria aparece; faturamento e lucro não mexem.
    expect(depois.despesas).toBe(antes.despesas + 5200);
    expect(depois.pagamentosEntregadores).toBe(5200);
    expect(depois.porCategoria).toContainEqual({ categoria: CATEGORIA_PAGAMENTO_ENTREGADOR, valor: 5200 });
    expect(depois.faturamento).toBe(antes.faturamento);
    expect(depois.lucro).toBe(antes.lucro);
    // Caixa: sai uma vez pelo pagamento; a despesa lançada não tira outra vez.
    const caixaAntes = caixa({ lancamentos: lanc, entregas: ents, gastoAnuncios: gasto, config, pagamentos: [] });
    const caixaDepois = caixa({ lancamentos: [...lanc, despesaPaguei], entregas: ents, gastoAnuncios: gasto, config, pagamentos: [{ valor: 5200 }] });
    expect(caixaDepois).toBe(caixaAntes - 5200);
  });

  it("despesas lançadas recentes: só manuais, recentes primeiro, limite 30", () => {
    const muitas = Array.from({ length: 35 }, (_, i) =>
      l({ id: `m${String(i).padStart(2, "0")}`, tipo: "despesa", data: `2026-11-${String((i % 28) + 1).padStart(2, "0")}`, valor: 100 }),
    );
    const lista = despesasLancadasRecentes([
      ...muitas,
      l({ id: "nova", tipo: "despesa", data: "2026-12-20", descricao: "Táxi", categoria: "Transporte e entregas", valor: 3000 }),
      l({ id: "mesma-data-b", tipo: "despesa", data: "2026-12-20", valor: 500 }),
      l({ id: "fixa-net-2026-12", tipo: "despesa", data: "2026-12-21", valor: 10000 }),
      l({ id: "desp-pag-1", tipo: "despesa", categoria: CATEGORIA_PAGAMENTO_ENTREGADOR, data: "2026-12-21", valor: 5200 }),
      l({ id: "c9", tipo: "compra", data: "2026-12-21", valor: 30000 }),
      l({ id: "i9", tipo: "entrada", data: "2026-12-21", valor: 20000 }),
    ]);
    expect(lista).toHaveLength(30);
    // Mesma data: id maior primeiro; fixa, «Paguei», compra e entrada nunca entram.
    expect(lista.slice(0, 2).map((x) => x.id)).toEqual(["nova", "mesma-data-b"]);
    expect(lista.some((x) => x.id.startsWith("fixa-") || x.categoria === CATEGORIA_PAGAMENTO_ENTREGADOR || x.tipo !== "despesa")).toBe(false);
  });

  it("apagar uma despesa lançada recalcula despesas, lucro, categoria e caixa", () => {
    const despesa = l({ id: "taxi", tipo: "despesa", categoria: "Transporte e entregas", descricao: "Táxi", valor: 3000 });
    const com = [...lanc, despesa];
    const sem = com.filter((x) => x.id !== "taxi");
    const antes = calcularDashboard({ lancamentos: com, entregas: ents, gastoAnuncios: gasto, config }, "2026-12-01", "2026-12-31");
    const depois = calcularDashboard({ lancamentos: sem, entregas: ents, gastoAnuncios: gasto, config }, "2026-12-01", "2026-12-31");
    expect(depois.despesas).toBe(antes.despesas - 3000);
    expect(depois.lucro).toBe(antes.lucro + 3000);
    expect(antes.porCategoria).toContainEqual({ categoria: "Transporte e entregas", valor: 3000 });
    expect(depois.porCategoria.some((c) => c.categoria === "Transporte e entregas")).toBe(false);
    expect(caixa({ lancamentos: sem, entregas: ents, gastoAnuncios: gasto, config, pagamentos: [] })).toBe(
      caixa({ lancamentos: com, entregas: ents, gastoAnuncios: gasto, config, pagamentos: [] }) + 3000,
    );
  });

  it("a caixa desconta as compras, os pagamentos e o pessoal", () => {
    expect(caixa({ lancamentos: lanc, entregas: ents, gastoAnuncios: gasto, config, pagamentos: [{ valor: 4200 }] })).toBe(15000 - 30000 - 7000 - 4200 - 21000);
  });

  it("RedotPay: carregar tira dólares × câmbio da caixa sem baixar o lucro; pagar não tira outra vez", () => {
    const hoje = "2026-12-24";
    const carga = criarMovimentoRedotPay(lanc, { acao: "carregamento", dia: hoje, usd: 20, cambio: 1200, chaveIdempotencia: "carga-0001" }, hoje, 100);
    if (typeof carga === "string" || !carga.lancamento) throw new Error("carregamento devia registar");
    // $20 a 1.200 Kz/$: +2 000 cêntimos no cartão, 24 000 Kz fora da caixa.
    expect(carga.lancamento).toMatchObject({ tipo: "redotpay", quantidade: 2000, valor: 24000, data: hoje });
    expect(carga).toMatchObject({ antesCentimos: 0, depoisCentimos: 2000, jaRegistado: false });
    const comCarga = [...lanc, carga.lancamento];
    expect(saldoRedotPayCentimos(comCarga)).toBe(2000);
    expect(cambioMedioRedotPay(comCarga)).toBe(1200);
    // Sem gasto de anúncios no meio: o que se prova é só o efeito RedotPay na caixa.
    const caixaAntes = caixa({ lancamentos: lanc, entregas: ents, gastoAnuncios: [], config, pagamentos: [] });
    expect(caixa({ lancamentos: comCarga, entregas: ents, gastoAnuncios: [], config, pagamentos: [] })).toBe(caixaAntes - 24000);
    expect(saldoDeCaixa(comCarga, ents)).toBe(saldoDeCaixa(lanc, ents) - 24000);
    // Transferência, não despesa: lucro e despesas do mês intactos.
    const dashAntes = calcularDashboard({ lancamentos: lanc, entregas: ents, gastoAnuncios: gasto, config }, "2026-12-01", "2026-12-31");
    const dashCarga = calcularDashboard({ lancamentos: comCarga, entregas: ents, gastoAnuncios: gasto, config }, "2026-12-01", "2026-12-31");
    expect(dashCarga.lucro).toBe(dashAntes.lucro);
    expect(dashCarga.despesas).toBe(dashAntes.despesas);

    // Pagamento à Meta de $3: sai do cartão, caixa e lucro não mexem outra vez; o custo dos
    // anúncios fica registado ao câmbio médio, marcado para não sair da caixa.
    const pagamento = criarMovimentoRedotPay(comCarga, { acao: "pagamento", dia: hoje, usd: 3, chaveIdempotencia: "pag-000001" }, hoje, 200);
    if (typeof pagamento === "string" || !pagamento.lancamento) throw new Error("pagamento devia registar");
    expect(pagamento.lancamento).toMatchObject({ tipo: "redotpay", quantidade: -300, valor: 0 });
    expect(pagamento.pagamentoMeta).toMatchObject({ usd: 300, kz: 3600, redotpay: true });
    const comPagamento = [...comCarga, pagamento.lancamento];
    expect(saldoRedotPayCentimos(comPagamento)).toBe(1700);
    const configComPagamento = { ...config, pagamentosMeta: [...config.pagamentosMeta, pagamento.pagamentoMeta!] };
    expect(caixa({ lancamentos: comPagamento, entregas: ents, gastoAnuncios: [], config: configComPagamento, pagamentos: [] })).toBe(caixaAntes - 24000);
    // No lucro só muda o custo real dos anúncios: os $3 pagos a 1.200 valem mais 300 Kz que
    // a estimativa a 1.100 — o carregamento em si não baixa o lucro outra vez.
    expect(calcularDashboard({ lancamentos: comPagamento, entregas: ents, gastoAnuncios: gasto, config: configComPagamento }, "2026-12-01", "2026-12-31").lucro).toBe(dashAntes.lucro - 300);
    // Histórico: pagamento primeiro (mais recente), com dólares e Kz.
    expect(movimentosRedotPay(comPagamento).map((m) => [m.tipo, m.usdCentimos, m.kz])).toEqual([
      ["pagamento", -300, 0],
      ["carregamento", 2000, 24000],
    ]);
  });

  it("RedotPay reorganizado: $8 a 1.265 + $8 a 1.300, pagar $4 à Meta custa 5.130 Kz ao câmbio médio", () => {
    const hoje = "2026-12-24";
    const caixaAntes = caixa({ lancamentos: lanc, entregas: ents, gastoAnuncios: [], config, pagamentos: [] });
    const lucroAntes = calcularDashboard({ lancamentos: lanc, entregas: ents, gastoAnuncios: [], config }, "2026-12-01", "2026-12-31").lucro;
    const c1 = criarMovimentoRedotPay(lanc, { acao: "carregamento", dia: hoje, usd: 8, cambio: 1265, chaveIdempotencia: "carga-1265" }, hoje, 100);
    if (typeof c1 === "string" || !c1.lancamento) throw new Error("primeiro carregamento devia registar");
    // $8 × 1.265 = 10.120 Kz fora da caixa; lucro intacto (transferência).
    expect(c1.lancamento.valor).toBe(10120);
    const com1 = [...lanc, c1.lancamento];
    expect(caixa({ lancamentos: com1, entregas: ents, gastoAnuncios: [], config, pagamentos: [] })).toBe(caixaAntes - 10120);
    const c2 = criarMovimentoRedotPay(com1, { acao: "carregamento", dia: hoje, usd: 8, cambio: 1300, chaveIdempotencia: "carga-1300" }, hoje, 200);
    if (typeof c2 === "string" || !c2.lancamento) throw new Error("segundo carregamento devia registar");
    const com2 = [...com1, c2.lancamento];
    expect(saldoRedotPayCentimos(com2)).toBe(1600);
    // Câmbio médio ponderado dos $16 disponíveis: (10.120 + 10.400) / 16 = 1.282,5 — não o último.
    expect(cambioMedioRedotPay(com2)).toBe(1282.5);
    expect(calcularDashboard({ lancamentos: com2, entregas: ents, gastoAnuncios: [], config }, "2026-12-01", "2026-12-31").lucro).toBe(lucroAntes);
    const caixaComCargas = caixa({ lancamentos: com2, entregas: ents, gastoAnuncios: [], config, pagamentos: [] });
    expect(caixaComCargas).toBe(caixaAntes - 10120 - 10400);
    // Pagar $4 à Meta (pelo sítio dos pagamentos, a sair do saldo): custo 4 × 1.282,5 = 5.130 Kz.
    const pag = criarMovimentoRedotPay(com2, { acao: "pagamento", dia: hoje, usd: 4, chaveIdempotencia: "pag-meta-04" }, hoje, 300);
    if (typeof pag === "string" || !pag.lancamento) throw new Error("pagamento devia registar");
    expect(pag.pagamentoMeta).toMatchObject({ usd: 400, kz: 5130, redotpay: true });
    const comPag = [...com2, pag.lancamento];
    expect(saldoRedotPayCentimos(comPag)).toBe(1200);
    const configPag = { ...config, pagamentosMeta: [...config.pagamentosMeta, pag.pagamentoMeta!] };
    // Caixa intacta no pagamento; lucro baixa só pelo custo do pagamento.
    expect(caixa({ lancamentos: comPag, entregas: ents, gastoAnuncios: [], config: configPag, pagamentos: [] })).toBe(caixaComCargas);
    expect(calcularDashboard({ lancamentos: comPag, entregas: ents, gastoAnuncios: [], config: configPag }, "2026-12-01", "2026-12-31").lucro).toBe(lucroAntes - 5130);
    // Sem saldo suficiente recusa e nada regista.
    const grande = criarMovimentoRedotPay(comPag, { acao: "pagamento", dia: hoje, usd: 13, chaveIdempotencia: "pag-meta-13" }, hoje, 400);
    expect(typeof grande === "string" && grande).toContain("Saldo RedotPay insuficiente");
  });

  it("RedotPay: pagamento maior que o saldo recusa; ajuste acerta sem mexer na caixa; inválidos recusam", () => {
    const hoje = "2026-12-24";
    const carga = criarMovimentoRedotPay([], { acao: "carregamento", dia: hoje, usd: 20, cambio: 1200, chaveIdempotencia: "carga-0002" }, hoje, 100);
    if (typeof carga === "string" || !carga.lancamento) throw new Error("carregamento devia registar");
    const comCarga = [carga.lancamento];
    const grande = criarMovimentoRedotPay(comCarga, { acao: "pagamento", dia: hoje, usd: 25, chaveIdempotencia: "pag-000002" }, hoje, 200);
    expect(typeof grande === "string" && grande).toContain("Saldo RedotPay insuficiente");
    // Ajuste para o real da app ($17,50): diferença negativa, valor 0, caixa intacta.
    const ajuste = criarMovimentoRedotPay(comCarga, { acao: "ajuste", dia: hoje, saldoFinalUsd: 17.5, chaveIdempotencia: "ajuste-001" }, hoje, 300);
    if (typeof ajuste === "string" || !ajuste.lancamento) throw new Error("ajuste devia registar");
    expect(ajuste.lancamento).toMatchObject({ quantidade: -250, valor: 0 });
    expect(saldoRedotPayCentimos([...comCarga, ajuste.lancamento])).toBe(1750);
    // Ajuste igual ao registado não regista nada.
    const igual = criarMovimentoRedotPay([...comCarga, ajuste.lancamento], { acao: "ajuste", dia: hoje, saldoFinalUsd: 17.5, chaveIdempotencia: "ajuste-002" }, hoje, 400);
    expect(typeof igual !== "string" && igual.lancamento).toBeNull();
    // Inválidos: sem dólares, sem câmbio, data futura, ação desconhecida.
    expect(typeof criarMovimentoRedotPay([], { acao: "carregamento", usd: 0, cambio: 1200 }, hoje, 1)).toBe("string");
    expect(typeof criarMovimentoRedotPay([], { acao: "carregamento", usd: 20, cambio: 0 }, hoje, 1)).toBe("string");
    expect(typeof criarMovimentoRedotPay([], { acao: "carregamento", dia: "2026-12-25", usd: 20, cambio: 1200 }, hoje, 1)).toBe("string");
    expect(typeof criarMovimentoRedotPay([], { acao: "outra", usd: 20 }, hoje, 1)).toBe("string");
    // O formulário genérico nunca cria redotpay.
    expect(lancamentoDeCorpo({ tipo: "redotpay", data: hoje, descricao: "x", valor: 0 }, 9)).toBe("Escolhe o tipo: compra, despesa ou entrada");
  });

  it("RedotPay: duplo clique com a mesma chave não duplica; apagar recalcula e nunca deixa saldo negativo", () => {
    const hoje = "2026-12-24";
    const corpo = { acao: "carregamento", dia: hoje, usd: 20, cambio: 1200, chaveIdempotencia: "carga-0003" };
    const primeira = criarMovimentoRedotPay([], corpo, hoje, 100);
    if (typeof primeira === "string" || !primeira.lancamento) throw new Error("carregamento devia registar");
    const repetida = criarMovimentoRedotPay([primeira.lancamento], corpo, hoje, 101);
    expect(typeof repetida !== "string" && repetida.jaRegistado).toBe(true);
    expect(typeof repetida !== "string" && repetida.depoisCentimos).toBe(2000);
    const pagamento = criarMovimentoRedotPay([primeira.lancamento], { acao: "pagamento", dia: hoje, usd: 20, chaveIdempotencia: "pag-000003" }, hoje, 200);
    if (typeof pagamento === "string" || !pagamento.lancamento) throw new Error("pagamento devia registar");
    const todos = [primeira.lancamento, pagamento.lancamento];
    // Apagar o carregamento com o saldo já gasto deixaria −$20: recusa com explicação.
    expect(erroAoApagarRedotPay(todos, primeira.lancamento.id)).toContain("ficaria negativo");
    // Apagar o pagamento primeiro devolve o saldo; depois o carregamento já pode sair.
    expect(erroAoApagarRedotPay(todos, pagamento.lancamento.id)).toBeNull();
    expect(saldoRedotPayCentimos(todos.filter((x) => x.id !== pagamento.lancamento!.id))).toBe(2000);
    expect(erroAoApagarRedotPay([primeira.lancamento], primeira.lancamento.id)).toBeNull();
    expect(erroAoApagarRedotPay(todos, "nao-existe")).toContain("já não existe");
  });

  it("os ganhos do entregador: fixo por produto + taxa da zona + adicional; falhadas não contam", () => {
    const g = ganhosDosEntregadores(ents, [], ["João"], 1000, ["2026-12-01", "2026-12-07"]);
    expect(g).toEqual([{ entregador: "João", semana: 5200, entregasSemana: 1, aReceber: 5200, ultimoPagamento: null }]);
    expect(ganhosDosEntregadores(ents, [{ entregador: "João", valor: 5200, ts: 5 }], ["João"], 1000, ["2026-12-01", "2026-12-07"])[0].aReceber).toBe(0);
  });

  it("a taxa adicional da semana: segunda a domingo, só entregues, taxa zero não conta", () => {
    const semana: [string, string] = ["2026-12-21", "2026-12-27"]; // segunda a domingo
    const lista = [
      e({ id: "dom-antes", dia: "2026-12-20", taxaExtra: 900 }),
      e({ id: "segunda", dia: "2026-12-21", taxaExtra: 500 }),
      e({ id: "quarta", dia: "2026-12-23", taxaExtra: 700 }),
      e({ id: "domingo", dia: "2026-12-27", taxaExtra: 300 }),
      e({ id: "segunda-seguinte", dia: "2026-12-28", taxaExtra: 900 }),
      e({ id: "agendada", dia: "2026-12-22", estado: "agendada", taxaExtra: 900 }),
      e({ id: "cancelada", dia: "2026-12-22", estado: "cancelada", taxaExtra: 900 }),
      e({ id: "sem-taxa", dia: "2026-12-22", taxaExtra: 0 }),
      e({ id: "taxa-ausente", dia: "2026-12-22" }),
    ];
    expect(taxaAdicionalDaSemana(lista, semana)).toEqual({ valor: 1500, entregas: 3 });
    expect(taxaAdicionalDaSemana([], semana)).toEqual({ valor: 0, entregas: 0 });
    // Desfazer/corrigir uma entrega recalcula: sem a de quarta, ficam 800 em 2 entregas.
    expect(taxaAdicionalDaSemana(lista.map((x) => (x.id === "quarta" ? { ...x, estado: "agendada" as const } : x)), semana)).toEqual({ valor: 800, entregas: 2 });
  });

  it("o câmbio de cada dia", () => {
    expect(gastoEmKz({ dia: "2026-12-11", centimos: 250, moeda: "USD" }, config.cambio)).toBe(2750);
  });

  it("despesa fixa fica a pagar (não é despesa) e só volta 25 dias depois de paga", () => {
    const fixas = [{ id: "net", descricao: "Internet", categoria: "Internet e telefone", valor: 10000, dia: 5, desde: "2026-11" }];
    // Sem lançamento do ciclo: a pagar desde o dia 5, um só ciclo (novembro não empilha).
    expect(despesasFixasPendentes(fixas, [], "2026-12-09")).toMatchObject([{ id: "net", valorKzEstimado: 10000, dataDevida: "2026-12-05", ciclo: "2026-12-05" }]);
    expect(despesasFixasPendentes(fixas, [], "2026-12-03").map((x) => x.dataDevida)).toEqual(["2026-11-05"]);
    // Lançamento antigo do ciclo atual conta como pago: volta 25 dias depois dele.
    const antiga = [l({ id: "fixa-net-2026-12", data: "2026-12-05", valor: 10000 })];
    expect(despesasFixasPendentes(fixas, antiga, "2026-12-29")).toEqual([]);
    expect(despesasFixasPendentes(fixas, antiga, "2026-12-30").map((x) => x.ciclo)).toEqual(["2026-12-30"]);
    // Depois de pagar pelo «Paguei» (proximaData = pagamento + 25), escondida até lá.
    const paga = [{ ...fixas[0], proximaData: "2027-01-03", pagamentos: [{ id: "p1", ciclo: "2026-12-05", mes: "2026-12", dia: "2026-12-09", valorKz: 10000 }] }];
    expect(despesasFixasPendentes(paga, [], "2027-01-02")).toEqual([]);
    expect(despesasFixasPendentes(paga, [], "2027-01-03").map((x) => x.ciclo)).toEqual(["2027-01-03"]);
    // Ciclo apagado à mão no sistema antigo não volta como pendente; salta para +25 dias.
    expect(despesasFixasPendentes(fixas, [], "2026-12-09", 0, new Set(["fixa-net-2026-12"]))).toEqual([]);
    expect(despesasFixasPendentes(fixas, [], "2026-12-30", 0, new Set(["fixa-net-2026-12"])).map((x) => x.ciclo)).toEqual(["2026-12-30"]);
    // Antes do primeiro dia, ainda não aparece.
    expect(despesasFixasPendentes([{ ...fixas[0], desde: "2027-01" }], [], "2026-12-09")).toEqual([]);
  });

  it("datas completas das fixas: a pagar desde, paga em e volta 25 dias depois", () => {
    expect(dataCompleta("2026-12-17")).toBe("17/12/2026");
    expect(dataCompleta(somarDias("2026-12-17", 25))).toBe("11/01/2027");
    const base = { id: "net", descricao: "Internet", categoria: "Internet e telefone", valor: 10000, dia: 5, desde: "2026-11" };
    // Nunca paga: a pagar desde a data devida completa, sem pagamento inventado.
    expect(estadosDespesasFixas([base], [], "2026-12-17")).toMatchObject([
      { estado: "a_pagar", dataDevida: "2026-12-05", ultimoPagamentoDia: null, ultimoPagamentoMes: null },
    ]);
    // Paga pelo «Paguei» a 17/12/2026: paga nesse dia e volta a 11/01/2027.
    const paga = [{ ...base, proximaData: "2027-01-11", pagamentos: [{ id: "p1", ciclo: "2026-12-05", mes: "2026-12", dia: "2026-12-17", valorKz: 10000 }] }];
    expect(estadosDespesasFixas(paga, [], "2026-12-17")).toMatchObject([
      { estado: "paga", dataDevida: "2027-01-11", ultimoPagamentoDia: "2026-12-17", ultimoPagamentoMes: null, ultimoPagamentoCiclo: "2026-12-05", ultimoLancamentoId: "fixa-net-2026-12-05" },
    ]);
    // No dia do regresso volta a ficar a pagar, guardando o último pagamento.
    expect(estadosDespesasFixas(paga, [], "2027-01-11")).toMatchObject([
      { estado: "a_pagar", dataDevida: "2027-01-11", ultimoPagamentoDia: "2026-12-17" },
    ]);
    // Lançamento antigo: só o mês se sabe, o dia do pagamento não se inventa.
    const antiga = [l({ id: "fixa-net-2026-12", data: "2026-12-05", valor: 10000 })];
    expect(estadosDespesasFixas([base], antiga, "2026-12-17")).toMatchObject([
      { estado: "paga", dataDevida: "2026-12-30", ultimoPagamentoDia: null, ultimoPagamentoMes: "2026-12", ultimoLancamentoId: "fixa-net-2026-12" },
    ]);
    // Data completa tem de existir no calendário.
    expect(ehDataCompleta("2026-12-31")).toBe(true);
    expect(ehDataCompleta("2026-02-30")).toBe(false);
    expect(ehDataCompleta("31/12/2026")).toBe(false);
    // Filtro de dia do Dashboard: dias de um e de dois dígitos, 1 a 31.
    for (const dia of ["01", "09", "10", "22", "31"]) expect(ehDataCompleta(`2026-12-${dia}`)).toBe(true);
    for (const invalida of ["2026-12-00", "2026-12-32", "2026-12-1", "dezembro", ""]) expect(ehDataCompleta(invalida)).toBe(false);
    // Ainda por começar: fica a pagar na primeira data devida.
    expect(estadosDespesasFixas([{ ...base, desde: "2027-01" }], [], "2026-12-17")).toMatchObject([{ estado: "aguarda", dataDevida: "2027-01-05" }]);
  });

  it("despesa fixa em USD estima-se ao câmbio para reservar", () => {
    const fixas = [{ id: "srv", descricao: "Servidor", categoria: "Outras", valor: 0, dia: 1, desde: "2026-12", moeda: "USD" as const, valorUsdCentimos: 2000 }];
    expect(despesasFixasPendentes(fixas, [], "2026-12-09", 1400)).toMatchObject([{ moeda: "USD", usdCentimos: 2000, valorKzEstimado: 28000 }]);
    expect(despesasFixasPendentes(fixas, [], "2026-12-09", 0)[0].valorKzEstimado).toBe(0);
  });

  it("«Dinheiro livre»: caixa menos reservas, negativo à vista e reservas nunca negativas", () => {
    expect(calcularDinheiroLivre({ saldoCaixa: 100000, devidoEntregadores: 15000, custoProdutosMes: 30000, anunciosPorPagar: 28000, despesasFixasPorPagar: 20000 })).toMatchObject({ valor: 7000 });
    expect(calcularDinheiroLivre({ saldoCaixa: 10000, devidoEntregadores: -500, custoProdutosMes: 30000, anunciosPorPagar: 0, despesasFixasPorPagar: 0 })).toMatchObject({ valor: -20000, entregadores: 0 });
  });
});

describe("traduções das Ligações", () => {
  it("os textos da Meta aparecem em português", async () => {
    const { traducirServidor } = await import("./pt");
    expect(traducirServidor("Crea la app.")).toBe("Cria a app.");
    expect(traducirServidor("Cuenta de WhatsApp de E.I STORE")).toBe("Conta do WhatsApp de E.I STORE");
    expect(traducirServidor("Esa cuenta de WhatsApp no es de tu token. Resposta da Meta (código 100): Invalid parameter")).toBe(
      "Essa conta do WhatsApp não é do teu token. Resposta da Meta (código 100): Invalid parameter",
    );
  });
});

describe("custo real dos anúncios (pagamentos à Meta)", () => {
  const usd = (dia: string, dolares: number) => ({ dia, centimos: Math.round(dolares * 100), moeda: "USD" });
  const pm = (id: string, dia: string, dolares: number, kz: number) => ({ id, dia, usd: Math.round(dolares * 100), kz });

  it("sem pagamentos, como antes: o câmbio da tabela", async () => {
    const { custoDosAnuncios, anunciosNoPeriodo } = await import("./financas");
    const c = custoDosAnuncios([usd("2026-12-01", 10)], { pagamentosMeta: [], cambio: [{ desde: "2026-12-01", kz: 1300 }] }, "2026-12-05");
    expect(anunciosNoPeriodo(c, "2026-12-01", "2026-12-31")).toEqual({ kz: 13000, estimado: 13000 });
    expect(c.porPagar).toBeNull();
    expect(c.saidaCaixa).toBe(13000);
  });

  it("cada dólar vale o câmbio do pagamento que o pagou; o resto fica por pagar", async () => {
    const { custoDosAnuncios, anunciosNoPeriodo } = await import("./financas");
    const gastos = [usd("2026-12-01", 5), usd("2026-12-03", 8), usd("2026-12-06", 10), usd("2026-12-08", 5), usd("2026-12-10", 4)];
    // 13 USD pagos a 1 380 no dia 03 (pagam 01 e 03); 15 USD a 1 400 no dia 08 (pagam 06 e 08); 4 USD do dia 10 por pagar.
    const c = custoDosAnuncios(gastos, { pagamentosMeta: [pm("a", "2026-12-03", 13, 17940), pm("b", "2026-12-08", 15, 21000)], cambio: [] }, "2026-12-10");
    expect(c.porDia.get("2026-12-01")).toEqual({ kz: 6900, estimado: 0 });
    expect(c.porDia.get("2026-12-06")).toEqual({ kz: 14000, estimado: 0 });
    expect(c.porDia.get("2026-12-10")).toEqual({ kz: 5600, estimado: 5600 });
    expect(c.porPagar).toEqual({ usd: 4, kz: 5600 });
    expect(anunciosNoPeriodo(c, "2026-12-01", "2026-12-31")).toEqual({ kz: 17940 + 21000 + 5600, estimado: 5600 });
    // Da caixa só saiu o que foi pago.
    expect(c.saidaCaixa).toBe(17940 + 21000);
    expect(c.cambioAtual).toBe(1400);
  });

  it("gasto antigo sem pagamento registado conta como pago antes, ao câmbio de referência", async () => {
    const { custoDosAnuncios } = await import("./financas");
    const c = custoDosAnuncios([usd("2026-11-20", 10), usd("2026-12-02", 13)], { pagamentosMeta: [pm("a", "2026-12-02", 13, 18200)], cambio: [{ desde: "2026-11-01", kz: 1350 }] }, "2026-12-02");
    expect(c.porDia.get("2026-11-20")).toEqual({ kz: 13500, estimado: 13500 });
    expect(c.porPagar).toEqual({ usd: 0, kz: 0 });
    expect(c.saidaCaixa).toBe(18200 + 13500);
  });
});

describe("pagamento à Meta sem dólares", () => {
  it("paga tudo o que havia até esse dia; sem gasto registado, os Kz contam no dia", async () => {
    const { custoDosAnuncios, anunciosNoPeriodo } = await import("./financas");
    const g = [{ dia: "2026-12-01", centimos: 500, moeda: "USD" }, { dia: "2026-12-05", centimos: 300, moeda: "USD" }, { dia: "2026-12-10", centimos: 200, moeda: "USD" }];
    const c = custoDosAnuncios(g, { pagamentosMeta: [{ id: "a", dia: "2026-12-05", usd: 0, kz: 11200 }], cambio: [] }, "2026-12-10");
    expect(anunciosNoPeriodo(c, "2026-12-01", "2026-12-05")).toEqual({ kz: 11200, estimado: 0 });
    expect(c.porPagar).toEqual({ usd: 2, kz: 2800 });
    const s = custoDosAnuncios([], { pagamentosMeta: [{ id: "b", dia: "2026-12-01", usd: 0, kz: 11070 }, { id: "c", dia: "2026-12-09", usd: 0, kz: 22320 }], cambio: [] }, "2026-12-10");
    expect(anunciosNoPeriodo(s, "2026-12-01", "2026-12-31").kz).toBe(33390);
    expect(s.saidaCaixa).toBe(33390);
  });
});

describe("pagamento com dólares mas sem gasto registado", () => {
  it("os Kz contam na mesma como anúncios", async () => {
    const { custoDosAnuncios, anunciosNoPeriodo } = await import("./financas");
    const c = custoDosAnuncios([], { pagamentosMeta: [{ id: "a", dia: "2026-12-01", usd: 790, kz: 11070 }], cambio: [] }, "2026-12-10");
    expect(anunciosNoPeriodo(c, "2026-12-01", "2026-12-31").kz).toBe(11070);
  });
});

describe("repartição do saldo de caixa", () => {
  // Saldo 100 000: 9 000 com o entregador, 20 000 já entregues ao dono, 6 000 em dinheiro sem
  // entregador, 10 000 já depositados. Em mão comigo: 20 000 + 6 000 − 10 000 = 16 000.
  const base = { saldoCaixa: 100000, comEntregadores: 9000, recebidoDosEntregadores: 20000, dinheiroSemEntregador: 6000, depositos: 10000 };

  it("as três parcelas somam o saldo de caixa", () => {
    const r = repartirSaldo(base);
    expect(r).toEqual({ comEntregadores: 9000, emMaoComigo: 16000, fechoPendente: 0, naConta: 75000 });
    expect(r.comEntregadores + r.emMaoComigo + r.naConta).toBe(base.saldoCaixa);
  });

  it("zerar o entregador move o valor para em mão comigo, sem mudar o total nem a conta", () => {
    const antes = repartirSaldo(base);
    const depois = repartirSaldo({ ...base, comEntregadores: 0, recebidoDosEntregadores: 20000 + 9000 });
    expect(depois.comEntregadores).toBe(0);
    expect(depois.emMaoComigo).toBe(antes.emMaoComigo + 9000);
    expect(depois.naConta).toBe(antes.naConta);
  });

  it("depositar zera em mão e move para a conta, sem mudar o total", () => {
    const antes = repartirSaldo(base);
    const depois = repartirSaldo({ ...base, depositos: base.depositos + antes.emMaoComigo });
    expect(depois.emMaoComigo).toBe(0);
    expect(depois.naConta).toBe(antes.naConta + antes.emMaoComigo);
    expect(depois.comEntregadores + depois.emMaoComigo + depois.naConta).toBe(base.saldoCaixa);
  });

  it("a conta nunca fica negativa: o que falta sai do físico com a empresa", () => {
    // Saldo 35 000, tudo em físico: os entregadores já deram 50 000 e 15 000 saíram em
    // despesas pagas em dinheiro. Na conta fica 0 e com a empresa os 35 000 reais.
    const r = repartirSaldo({ saldoCaixa: 35000, comEntregadores: 0, recebidoDosEntregadores: 50000, dinheiroSemEntregador: 0, depositos: 0 });
    expect(r).toEqual({ comEntregadores: 0, emMaoComigo: 35000, fechoPendente: 0, naConta: 0 });
    expect(r.comEntregadores + r.emMaoComigo + r.naConta).toBe(35000);
  });

  it("com entregadores a trazer dinheiro, a conta fica a zero e o físico ajusta", () => {
    const r = repartirSaldo({ saldoCaixa: 35000, comEntregadores: 10000, recebidoDosEntregadores: 40000, dinheiroSemEntregador: 0, depositos: 0 });
    expect(r).toEqual({ comEntregadores: 10000, emMaoComigo: 25000, fechoPendente: 0, naConta: 0 });
    // «Ele deu-me» os 10 000: passa para com a empresa, a conta continua a zero.
    const depois = repartirSaldo({ saldoCaixa: 35000, comEntregadores: 0, recebidoDosEntregadores: 50000, dinheiroSemEntregador: 0, depositos: 0 });
    expect(depois).toEqual({ comEntregadores: 0, emMaoComigo: 35000, fechoPendente: 0, naConta: 0 });
  });

  it("depositar o físico põe tudo na conta, sem negativos pelo caminho", () => {
    // O «Depositei» regista o em mão bruto (50 000); a repartição mostra o físico real
    // (35 000) antes e os mesmos 35 000 na conta depois.
    const depois = repartirSaldo({ saldoCaixa: 35000, comEntregadores: 0, recebidoDosEntregadores: 50000, dinheiroSemEntregador: 0, depositos: 50000 });
    expect(depois).toEqual({ comEntregadores: 0, emMaoComigo: 0, fechoPendente: 0, naConta: 35000 });
  });

  it("depósito parcial cai na conta mesmo quando as saídas esgotaram o resto bancário", () => {
    // Regressão 2026-12-24: saldo 35 000, físico bruto 50 000 (15 000 já saíram sem origem
    // registada). Depositar 10 000 não mexia em nada no ecrã: «Com a empresa» ficava 35 000
    // e «Na conta bancária» 0, porque o limite da conta nunca negativa escondia o depósito.
    const antes = repartirSaldo({ saldoCaixa: 35000, comEntregadores: 0, recebidoDosEntregadores: 50000, dinheiroSemEntregador: 0, depositos: 0 });
    expect(antes).toEqual({ comEntregadores: 0, emMaoComigo: 35000, fechoPendente: 0, naConta: 0 });
    const parcial = repartirSaldo({ saldoCaixa: 35000, comEntregadores: 0, recebidoDosEntregadores: 50000, dinheiroSemEntregador: 0, depositos: 10000 });
    expect(parcial).toEqual({ comEntregadores: 0, emMaoComigo: 25000, fechoPendente: 0, naConta: 10000 });
    // Depositar todo o físico mostrado (35 000) põe os 35 000 na conta e zera a empresa.
    const tudo = repartirSaldo({ saldoCaixa: 35000, comEntregadores: 0, recebidoDosEntregadores: 50000, dinheiroSemEntregador: 0, depositos: 35000 });
    expect(tudo).toEqual({ comEntregadores: 0, emMaoComigo: 0, fechoPendente: 0, naConta: 35000 });
  });

  it("fecho TPA realizado também cai na conta quando o resto bancário está esgotado", () => {
    const r = repartirSaldo({ saldoCaixa: 20000, comEntregadores: 0, recebidoDosEntregadores: 30000, dinheiroSemEntregador: 0, depositos: 0, fechoPendente: 0, fechosTpa: 7000 });
    expect(r).toEqual({ comEntregadores: 0, emMaoComigo: 13000, fechoPendente: 0, naConta: 7000 });
  });

  it("depósito parcial de 17 622 não arrasta todo o físico: entradas antigas já gastas não reaparecem", () => {
    // Regressão 2026-12-24 (depois do PR #46): depositar 17 622 pôs TODO o «Com a
    // empresa» na conta, porque a repartição somava depósitos e fechos desde sempre
    // (60 000 + 30 000) e tapava o disponível inteiro. Pela ordem dos movimentos:
    // vendas 100 000 em dinheiro + 30 000 TPA, depósito antigo 42 378, despesa de
    // 130 000 que esgota físico e conta, venda nova 50 000 e depósito de 17 622.
    const ts = (dia: string) => Date.parse(`${dia}T12:00:00Z`);
    const conta = contaCronologica({
      entregas: [
        e({ id: "a", dia: "2026-12-01", total: 100000, pagamento: "dinheiro" }),
        e({ id: "b", dia: "2026-12-01", total: 30000, pagamento: "tpa" }),
        e({ id: "c", dia: "2026-12-04", total: 50000, pagamento: "dinheiro" }),
      ],
      lancamentos: [l({ id: "d", tipo: "despesa", valor: 130000, data: "2026-12-03", criadoEm: ts("2026-12-03") })],
      pagamentos: [],
      gastoAnuncios: [],
      config: CONFIG_FINANCAS,
      depositos: [
        { valor: 42378, ts: ts("2026-12-02") },
        { valor: 17622, ts: ts("2026-12-05") },
      ],
    });
    expect(conta).toBe(17622);
    const r = repartirSaldo({
      saldoCaixa: 50000, comEntregadores: 0, recebidoDosEntregadores: 150000, dinheiroSemEntregador: 0,
      depositos: 60000, fechosTpa: 30000, contaCronologica: conta,
    });
    expect(r).toEqual({ comEntregadores: 0, emMaoComigo: 32378, fechoPendente: 0, naConta: 17622 });
  });

  it("pela ordem dos movimentos, o depósito do PR #46 continua a cair na conta", () => {
    const ts = (dia: string) => Date.parse(`${dia}T12:00:00Z`);
    const conta = contaCronologica({
      entregas: [e({ id: "a", dia: "2026-12-01", total: 50000, pagamento: "dinheiro" })],
      lancamentos: [l({ id: "d", tipo: "despesa", valor: 15000, data: "2026-12-02", criadoEm: ts("2026-12-02") })],
      pagamentos: [],
      gastoAnuncios: [],
      config: CONFIG_FINANCAS,
      depositos: [{ valor: 10000, ts: ts("2026-12-03") }],
    });
    expect(conta).toBe(10000);
    const r = repartirSaldo({
      saldoCaixa: 35000, comEntregadores: 0, recebidoDosEntregadores: 50000, dinheiroSemEntregador: 0,
      depositos: 10000, contaCronologica: conta,
    });
    expect(r).toEqual({ comEntregadores: 0, emMaoComigo: 25000, fechoPendente: 0, naConta: 10000 });
  });

  it("TPA pendente sai da conta; o fecho move-o para a conta sem mudar o total", () => {
    // Saldo 50 000: 7 000 de TPA ainda por fechar não estão na conta.
    const antes = repartirSaldo({ saldoCaixa: 50000, comEntregadores: 0, recebidoDosEntregadores: 0, dinheiroSemEntregador: 0, depositos: 0, fechoPendente: 7000 });
    expect(antes).toEqual({ comEntregadores: 0, emMaoComigo: 0, fechoPendente: 7000, naConta: 43000 });
    const depois = repartirSaldo({ saldoCaixa: 50000, comEntregadores: 0, recebidoDosEntregadores: 0, dinheiroSemEntregador: 0, depositos: 0, fechoPendente: 0 });
    expect(depois.naConta).toBe(50000);
    expect(depois.comEntregadores + depois.emMaoComigo + depois.fechoPendente + depois.naConta).toBe(50000);
  });

  it("com saídas a esgotar a conta, o pendente fica e o físico absorve; conta nunca negativa", () => {
    const r = repartirSaldo({ saldoCaixa: 20000, comEntregadores: 0, recebidoDosEntregadores: 30000, dinheiroSemEntregador: 0, depositos: 0, fechoPendente: 7000 });
    expect(r).toEqual({ comEntregadores: 0, emMaoComigo: 13000, fechoPendente: 7000, naConta: 0 });
  });

  it("pendente negativo (correção depois do fecho) mostra-se, não se esconde", () => {
    const r = repartirSaldo({ saldoCaixa: 43000, comEntregadores: 0, recebidoDosEntregadores: 0, dinheiroSemEntregador: 0, depositos: 0, fechoPendente: -7000 });
    expect(r.fechoPendente).toBe(-7000);
    expect(r.comEntregadores + r.emMaoComigo + r.fechoPendente + r.naConta).toBe(43000);
  });
});

describe("pagamento dividido na repartição do saldo", () => {
  const base: Omit<Parameters<typeof contaCronologica>[0], "entregas"> = {
    lancamentos: [],
    pagamentos: [],
    gastoAnuncios: [],
    config: CONFIG_FINANCAS,
    depositos: [],
  };

  it("3 000 físico + 3 000 transferência: só a transferência entra na conta", () => {
    const conta = contaCronologica({ ...base, entregas: [e({ total: 6000, pagamento: "dinheiro", pagamentos: { dinheiro: 3000, transferencia: 3000 } })] });
    expect(conta).toBe(3000);
  });

  it("5 000 transferência + 1 000 físico, e parte TPA também conta para a conta", () => {
    const conta = contaCronologica({
      ...base,
      entregas: [
        e({ id: "a", total: 6000, pagamento: "transferencia", pagamentos: { transferencia: 5000, dinheiro: 1000 } }),
        e({ id: "b", total: 6000, pagamento: "tpa", pagamentos: { tpa: 4000, dinheiro: 2000 } }),
      ],
    });
    expect(conta).toBe(9000);
  });

  it("parcelas somam o saldo: dividido reparte entre entregador, empresa, pendente e conta", () => {
    // Entrega de 6 000 dividida 3 000 físico (com o entregador) + 3 000 transferência.
    const r = repartirSaldo({
      saldoCaixa: 6000,
      comEntregadores: 3000,
      recebidoDosEntregadores: 0,
      dinheiroSemEntregador: 0,
      depositos: 0,
      fechoPendente: 0,
      contaCronologica: 3000,
    });
    expect(r).toEqual({ comEntregadores: 3000, emMaoComigo: 0, fechoPendente: 0, naConta: 3000 });
    expect(r.comEntregadores + r.emMaoComigo + r.fechoPendente + r.naConta).toBe(6000);
  });
});
