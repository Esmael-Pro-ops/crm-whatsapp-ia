import { describe, expect, it } from "vitest";
import { cabecerasMidia, emojiValido, tipoDeMidia } from "./midias";
import { idiomaDoPais } from "./transcripcion";

describe("midias", () => {
  it("só mostra no painel fotos, áudios e vídeos; o resto descarrega-se", () => {
    expect(cabecerasMidia("image/jpeg", null)["Content-Type"]).toBe("image/jpeg");
    expect(cabecerasMidia("audio/ogg; codecs=opus", null)["Content-Disposition"]).toMatch(/^inline/);
    const svg = cabecerasMidia("image/svg+xml", "x.svg");
    expect(svg["Content-Type"]).toBe("application/octet-stream");
    expect(svg["Content-Disposition"]).toMatch(/^attachment/);
    expect(cabecerasMidia("text/html", 'a"b.html')["Content-Disposition"]).toBe('attachment; filename="a_b.html"');
    expect(cabecerasMidia("image/png", null)["Content-Security-Policy"]).toContain("sandbox");
  });

  it("tipos de Meta", () => {
    expect(tipoDeMidia("image")).toBe("imagem");
    expect(tipoDeMidia("document")).toBe("documento");
    expect(tipoDeMidia("text")).toBeNull();
  });

  it("só aceita emojis nas reações", () => {
    for (const e of ["👍", "❤️", "🙏🏾", "👨‍👩‍👧"]) expect(emojiValido(e)).toBe(true);
    for (const e of ["", "ok", "👍 ok", "1", "<b>"]) expect(emojiValido(e)).toBe(false);
  });

  it("as notas de voz em Angola transcrevem-se em português", () => {
    expect(idiomaDoPais("AO")).toBe("pt-PT");
    expect(idiomaDoPais("ES")).toBe("es-ES");
    expect(idiomaDoPais(undefined)).toBe("es-ES");
  });
});
