import { describe, expect, it, vi } from "vitest";

const guardadas: string[] = [];
vi.mock("./whatsapp", () => ({
  descargarMedia: async (id: string) => ({ datos: new Uint8Array([1, 2, 3]).buffer, mime: id === "pdf" ? "application/pdf" : "image/jpeg" }),
}));
vi.mock("./midias", () => ({ guardarMidiaDescarregada: async (id: string) => void guardadas.push(id) }));

const { descreverImagem } = await import("./visao");
const { normalizarHistorial } = await import("./negocio");

describe("fotos do cliente", () => {
  it("guarda a foto e devolve o que a IA viu, com a legenda", async () => {
    const descrever = vi.fn(async (_i: Uint8Array, _m: string, legenda: string) => `Comprovativo de 7 000 Kz.  ${legenda}`);
    expect(await descreverImagem("wamid.1", { tipo: "imagem", id: "x" }, "paguei", { descrever })).toBe("Comprovativo de 7 000 Kz. paguei");
    expect(guardadas).toContain("wamid.1");
    // A mesma foto não se paga duas vezes.
    expect(await descreverImagem("wamid.1", { tipo: "imagem", id: "x" }, "paguei", { descrever })).toBe("Comprovativo de 7 000 Kz. paguei");
    expect(descrever).toHaveBeenCalledTimes(1);
  });

  it("um ficheiro que não é imagem não vai à IA; um erro devolve vazio", async () => {
    const descrever = vi.fn(async () => "x");
    expect(await descreverImagem("wamid.2", { tipo: "imagem", id: "pdf" }, "", { descrever })).toBe("");
    expect(descrever).not.toHaveBeenCalled();
    expect(await descreverImagem("wamid.3", { tipo: "imagem", id: "x" }, "", { descrever: async () => Promise.reject(new Error("falhou")) })).toBe("");
  });

  it("o assistente recebe a descrição da foto", () => {
    const h = normalizarHistorial([{ id: "a", de: "cliente", texto: "(foto)", ts: 1, midia: "imagem", descricao: "Sabão preto em caixa" }]);
    expect(h[0].content).toContain("Sabão preto em caixa");
  });
});
