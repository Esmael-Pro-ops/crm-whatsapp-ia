import { beforeEach, describe, expect, it } from "vitest";
import {
  editarEntregaDomicilio,
  guardarAjustes,
  guardarCatalogoEntregas,
  guardarMutaciones,
  leerCatalogoEntregas,
  leerCatalogoEntregasActivo,
  leerEntregasDomicilio,
  leerLead,
  leerPedidoActivo,
  reiniciarBd,
} from "./bd";
import { CATALOGO_POR_DEFECTO, type Entrega } from "./entregas";
import { crearLead } from "./negocio";

const lead = crearLead({ telefono: "244923000000", perfilId: "p", perfilNombre: "E.I Store", nombre: "Ana", origen: "whatsapp", creadoEn: 1 });

function entrega(campos: Partial<Entrega> = {}): Entrega {
  return {
    id: "e1", leadId: lead.id, nombre: "Ana", telefono: lead.telefono, producto: "Sabão preto", cantidad: 1, precio: 6000, subtotal: 6000,
    zona: "Lobito", taxa: 3000, total: 9000, dia: "2026-12-07", hora: "15:00", local: "Lobito", localPorConfirmar: false,
    estado: "agendada", motivo: null, pagamento: null, audio: null, creadoEn: 10, actualizadoEn: 10, ...campos,
  };
}

beforeEach(async () => {
  await guardarAjustes({ leadsPrueba: false });
  await reiniciarBd();
});

describe("entregas a domicilio en la base de datos", () => {
  it("guarda la entrega, la lee por día y deja actividad", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    const del7 = await leerEntregasDomicilio({ dia: "2026-12-07" });
    expect(del7).toHaveLength(1);
    expect(del7[0]).toMatchObject({ total: 9000, taxa: 3000, hora: "15:00", estado: "agendada" });
    expect(await leerEntregasDomicilio({ dia: "2026-12-08" })).toHaveLength(0);
    expect((await leerPedidoActivo(lead.id))?.id).toBe("e1");
    expect((await leerLead(lead.id))?.actividad?.some((a) => a.texto.startsWith("Entrega marcada"))).toBe(true);
  });

  it("una entrega nueva sustituye a la agendada anterior", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    await guardarMutaciones([{ t: "pedido", entrega: entrega({ id: "e2", dia: "2026-12-08", creadoEn: 20, actualizadoEn: 20 }) }]);
    const todas = await leerEntregasDomicilio();
    expect(todas.find((e) => e.id === "e1")?.estado).toBe("cancelada");
    expect((await leerPedidoActivo(lead.id))?.id).toBe("e2");
  });

  it("repetir el lote no duplica", async () => {
    const lote = [{ t: "lead" as const, lead }, { t: "pedido" as const, entrega: entrega() }];
    await guardarMutaciones(lote);
    await guardarMutaciones(lote);
    expect(await leerEntregasDomicilio()).toHaveLength(1);
  });

  it("cancelar la anula", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    await guardarMutaciones([{ t: "pedidoCancelar", leadId: lead.id, ts: 30 }]);
    expect(await leerPedidoActivo(lead.id)).toBeNull();
  });

  it("el entregador marca el desenlace y el pago", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    const e = await editarEntregaDomicilio("e1", { estado: "entregue", pagamento: "tpa" }, 40);
    expect(e).toMatchObject({ estado: "entregue", pagamento: "tpa", actualizadoEn: 40 });
    expect(await editarEntregaDomicilio("no-existe", { estado: "entregue" })).toBeNull();
  });

  it("borrar el cliente borra sus entregas", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega: entrega() }]);
    await reiniciarBd(undefined, { ejemplos: false });
    expect(await leerEntregasDomicilio()).toHaveLength(0);
  });
});

describe("catálogo de entregas", () => {
  it("sin catálogo guardado, las entregas están apagadas", async () => {
    expect(await leerCatalogoEntregasActivo()).toBeNull();
    expect(await leerCatalogoEntregas()).toEqual(CATALOGO_POR_DEFECTO);
  });

  it("al guardarlo, se activan", async () => {
    await guardarCatalogoEntregas(CATALOGO_POR_DEFECTO);
    expect(await leerCatalogoEntregasActivo()).toEqual(CATALOGO_POR_DEFECTO);
  });

  it("no guarda un catálogo roto", async () => {
    await expect(guardarCatalogoEntregas({ productos: [{ nombre: "", alias: [], precio: -1 }], zonas: [], zonaGratisPorDefecto: null })).rejects.toThrow();
  });
});
