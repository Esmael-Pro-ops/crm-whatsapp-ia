import { describe, expect, it } from "vitest";
import { periodoAnuncios } from "./periodo-anuncios";

const HOY = "2026-12-12";

describe("periodoAnuncios", () => {
  it("hoje, ontem, 7 dias, 30 dias e este mês", () => {
    expect(periodoAnuncios({ periodo: "hoje" }, HOY)).toEqual({ ok: true, periodo: "hoje", desde: HOY, ate: HOY });
    expect(periodoAnuncios({ periodo: "ontem" }, HOY)).toEqual({ ok: true, periodo: "ontem", desde: "2026-12-11", ate: "2026-12-11" });
    expect(periodoAnuncios({ periodo: "7d" }, HOY)).toMatchObject({ desde: "2026-12-06", ate: HOY });
    expect(periodoAnuncios({ periodo: "30d" }, HOY)).toMatchObject({ desde: "2026-11-13", ate: HOY });
    expect(periodoAnuncios({ periodo: "mes" }, HOY)).toMatchObject({ desde: "2026-12-01", ate: HOY });
    expect(periodoAnuncios({ periodo: "outra-coisa" }, HOY)).toMatchObject({ periodo: "mes", desde: "2026-12-01" });
    expect(periodoAnuncios({}, HOY)).toMatchObject({ periodo: "mes" });
  });

  it("ontem atravessa o mês e o ano", () => {
    expect(periodoAnuncios({ periodo: "ontem" }, "2026-01-01")).toMatchObject({ desde: "2025-12-31", ate: "2025-12-31" });
  });

  it("data: período escolhido, mesmo dia nos dois é só esse dia", () => {
    expect(periodoAnuncios({ periodo: "data", desde: "2026-12-01", ate: "2026-12-05" }, HOY)).toEqual({
      ok: true, periodo: "data", desde: "2026-12-01", ate: "2026-12-05",
    });
    expect(periodoAnuncios({ periodo: "data", desde: "2026-12-03", ate: "2026-12-03" }, HOY)).toMatchObject({ desde: "2026-12-03", ate: "2026-12-03" });
  });

  it("data inválida dá erro claro, sem período", () => {
    for (const pedido of [
      { periodo: "data" },
      { periodo: "data", desde: "2026-12-05", ate: "2026-12-01" },
      { periodo: "data", desde: "2026-02-30", ate: "2026-03-01" },
      { periodo: "data", desde: "ontem", ate: HOY },
      { periodo: "data", desde: "2026-12-01", ate: "2026-12-20" },
      { periodo: "data", desde: "2024-01-01", ate: "2025-12-31" },
    ]) {
      const r = periodoAnuncios(pedido, HOY);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.erro.length).toBeGreaterThan(0);
    }
  });
});
