import { describe, expect, it } from "vitest";
import type { Entrega } from "./entregas";
import type { Lead } from "./tipos";
import { agruparPipeline, ETAPAS_PIPELINE, etapaPipeline, rangoDoPeriodo, resumirEntregas, SEM_ENTREGADOR } from "./vendas";

let n = 0;
function entrega(c: Partial<Entrega> = {}): Entrega {
  n += 1;
  return {
    id: `e${n}`, leadId: "l1", nombre: "Ana", telefono: "244900000000", producto: "Sabão preto", cantidad: 1, precio: 6000, subtotal: 6000,
    zona: "Lobito", taxa: 3000, total: 9000, dia: "2026-12-07", hora: "15:00", local: "Lobito", localPorConfirmar: false, estado: "agendada",
    motivo: null, pagamento: null, audio: null, creadoEn: n, actualizadoEn: n, ...c,
  };
}
const lead = (estado: Lead["estado"], id = "l1") => ({ id, estado }) as Lead;

describe("etapaPipeline", () => {
  it("sin entregas sigue la conversación: ya no hay etapa «Novo», el recién llegado entra en conversa", () => {
    expect(ETAPAS_PIPELINE).not.toContain("novo");
    expect(etapaPipeline(lead("nuevo"), [])).toBe("conversa");
    expect(etapaPipeline(lead("conversacion"), [])).toBe("conversa");
    expect(etapaPipeline(lead("visita"), [])).toBe("agendado");
    expect(etapaPipeline(lead("persona"), [])).toBe("precisa");
    expect(etapaPipeline(lead("spam"), [])).toBeNull();
  });

  it("con entrega, manda la última", () => {
    expect(etapaPipeline(lead("visita"), [entrega()])).toBe("agendado");
    expect(etapaPipeline(lead("visita"), [entrega({ localPorConfirmar: true })])).toBe("local");
    expect(etapaPipeline(lead("visita"), [entrega({ estado: "em_rota" })])).toBe("rota");
    expect(etapaPipeline(lead("visita"), [entrega({ estado: "entregue" })])).toBe("entregue");
    expect(etapaPipeline(lead("visita"), [entrega({ estado: "cancelada" })])).toBe("cancelado");
    expect(etapaPipeline(lead("visita"), [entrega({ estado: "imprevisto" })])).toBe("imprevisto");
    expect(etapaPipeline(lead("visita"), [entrega({ estado: "remarcada" }), entrega()])).toBe("remarcado");
    expect(etapaPipeline(lead("visita"), [entrega({ estado: "cancelada" }), entrega()])).toBe("agendado");
  });

  it("persona ya respondida por la equipa sale de «Precisa de ti»", () => {
    const respondido = { id: "l1", estado: "persona", mensajes: [{ id: "m1", de: "agente", texto: "Olá", ts: 1, manual: true }] } as unknown as Lead;
    expect(etapaPipeline(respondido, [])).toBe("conversa");
    expect(etapaPipeline(respondido, [entrega()])).toBe("agendado");
  });

  it("com mensagens ainda por responder fica em «Por responder», mesmo já tendo respondido uma", () => {
    const msg = (id: string, de: "cliente" | "agente", ts: number, manual = false) => ({ id, de, texto: "x", ts, ...(manual ? { manual: true } : {}) });
    const duas = { id: "l1", estado: "persona", mensajes: [msg("m1", "cliente", 1), msg("m2", "cliente", 2), msg("m3", "agente", 3, true)] } as unknown as Lead;
    expect(etapaPipeline(duas, [])).toBe("precisa");
    const respondidas = { ...duas, mensajes: [...duas.mensajes, msg("m4", "agente", 4, true)] } as unknown as Lead;
    expect(etapaPipeline(respondidas, [])).toBe("conversa");
    const guardado = { ...respondidas, mensagensPorResponder: 2 } as unknown as Lead;
    expect(etapaPipeline(guardado, [])).toBe("precisa");
  });

  it("«Precisa de ti» gana a todo menos a una entrega ya hecha", () => {
    expect(etapaPipeline(lead("persona"), [entrega()])).toBe("precisa");
    expect(etapaPipeline(lead("persona"), [entrega({ estado: "entregue" })])).toBe("entregue");
  });
});

