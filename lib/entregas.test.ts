import { describe, expect, it } from "vitest";
import { buscarZona, calcularEntrega, diaFechado, erroRemarcar, CATALOGO_POR_DEFECTO, proximaHoraValida, fundirCatalogo, horaValida, importesDeCalculo, revisarCatalogo, revisarDia, revisarHorario, trocaLocalEntrega, type CatalogoEntregas } from "./entregas";
import { importesCitados } from "./guion";

describe("zonas", () => {
  it("reconoce las zonas con o sin acentos y dentro de una frase", () => {
    expect(buscarZona("No bairro da Graça, perto do mercado")?.nombre).toBe("Graça");
    expect(buscarZona("moro no lubito")?.nombre).toBe("Lobito");
    expect(buscarZona("Bela Vista")?.taxa).toBe(700);
    expect(buscarZona("Baía Farta")?.taxa).toBeNull();
    expect(buscarZona("na cidade de Benguela")?.taxa).toBe(0);
    expect(buscarZona("Huambo")).toBeNull();
  });
});

describe("calcularEntrega", () => {
  it("Benguela es gratis", () => {
    const r = calcularEntrega({ producto: "sabão preto", cantidad: 2, local: "Benguela, perto da escola" });
    expect(r).toMatchObject({ ok: true, subtotal: 12000, taxa: 0, total: 12000, zona: "Benguela (cidade)" });
  });

  it("suma la tasa de la zona", () => {
    expect(calcularEntrega({ producto: "sabao", cantidad: 1, local: "Lobito" })).toMatchObject({ ok: true, taxa: 3000, total: 9000 });
    expect(calcularEntrega({ producto: "sabao", cantidad: 1, local: "Catumbela" })).toMatchObject({ ok: true, taxa: 1000, total: 7000 });
    expect(calcularEntrega({ producto: "sabao", cantidad: 3, local: "Miramar" })).toMatchObject({ ok: true, taxa: 700, total: 18700 });
  });

  it("sin local, sin tasa y por confirmar", () => {
    expect(calcularEntrega({ producto: "sabão preto", cantidad: 1 })).toMatchObject({ ok: true, total: 6000, localPorConfirmar: true, zona: null });
  });

  it("no entrega en Baía Farta y propone zonas gratis", () => {
    const r = calcularEntrega({ producto: "sabão preto", cantidad: 1, local: "Baía Farta" });
    expect(r).toMatchObject({ ok: false, motivo: "sin_entrega", zona: "Baía Farta" });
    if (!r.ok && r.motivo === "sin_entrega") expect(r.zonasGratis).toContain("Benguela (cidade)");
  });

  it("no inventa la tasa de una zona que no está en la tabla", () => {
    expect(calcularEntrega({ producto: "sabão preto", cantidad: 1, local: "Huambo" })).toMatchObject({ ok: false, motivo: "zona_desconocida" });
  });

  it("con un solo producto, lo entiende aunque lo llamen de otra forma", () => {
    expect(calcularEntrega({ producto: "o produto", cantidad: 1, local: "Benguela" })).toMatchObject({ ok: true, producto: "Sabão preto" });
  });

  it("cantidad no válida", () => {
    expect(calcularEntrega({ producto: "sabão", cantidad: 0, local: "Benguela" })).toMatchObject({ ok: false, motivo: "cantidad_invalida" });
  });

  it("los importes del cálculo, para el validador", () => {
    expect(importesDeCalculo(calcularEntrega({ producto: "sabão", cantidad: 1, local: "Lobito" }))).toEqual([6000, 6000, 3000, 9000]);
  });
});

