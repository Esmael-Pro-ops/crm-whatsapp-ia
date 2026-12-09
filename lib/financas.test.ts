import { describe, expect, it } from "vitest";
import type { Entrega } from "./entregas";
import { calcularStock, type Lancamento, lancamentoDeCorpo, resumirFinancas, saldoDeCaixa } from "./financas";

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
