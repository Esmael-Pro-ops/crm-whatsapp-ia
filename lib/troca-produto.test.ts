import { describe, expect, it } from "vitest";
import { type Entrega } from "./entregas";
import { itensDeCorpo } from "./entregador-servidor";

const CAT = {
  zonas: [], zonaGratisPorDefecto: null,
  productos: [
    { nombre: "Sabão preto", alias: [], precio: 6000 },
    { nombre: "Sabão mulato", alias: [], precio: 7000 },
  ],
};
const actual = {
  id: "e1", leadId: "l", nombre: "Ana", telefono: "1", producto: "Sabão preto", cantidad: 1, precio: 5500,
  itens: [{ producto: "Sabão preto", cantidad: 1, precio: 5500 }],
  subtotal: 5500, zona: null, taxa: 0, total: 5500, dia: "2026-12-07", hora: "", local: "", localPorConfirmar: true,
  estado: "agendada", motivo: null, pagamento: null, audio: null, creadoEn: 1, actualizadoEn: 1,
} as Entrega;

describe("editar produtos (itens do corpo)", () => {
  it("adicional novo ao preço do catálogo; o já combinado mantém o desconto", () => {
    expect(itensDeCorpo({ itens: [{ produto: "Sabão preto", quantidade: 2 }, { produto: "Sabão mulato", quantidade: 1, preco: 100 }] }, CAT, actual)).toEqual([
      { producto: "Sabão preto", cantidad: 2, precio: 5500 },
      { producto: "Sabão mulato", cantidad: 1, precio: 7000 },
    ]);
    // Painel pode escrever outro preço.
    expect(itensDeCorpo({ itens: [{ produto: "Sabão preto", quantidade: 1, preco: 5000 }] }, CAT, actual, true)).toEqual([
      { producto: "Sabão preto", cantidad: 1, precio: 5000 },
    ]);
  });

  it("mínimo 1 produto, quantidades válidas e linhas repetidas juntam-se", () => {
    expect(itensDeCorpo({ itens: [] }, CAT, actual)).toBeTypeOf("string");
    expect(itensDeCorpo({}, CAT, actual)).toBeTypeOf("string");
    expect(itensDeCorpo({ itens: [{ produto: "Sabão preto", quantidade: 0 }] }, CAT, actual)).toBeTypeOf("string");
    expect(itensDeCorpo({ itens: [{ produto: "Nada", quantidade: 1 }] }, CAT, actual)).toBeTypeOf("string");
    expect(itensDeCorpo({ itens: [{ produto: "Sabão mulato", quantidade: 1 }, { produto: "Sabão mulato", quantidade: 2 }] }, CAT, actual)).toEqual([
      { producto: "Sabão mulato", cantidad: 3, precio: 7000 },
    ]);
  });
});
