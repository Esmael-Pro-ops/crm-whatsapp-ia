import { describe, expect, it } from "vitest";
import { revisarCatalogo, CATALOGO_POR_DEFECTO } from "./entregas";
import { chaveProduto, legendaProduto } from "./fotos-produtos";

describe("catálogo com fotos", () => {
  it("a legenda leva o nome, a descrição e o preço", () => {
    expect(legendaProduto({ nombre: "Sabão Preto", alias: [], precio: 6000, descricao: "Uniformiza o tom da pele." }, (n) => `${n} Kz`)).toBe("*Sabão Preto*\nUniformiza o tom da pele.\nPreço: 6000 Kz");
    expect(legendaProduto({ nombre: "Sabão", alias: [], precio: 10 }, (n) => `${n}`)).toBe("*Sabão*\nPreço: 10");
    expect(chaveProduto("Sabão Preto")).toBe(chaveProduto("sabao preto"));
  });

  it("aceita a descrição e recusa uma longa demais", () => {
    const p = { ...CATALOGO_POR_DEFECTO.productos[0], descricao: "Bom" };
    expect(revisarCatalogo({ ...CATALOGO_POR_DEFECTO, productos: [p] })).toBeNull();
    expect(revisarCatalogo({ ...CATALOGO_POR_DEFECTO, productos: [{ ...p, descricao: "x".repeat(601) }] })).toBeTypeOf("string");
  });
});
