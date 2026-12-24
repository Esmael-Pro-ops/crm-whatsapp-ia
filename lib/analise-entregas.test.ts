import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./configuracion-servidor", () => ({ configuracionActiva: async () => ({ config: { calendario: { zona: "Africa/Luanda" } } }) }));

const { aplicarDecisao, analisarConversa, revisarConversasDaLoja } = await import("./analise-entregas");
const { guardarAjustes, guardarCatalogoEntregas, guardarMutaciones, leerEntregasDomicilio, leerLead, reiniciarBd } = await import("./bd");
const { CATALOGO_POR_DEFECTO } = await import("./entregas");
const { crearLead } = await import("./negocio");
type Decisao = Parameters<typeof aplicarDecisao>[0];

const HOY = "2026-12-07";
const lead = crearLead({ telefono: "244923000001", perfilId: "p", perfilNombre: "E.I Store", nombre: "Ana", origen: "whatsapp", creadoEn: 1 });
const decisao = (d: Partial<Decisao>): Decisao => ({ acao: "agendar", certeza: "alta", produto: "Sabão preto", quantidade: 1, dia: "2026-12-09", hora: "15:00", local: "Lobito", motivo: null, ...d });

describe("aplicarDecisao", () => {
  it("agendar: crea la entrega con el precio y la tasa del catálogo", () => {
    const { mutaciones, resultado } = aplicarDecisao(decisao({}), { ...lead, mensajes: [] }, null, CATALOGO_POR_DEFECTO, HOY, 100);
    expect(resultado.feito).toBe("agendada");
    expect(mutaciones[0]).toMatchObject({ t: "pedido", entrega: { producto: "Sabão preto", taxa: 3000, total: 9000, dia: "2026-12-09", hora: "15:00", estado: "agendada" } });
  });

  it("sin certeza alta, un día pasado o un producto que no existe: nada", () => {
    expect(aplicarDecisao(decisao({ certeza: "media" }), lead, null, CATALOGO_POR_DEFECTO, HOY, 1).mutaciones).toEqual([]);
    expect(aplicarDecisao(decisao({ dia: "2026-12-01" }), lead, null, CATALOGO_POR_DEFECTO, HOY, 1).mutaciones).toEqual([]);
    const dois = { ...CATALOGO_POR_DEFECTO, productos: [...CATALOGO_POR_DEFECTO.productos, { nombre: "Clareador labial", alias: [], precio: 2500 }] };
    expect(aplicarDecisao(decisao({ produto: "Perfume" }), lead, null, dois, HOY, 1).mutaciones).toEqual([]);
  });

  it("confirmar o local de uma entrega por confirmar atualiza e recalcula taxa/total", () => {
    const pedido = {
      id: "e1", leadId: lead.id, nombre: "Ana", telefono: lead.telefono, producto: "Sabão preto", cantidad: 1,
      precio: 6000, subtotal: 6000, zona: null, taxa: 0, total: 6000, dia: "2026-12-09", hora: "",
      local: "", localPorConfirmar: true, estado: "agendada", motivo: null, pagamento: null, audio: null,
      creadoEn: 1, actualizadoEn: 1,
    } as Parameters<typeof aplicarDecisao>[2];
    const { mutaciones, resultado } = aplicarDecisao(
      decisao({ acao: "remarcar", produto: null, quantidade: null, dia: null, hora: "15:00", local: "Lobito" }),
      lead, pedido, CATALOGO_POR_DEFECTO, HOY, 10,
    );
    expect(resultado.feito).toBe("remarcada");
    expect(mutaciones[0]).toMatchObject({ entrega: { local: "Lobito", localPorConfirmar: false, zona: "Lobito", taxa: 3000, total: 9000, hora: "15:00", dia: "2026-12-09" } });
  });

  it("confirmar só a hora preenche a hora e continua local por confirmar", () => {
    const pedido = {
      id: "e1", leadId: lead.id, nombre: "Ana", telefono: lead.telefono, producto: "Sabão preto", cantidad: 1,
      precio: 6000, subtotal: 6000, zona: null, taxa: 0, total: 6000, dia: "2026-12-09", hora: "",
      local: "", localPorConfirmar: true, estado: "agendada", motivo: null, pagamento: null, audio: null,
      creadoEn: 1, actualizadoEn: 1,
    } as Parameters<typeof aplicarDecisao>[2];
    const { mutaciones } = aplicarDecisao(
      decisao({ acao: "remarcar", produto: null, quantidade: null, dia: null, hora: "10:00", local: null }),
      lead, pedido, CATALOGO_POR_DEFECTO, HOY, 10,
    );
    expect(mutaciones[0]).toMatchObject({ entrega: { hora: "10:00", localPorConfirmar: true, taxa: 0, total: 6000 } });
  });

  it("local confirmado fora da tabela continua por confirmar, guardando o local dito", () => {
    const pedido = {
      id: "e1", leadId: lead.id, nombre: "Ana", telefono: lead.telefono, producto: "Sabão preto", cantidad: 1,
      precio: 6000, subtotal: 6000, zona: null, taxa: 0, total: 6000, dia: "2026-12-09", hora: "15:00",
      local: "", localPorConfirmar: true, estado: "agendada", motivo: null, pagamento: null, audio: null,
      creadoEn: 1, actualizadoEn: 1,
    } as Parameters<typeof aplicarDecisao>[2];
    const { mutaciones } = aplicarDecisao(
      decisao({ acao: "remarcar", produto: null, quantidade: null, dia: null, hora: null, local: "Huambo" }),
      lead, pedido, CATALOGO_POR_DEFECTO, HOY, 10,
    );
    expect(mutaciones[0]).toMatchObject({ entrega: { local: "Huambo", localPorConfirmar: true, taxa: 0 } });
    // Sem certeza alta, a confirmação não mexe em nada.
    expect(aplicarDecisao(decisao({ acao: "remarcar", certeza: "media", local: "Lobito" }), lead, pedido, CATALOGO_POR_DEFECTO, HOY, 10).mutaciones).toEqual([]);
    expect(aplicarDecisao(decisao({ acao: "remarcar", certeza: "baixa", local: "Lobito" }), lead, pedido, CATALOGO_POR_DEFECTO, HOY, 10).mutaciones).toEqual([]);
  });

  it("Natal: análise não agenda nem remarca para 25; 26 e 28 agendam", () => {
    const r = aplicarDecisao(decisao({ dia: "2026-12-25" }), lead, null, CATALOGO_POR_DEFECTO, "2026-12-23", 1);
    expect(r.mutaciones).toEqual([]);
    expect(r.resultado.detalhe).toContain("Natal");
    expect(aplicarDecisao(decisao({ dia: "2026-12-26" }), lead, null, CATALOGO_POR_DEFECTO, "2026-12-23", 1).resultado.feito).toBe("agendada");
    expect(aplicarDecisao(decisao({ dia: "2026-12-28" }), lead, null, CATALOGO_POR_DEFECTO, "2026-12-23", 1).resultado.feito).toBe("agendada");
  });

  it("un local que no está en la tabla queda por confirmar, guardando lo que dijo", () => {
    const { mutaciones } = aplicarDecisao(decisao({ local: "Huambo" }), lead, null, CATALOGO_POR_DEFECTO, HOY, 1);
    expect(mutaciones[0]).toMatchObject({ entrega: { local: "Huambo", localPorConfirmar: true, taxa: 0 } });
  });
});

