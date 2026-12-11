import { describe, expect, it } from "vitest";
import { CONFIG_FINANCAS, faturamentoPorProduto, metaDoDia, stockComEntregador } from "./financas";
import type { Entrega } from "./entregas";
import { lerDados, previsualizar } from "./importar-planilha";

const ent = (p: Partial<Entrega>): Entrega =>
  ({ id: "e", leadId: "l", nombre: "A", telefono: "244923000001", producto: "Sabão Preto", cantidad: 1, precio: 6000, subtotal: 6000, zona: null, taxa: 0, total: 6000, dia: "2026-12-05", hora: "", local: "", localPorConfirmar: false, estado: "entregue", motivo: null, pagamento: null, audio: null, creadoEn: 1, actualizadoEn: 1, ...p }) as Entrega;

describe("gráficos do dashboard", () => {
  it("meta do dia, com o entregador e faturamento por produto", () => {
    const es = [ent({}), ent({ id: "2", cantidad: 2, total: 12000 }), ent({ id: "3", producto: "Sabão Mulato", total: 7000, dia: "2026-12-06" }), ent({ id: "4", estado: "cancelada" })];
    expect(metaDoDia(es, [{ produto: "sabão preto", meta: 5 }], "2026-12-05")).toEqual([{ produto: "sabão preto", meta: 5, vendidas: 3, pct: 0.6, faltam: 2 }]);
    const ce = stockComEntregador(es, [{ id: "a", dia: "2026-11-30", produto: "Sabão Preto", quantidade: 19 }, { id: "b", dia: "2026-12-06", produto: "Sabão Preto", quantidade: -1 }], 3);
    expect(ce[0]).toMatchObject({ carregado: 18, vendidas: 3, comEle: 15, repor: false });
    expect(faturamentoPorProduto(es, "2026-12-01", "2026-12-31")).toEqual([
      { produto: "Sabão Preto", valor: 18000, unidades: 3 },
      { produto: "Sabão Mulato", valor: 7000, unidades: 1 },
    ]);
  });
});

describe("importar planilha", () => {
  it("lê o ficheiro e marca como já existente o que está no CRM", () => {
    const d = lerDados({
      vendas: [
        { n: 330, dia: "2026-12-10", produto: "Sabão Mulato", quantidade: 1, precoUnit: 7000, total: 7000, telefone: "244955239835", cliente: "Cliente" },
        { n: 329, dia: "2026-12-09", produto: "Sabão Preto", quantidade: 1, precoUnit: 6000, total: 6000, telefone: "924364998" },
      ],
      despesas: [{ n: 190, dia: "2026-12-07", descricao: "Salário Piloto Júnior", valor: 19000, categoria: "Transporte e entregas" }],
      pagamentosMeta: [{ n: 194, dia: "2026-12-09", kz: 22320 }],
      metasDiarias: [{ produto: "Sabão Preto", meta: 5 }],
      lixo: 1,
    });
    if (typeof d === "string") throw new Error(d);
    const itens = previsualizar(d, {
      entregas: [ent({ telefono: "244955239835", producto: "Sabão mulato", dia: "2026-12-10", estado: "agendada" })],
      lancamentos: [],
      config: CONFIG_FINANCAS,
    });
    expect(itens.find((i) => i.chave === "venda:330")).toMatchObject({ jaExiste: true, marcado: false });
    expect(itens.find((i) => i.chave === "venda:329")).toMatchObject({ jaExiste: false, marcado: true });
    // O salário do entregador vem desmarcado: o CRM já o conta por entrega.
    expect(itens.find((i) => i.chave === "despesa:190")?.marcado).toBe(false);
    expect(itens.find((i) => i.chave === "meta:194")).toMatchObject({ precisaUsd: true, marcado: true });
    expect(itens.find((i) => i.chave === "metas")?.marcado).toBe(true);
    expect(lerDados({})).toBeTypeOf("string");
  });
});

describe("acerto da caixa", () => {
  it("soma o ajuste ao calculado", async () => {
    const { caixa } = await import("./financas");
    const base = { lancamentos: [], entregas: [ent({})], gastoAnuncios: [], pagamentos: [] };
    expect(caixa({ ...base, config: CONFIG_FINANCAS })).toBe(6000);
    expect(caixa({ ...base, config: { ...CONFIG_FINANCAS, acertoCaixa: { valor: 39720.08, ajuste: 33720.08, em: 1 } } })).toBe(39720.08);
  });
});