describe("agruparPipeline", () => {
  it("cada cliente en una columna, sin la publicidad", () => {
    const leads = [lead("nuevo", "a"), lead("visita", "b"), lead("spam", "c")].map((l) => ({ ...l, actualizadoEn: 1 }));
    const col = agruparPipeline(leads, [entrega({ leadId: "b", estado: "entregue" })]);
    expect(col.conversa.map((t) => t.leadId)).toEqual(["a"]);
    expect(col.entregue.map((t) => t.leadId)).toEqual(["b"]);
    expect(Object.values(col).flat()).toHaveLength(2);
  });
});

describe("resumirEntregas", () => {
  const lista = [
    entrega({ estado: "entregue", pagamento: "dinheiro", entregador: "Paulo" }),
    entrega({ estado: "entregue", pagamento: "tpa", entregador: "Paulo", total: 6000, taxa: 0, zona: "Benguela" }),
    entrega({ estado: "entregue", pagamento: "transferencia" }),
    entrega({ estado: "cancelada", entregador: "Paulo" }),
    entrega({ estado: "imprevisto" }),
    entrega({ estado: "remarcada", entregador: "Paulo" }),
    entrega(),
    entrega({ estado: "entregue", pagamento: "dinheiro", dia: "2026-12-20" }), // fuera del periodo
  ];
  const r = resumirEntregas(lista, "2026-12-01", "2026-12-10");

  it("cuenta ventas, fallos y lo que falta", () => {
    expect(r).toMatchObject({ vendas: 3, faturado: 24000, falhadas: 2, canceladas: 1, imprevistos: 1, remarcadas: 1, porEntregar: 1, valorPorEntregar: 9000, taxas: 6000 });
    expect(r.porPagamento).toEqual({ tpa: 6000, dinheiro: 9000, transferencia: 9000 });
    expect(r.taxaSucesso).toBe(60);
  });

  it("por entregador: lo que entregó, cobró y trae en dinero", () => {
    expect(r.porEntregador[0]).toEqual({ nombre: "Paulo", entregues: 2, cobrado: 15000, dinheiro: 9000, falhadas: 1, remarcadas: 1 });
    expect(r.porEntregador.find((x) => x.nombre === SEM_ENTREGADOR)).toMatchObject({ entregues: 1, falhadas: 1 });
  });

  it("por producto y zona", () => {
    expect(r.porProduto).toEqual([{ producto: "Sabão preto", unidades: 3, valor: 18000 }]);
    expect(r.porZona.map((z) => z.zona)).toEqual(["Lobito", "Benguela"]);
  });

  it("por produto conta o adicional da mesma entrega", () => {
    const multi = entrega({
      estado: "entregue", pagamento: "dinheiro", cantidad: 3, subtotal: 19000, total: 22000,
      itens: [
        { producto: "Sabão preto", cantidad: 2, precio: 6000 },
        { producto: "Sabão mulato", cantidad: 1, precio: 7000 },
      ],
    });
    expect(resumirEntregas([multi], "2026-12-01", "2026-12-31").porProduto).toEqual([
      { producto: "Sabão preto", unidades: 2, valor: 12000 },
      { producto: "Sabão mulato", unidades: 1, valor: 7000 },
    ]);
  });

  it("sin nada cerrado no hay tasa de éxito", () => {
    expect(resumirEntregas([], "2026-12-01", "2026-12-01").taxaSucesso).toBeNull();
  });
});

describe("resumen del entregador", () => {
  it("los periodos: el día, la semana de lunes a domingo y el mes entero", () => {
    expect(rangoDoPeriodo("dia", "2026-12-09")).toEqual(["2026-12-09", "2026-12-09"]);
    expect(rangoDoPeriodo("semana", "2026-12-09")).toEqual(["2026-12-07", "2026-12-13"]);
    expect(rangoDoPeriodo("semana", "2026-12-13")).toEqual(["2026-12-07", "2026-12-13"]);
    expect(rangoDoPeriodo("mes", "2026-02-10")).toEqual(["2026-02-01", "2026-02-28"]);
  });
});

describe("pagamento dividido no resumo de vendas", () => {
  it("por método soma as partes uma vez e o dinheiro do entregador é só a parte física", () => {
    const r = resumirEntregas(
      [entrega({ estado: "entregue", pagamento: "dinheiro", pagamentos: { dinheiro: 3000, transferencia: 3000 }, total: 6000, taxa: 0, entregador: "Paulo" })],
      "2026-12-01",
      "2026-12-31",
    );
    expect(r.faturado).toBe(6000);
    expect(r.porPagamento).toEqual({ tpa: 0, dinheiro: 3000, transferencia: 3000 });
    expect(r.porEntregador[0]).toMatchObject({ cobrado: 6000, dinheiro: 3000 });
  });
});