describe("analisarConversa", () => {
  beforeEach(async () => {
    await guardarAjustes({ leadsPrueba: false });
    await reiniciarBd();
    await guardarCatalogoEntregas(CATALOGO_POR_DEFECTO);
  });

  it("apunta, remarca y cancela lo que se acordó; lo ya mirado no se vuelve a mirar", async () => {
    const ahora = Date.now();
    await guardarMutaciones([
      { t: "lead", lead },
      { t: "mensaje", leadId: lead.id, mensaje: { id: "m1", de: "cliente", texto: "Quero 1 sabão preto quarta às 15h no Lobito", ts: ahora - 3000 } },
      { t: "mensaje", leadId: lead.id, mensaje: { id: "m2", de: "agente", texto: "Combinado, quarta às 15h", ts: ahora - 2000, manual: true } },
    ]);
    // Dia aberto daqui a 2 dias (salta domingo e o Natal dia 25, que a análise recusa).
    let dia = new Date(ahora + 2 * 86_400_000).toISOString().slice(0, 10);
    while (new Date(`${dia}T00:00:00Z`).getUTCDay() === 0 || dia === "2026-12-25") {
      dia = new Date(Date.parse(`${dia}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    }
    const decidir = vi.fn(async () => decisao({ dia }));
    expect((await analisarConversa(lead.id, { decidir })).feito).toBe("agendada");
    expect((await leerEntregasDomicilio()).map((e) => [e.estado, e.dia, e.total])).toEqual([["agendada", dia, 9000]]);
    expect((await leerLead(lead.id))?.actividad?.some((a) => a.texto.startsWith("Entrega agendada automaticamente"))).toBe(true);

    expect((await analisarConversa(lead.id, { decidir })).feito).toBe("ignorada");
    expect(decidir).toHaveBeenCalledTimes(1);

    await guardarMutaciones([{ t: "mensaje", leadId: lead.id, mensaje: { id: "m3", de: "cliente", texto: "Afinal pode ser às 10h?", ts: ahora - 1000 } }]);
    expect((await analisarConversa(lead.id, { decidir: async () => decisao({ acao: "remarcar", dia, hora: "10:00", produto: null, local: null }) })).feito).toBe("remarcada");
    expect((await leerEntregasDomicilio()).map((e) => [e.estado, e.hora, e.local])).toEqual([["agendada", "10:00", "Lobito"]]);

    expect((await analisarConversa(lead.id, { forcar: true, decidir: async () => decisao({ acao: "cancelar", motivo: "Desistiu" }) })).feito).toBe("cancelada");
    expect((await leerEntregasDomicilio()).map((e) => e.estado)).toEqual(["cancelada"]);
  });

  it("a revisão automática só olha as conversas que tu atendes", async () => {
    const ahora = Date.now();
    const outro = crearLead({ telefono: "244923000002", perfilId: "p", perfilNombre: "E.I Store", nombre: "Rui", origen: "whatsapp", creadoEn: 1 });
    await guardarMutaciones([
      { t: "lead", lead },
      { t: "lead", lead: outro },
      { t: "mensaje", leadId: lead.id, mensaje: { id: "m1", de: "agente", texto: "Fica para sábado", ts: ahora - 1000, manual: true } },
      { t: "mensaje", leadId: outro.id, mensaje: { id: "m1", de: "cliente", texto: "Olá", ts: ahora - 1000 } },
    ]);
    const vistos: string[] = [];
    await revisarConversasDaLoja(3, async (id) => {
      vistos.push(id);
      return { leadId: id, feito: "nada" };
    });
    expect(vistos).toEqual([lead.id]);
  });
});