describe("días, horas y catálogo", () => {
  it("revisa el día", () => {
    expect(revisarDia("2026-12-07", "2026-12-05")).toBe("");
    expect(revisarDia("2026-12-04", "2026-12-05")).not.toBe("");
    expect(revisarDia("segunda", "2026-12-05")).not.toBe("");
  });

  it("revisa la hora", () => {
    expect(horaValida("15:00")).toBe(true);
    expect(horaValida("")).toBe(true);
    expect(horaValida("25:00")).toBe(false);
  });

  it("hoje numa hora já passada recusa (via da IA); sem «agora» não mexe", () => {
    const agora = { fecha: "2026-12-05", hora: "11:00" }; // sábado
    expect(revisarHorario("2026-12-05", "10:00", agora)).toContain("já passou");
    expect(revisarHorario("2026-12-05", "11:00", agora)).toContain("já passou");
    expect(revisarHorario("2026-12-05", "12:00", agora)).toBe("");
    expect(revisarHorario("2026-12-07", "09:00", agora)).toBe("");
    expect(revisarHorario("2026-12-05", "", agora)).toBe("");
    // Sem o agora (outras vias), a hora de hoje continua a valer pelo horário.
    expect(revisarHorario("2026-12-05", "10:00")).toBe("");
  });

  it("remarcar dia+hora: mesmo dia só hora diferente e futura; passado recusa", () => {
    const actual = { dia: "2026-12-07", hora: "10:00" };
    const agora = { fecha: "2026-12-07", hora: "09:00" };
    expect(erroRemarcar(actual, "2026-12-08", "16:00", agora)).toBe("");
    expect(erroRemarcar(actual, "2026-12-08", null, agora)).toBe(""); // sem hora nova mantém 10:00
    expect(erroRemarcar(actual, "2026-12-07", "16:00", agora)).toBe(""); // mesmo dia, hora futura diferente
    expect(erroRemarcar(actual, "2026-12-07", "10:00", agora)).toContain("diferente");
    expect(erroRemarcar(actual, "2026-12-07", null, agora)).toContain("diferente");
    expect(erroRemarcar(actual, "2026-12-07", "08:30", agora)).toContain("já passou");
    expect(erroRemarcar(actual, "2026-12-06", "16:00", agora)).toContain("já passou");
  });

  it("Natal só dia 25 fechado: IA recusa e propõe sábado 26; 24, 26 e 28 normais", () => {
    expect(diaFechado("2026-12-25")).toBe(true);
    expect(diaFechado("2026-12-26")).toBe(false);
    expect(diaFechado("2026-12-24")).toBe(false);
    expect(diaFechado("2026-12-28")).toBe(false);
    expect(revisarHorario("2026-12-25", "10:00")).toContain("Fechamos dia 25 pelo Natal");
    expect(revisarHorario("2026-12-25", "")).toContain("sábado, dia 26");
    expect(revisarHorario("2026-12-24", "10:00")).toBe("");
    expect(revisarHorario("2026-12-26", "10:00")).toBe("");
    expect(revisarHorario("2026-12-28", "10:00")).toBe("");
    expect(proximaHoraValida({ fecha: "2026-12-25", hora: "10:00" })).toBeNull();
    expect(proximaHoraValida({ fecha: "2026-12-26", hora: "10:00" })).toBe("11:00");
    expect(proximaHoraValida({ fecha: "2026-12-24", hora: "10:00" })).toBe("11:00");
  });

  it("remarcar para 25 recusa com mensagem clara; para 26 e 28 vale", () => {
    const actual = { dia: "2026-12-24", hora: "10:00" };
    const agora = { fecha: "2026-12-23", hora: "09:00" };
    expect(erroRemarcar(actual, "2026-12-25", "10:00", agora)).toContain("fecha dia 25 pelo Natal");
    expect(erroRemarcar(actual, "2026-12-25", "10:00", agora)).toContain("sábado, dia 26");
    expect(erroRemarcar(actual, "2026-12-26", null, agora)).toBe("");
    expect(erroRemarcar(actual, "2026-12-28", "10:00", agora)).toBe("");
  });

  it("el catálogo por defecto es válido y uno roto no", () => {
    expect(revisarCatalogo(CATALOGO_POR_DEFECTO)).toBeNull();
    expect(revisarCatalogo({ productos: [{ nombre: "", alias: [], precio: 1 }], zonas: [] })).not.toBeNull();
  });

  it("guardar produtos não apaga as zonas, e guardar zonas não apaga os produtos", () => {
    const actual: CatalogoEntregas = {
      productos: [{ nombre: "Sabão preto", alias: [], precio: 6000, descricao: "O de sempre" }],
      zonas: [{ nombre: "Lobito", alias: ["lobito"], taxa: 3000 }],
      zonaGratisPorDefecto: "Lobito",
    };
    const soProdutos = fundirCatalogo(actual, { productos: [{ nombre: "Sabão branco", alias: [], precio: 7000 }] });
    expect(soProdutos.productos).toEqual([{ nombre: "Sabão branco", alias: [], precio: 7000 }]);
    expect(soProdutos.zonas).toEqual(actual.zonas);
    expect(soProdutos.zonaGratisPorDefecto).toBe("Lobito");
    expect(revisarCatalogo(soProdutos)).toBeNull();

    const soZonas = fundirCatalogo(actual, { zonas: [{ nombre: "Catumbela", alias: [], taxa: 1000 }] });
    expect(soZonas.zonas).toEqual([{ nombre: "Catumbela", alias: [], taxa: 1000 }]);
    expect(soZonas.productos).toEqual(actual.productos);
    expect(soZonas.zonaGratisPorDefecto).toBe("Lobito");
    expect(revisarCatalogo(soZonas)).toBeNull();
  });
});

describe("importes en kwanzas", () => {
  it("el validador lee los importes en Kz", () => {
    expect(importesCitados("O total fica 9.000 Kz", "AOA")).toEqual([9000]);
    expect(importesCitados("custa 6 000 Kz", "AOA")).toEqual([6000]);
    expect(importesCitados("são 6000 kwanzas", "AOA")).toEqual([6000]);
  });
});

describe("trocaLocalEntrega", () => {
  const aberta = { estado: "agendada" as const, subtotal: 6000, taxaExtra: 500 };
  it("zona escolhida manda na taxa e o total acompanha, sem mexer no preço combinado", () => {
    // A taxa adicional (500) era do local anterior: sai do total e do resumo do entregador.
    expect(trocaLocalEntrega(aberta, "Perto do mercado", "Lobito")).toEqual({
      ok: true, local: "Perto do mercado", zona: "Lobito", taxa: 3000, taxaExtra: 0, total: 9000,
    });
  });
  it("sem zona escolhida, deteta pelo texto do local", () => {
    expect(trocaLocalEntrega(aberta, "Catumbela, junto à ponte", null)).toMatchObject({ ok: true, zona: "Catumbela", taxa: 1000, taxaExtra: 0, total: 7000 });
  });
  it("local vazio, zona desconhecida e zona sem entrega recusam", () => {
    expect(trocaLocalEntrega(aberta, "  ", null).ok).toBe(false);
    expect(trocaLocalEntrega(aberta, "Huambo", null).ok).toBe(false);
    expect(trocaLocalEntrega(aberta, "Baía Farta", null).ok).toBe(false);
    expect(trocaLocalEntrega(aberta, "Perto do mercado", "Zona Inventada").ok).toBe(false);
  });
  it("entregue ou cancelada não troca o local", () => {
    expect(trocaLocalEntrega({ ...aberta, estado: "entregue" }, "Lobito", null).ok).toBe(false);
    expect(trocaLocalEntrega({ ...aberta, estado: "cancelada" }, "Lobito", null).ok).toBe(false);
    expect(trocaLocalEntrega({ ...aberta, estado: "em_rota" }, "Lobito", null).ok).toBe(true);
  });
});
