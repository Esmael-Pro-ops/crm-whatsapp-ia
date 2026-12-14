import { beforeEach, describe, expect, it, vi } from "vitest";
import { guardarAjustes, guardarCatalogoEntregas, leerEntregasDomicilio, leerLead, reiniciarBd } from "./bd";
import { CATALOGO_POR_DEFECTO } from "./entregas";
import { crearEntregaManual } from "./entregas-manual";
import { idDeLead } from "./negocio";

vi.mock("./configuracion-servidor", () => ({
  configuracionActiva: async () => ({
    perfil: { id: "eistore", nombre: "E.I Store" },
    config: { regional: { prefijo: "244" }, calendario: { zona: "Africa/Luanda" }, negocio: { nombre: "E.I Store" } },
  }),
}));

// Sábado 5 dic 2026, 11:00 en Luanda.
const AHORA = new Date("2026-12-05T10:00:00Z");

beforeEach(async () => {
  await guardarAjustes({ leadsPrueba: false });
  await reiniciarBd(undefined, { ejemplos: false });
  await guardarCatalogoEntregas(CATALOGO_POR_DEFECTO);
});

describe("+ Nova entrega", () => {
  it("crea el cliente y la entrega con la tasa calculada", async () => {
    const r = await crearEntregaManual({ nombre: "Maria", telefono: "923 000 000", producto: "Sabão preto", cantidad: 2, dia: "2026-12-07", hora: "15:00", local: "Lobito, perto do mercado" }, AHORA);
    expect(r).toMatchObject({ ok: true, entrega: { telefono: "244923000000", subtotal: 12000, taxa: 3000, total: 15000, zona: "Lobito" } });
    const lead = await leerLead(idDeLead("244923000000", "eistore"));
    expect(lead).toMatchObject({ nombre: "Maria", estado: "visita", origen: "manual" });
    expect(await leerEntregasDomicilio({ dia: "2026-12-07" })).toHaveLength(1);
  });

  it("sin local queda por confirmar", async () => {
    const r = await crearEntregaManual({ nombre: "João", telefono: "+244 912 345 678", producto: "Sabão preto", cantidad: 1, dia: "2026-12-06", hora: "" }, AHORA);
    expect(r).toMatchObject({ ok: true, entrega: { localPorConfirmar: true, total: 6000 } });
  });

  it("rechaza lo que no vale", async () => {
    expect(await crearEntregaManual({ nombre: "", telefono: "923000000", producto: "Sabão preto", cantidad: 1, dia: "2026-12-07" }, AHORA)).toMatchObject({ ok: false, campo: "nombre" });
    expect(await crearEntregaManual({ nombre: "A", telefono: "12", producto: "Sabão preto", cantidad: 1, dia: "2026-12-07" }, AHORA)).toMatchObject({ ok: false, campo: "telefono" });
    expect(await crearEntregaManual({ nombre: "A", telefono: "923000000", producto: "Sabão preto", cantidad: 1, dia: "2026-12-01" }, AHORA)).toMatchObject({ ok: false, error: "Esse dia já passou" });
    expect(await crearEntregaManual({ nombre: "A", telefono: "923000000", producto: "Sabão preto", cantidad: 1, dia: "2026-12-07", local: "Baía Farta" }, AHORA)).toMatchObject({ ok: false, error: "Não entregamos em Baía Farta" });
  });

  it("marcada pelo entregador fica atribuída a ele", async () => {
    const r = await crearEntregaManual(
      { nombre: "Ana", telefono: "923 111 222", producto: "Sabão preto", cantidad: 1, dia: "2026-12-07", hora: "10:00", local: "Benguela" },
      AHORA,
      "Piloto Um",
    );
    expect(r).toMatchObject({ ok: true, entrega: { entregador: "Piloto Um", estado: "agendada" } });
    const [guardada] = await leerEntregasDomicilio({ dia: "2026-12-07" });
    expect(guardada.entregador).toBe("Piloto Um");
  });
});
