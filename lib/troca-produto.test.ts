import { describe, expect, it } from "vitest";
import { CATALOGO_POR_DEFECTO } from "./entregas";
import { trocaDeCorpo } from "./entregador-servidor";

describe("troca de produto", () => {
  it("o entregador usa o preço do catálogo; a loja pode pôr outro", () => {
    expect(trocaDeCorpo({ produto: "Sabão preto", quantidade: 2, preco: 100 }, CATALOGO_POR_DEFECTO)).toEqual({ producto: "Sabão preto", cantidad: 2, precio: 6000 });
    expect(trocaDeCorpo({ produto: "Sabão preto", quantidade: 1, preco: 5000 }, CATALOGO_POR_DEFECTO, true)).toEqual({ producto: "Sabão preto", cantidad: 1, precio: 5000 });
    expect(trocaDeCorpo({ produto: "Sabão preto", preco: -1 }, CATALOGO_POR_DEFECTO, true)).toBeTypeOf("string");
    expect(trocaDeCorpo({ produto: "Sabão preto", preco: 1.5 }, CATALOGO_POR_DEFECTO, true)).toBeTypeOf("string");
    expect(trocaDeCorpo({ produto: "Nada" }, CATALOGO_POR_DEFECTO, true)).toBeTypeOf("string");
  });
});
