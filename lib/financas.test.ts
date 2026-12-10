import { describe, expect, it } from "vitest";
import type { Entrega } from "./entregas";
import {
  CATEGORIA_PESSOAL,
  CONFIG_FINANCAS,
  caixa,
  calcularDashboard,
  calcularStock,
  despesasFixasEmFalta,
  ganhosDosEntregadores,
  gastoEmKz,
  type Lancamento,
  lancamentoDeCorpo,
  resumirFinancas,
  saldoDeCaixa,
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
      { produto: "Sabão preto", comprado: 10, vendido: 3, stock: 7, custoMedio: 3000 },
      { produto: "Clareador labial", comprado: 0, vendido: 0, stock: 0, custoMedio: 0 },
    ]);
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
      faturamento: 15000,
      custoProdutos: 6000,
      entregadores: 1000 + 3000 + 200,
      anuncios: 10000 + 11000,
      despesas: 5000,
      retiradas: 2000,
      lucro: 15000 - 6000 - 4200 - 21000 - 5000,
    });
  });

  it("a caixa desconta as compras, os pagamentos e o pessoal", () => {
    expect(caixa({ lancamentos: lanc, entregas: ents, gastoAnuncios: gasto, config, pagamentos: [{ valor: 4200 }] })).toBe(15000 - 30000 - 7000 - 4200 - 21000);
  });

  it("os ganhos do entregador: fixo + taxa da zona + adicional; falhadas não contam", () => {
    const g = ganhosDosEntregadores(ents, [], ["João"], 1000, ["2026-12-01", "2026-12-07"]);
    expect(g).toEqual([{ entregador: "João", semana: 4200, entregasSemana: 1, aReceber: 4200, ultimoPagamento: null }]);
    expect(ganhosDosEntregadores(ents, [{ entregador: "João", valor: 4200, ts: 5 }], ["João"], 1000, ["2026-12-01", "2026-12-07"])[0].aReceber).toBe(0);
  });

  it("o câmbio de cada dia e as despesas fixas", () => {
    expect(gastoEmKz({ dia: "2026-12-11", centimos: 250, moeda: "USD" }, config.cambio)).toBe(2750);
    const fixas = [{ id: "net", descricao: "Internet", categoria: "Internet e telefone", valor: 10000, dia: 5, desde: "2026-11" }];
    expect(despesasFixasEmFalta(fixas, new Set(["fixa-net-2026-11"]), "2026-12-09", 1).map((x) => x.id)).toEqual(["fixa-net-2026-12"]);
    expect(despesasFixasEmFalta(fixas, new Set(), "2026-12-03", 1).map((x) => x.id)).toEqual(["fixa-net-2026-11"]);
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
