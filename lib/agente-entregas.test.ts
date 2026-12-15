import { MockLanguageModelV4, mockValues } from "ai/test";
import { describe, expect, it } from "vitest";
import { ejecutarAgente, FRASE_LOCAL_DESCONHECIDO } from "./agente";
import { CONFIG_AGENTE_POR_DEFECTO, type ConfigAgente } from "./configuracion";
import { CATALOGO_POR_DEFECTO, type Entrega } from "./entregas";
import { crearLead } from "./negocio";
import type { Lead } from "./tipos";

// Sábado 5 dic 2026, 11:00 en Luanda.
const AHORA = new Date("2026-12-05T10:00:00Z");
const USO = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};
const texto = (t: string) => ({ content: [{ type: "text" as const, text: t }], finishReason: { unified: "stop" as const, raw: undefined }, usage: USO, warnings: [] });
const herramienta = (toolName: string, input: object) => ({
  content: [{ type: "tool-call" as const, toolCallId: `llamada-${toolName}`, toolName, input: JSON.stringify(input) }],
  finishReason: { unified: "tool-calls" as const, raw: undefined },
  usage: USO,
  warnings: [],
});
function modelo(...respuestas: object[]) {
  const siguiente = mockValues(...respuestas) as () => never;
  return new MockLanguageModelV4({ doGenerate: async () => siguiente() });
}

const CONFIG: ConfigAgente = {
  ...CONFIG_AGENTE_POR_DEFECTO,
  moneda: "AOA",
  calendario: { ...CONFIG_AGENTE_POR_DEFECTO.calendario, zona: "Africa/Luanda" },
};

function lead(textoCliente: string, campos: Partial<Lead> = {}): Lead {
  return crearLead({
    telefono: "244923000000",
    perfilId: "p",
    perfilNombre: "E.I Store",
    nombre: "Cliente",
    origen: "whatsapp",
    mensajes: [{ id: "1", de: "cliente", texto: textoCliente, ts: 1 }],
    ...campos,
  });
}

const entrada = (l: Lead, m: MockLanguageModelV4, pedidoActivo: Entrega | null = null) => ({
  instrucciones: "# Asistente de WhatsApp · E.I Store\n\nVendemos sabão preto.",
  lead: l,
  reservas: [],
  ahora: AHORA,
  senal: new AbortController().signal,
  modelo: m,
  config: CONFIG,
  catalogoEntregas: CATALOGO_POR_DEFECTO,
  pedidoActivo,
});

describe("entregas a domicilio", () => {
  it("um local que não está na tabela: frase curta ao cliente e passa a uma pessoa (sem silêncio)", async () => {
    const salida = await ejecutarAgente(
      entrada(
        lead("Quero 1 sabão preto, entrega no Huambo"),
        modelo(
          herramienta("calcular_entrega", { produto: "sabão preto", quantidade: 1, local: "Huambo" }),
          texto("Não entregamos no Huambo."),
        ),
      ),
    );
    expect(salida.localForaDaTabela).toBe(true);
    expect(salida.texto).toBe(FRASE_LOCAL_DESCONHECIDO);
    expect(salida.texto).toContain("confirmar se fazemos entrega nesse local");
    expect(salida.persona).toContain("Huambo");
    expect(salida.mutaciones).toEqual([expect.objectContaining({ t: "estado", estado: "persona" })]);
  });

  it("también al marcar con un local que no está en la tabla", async () => {
    const salida = await ejecutarAgente(
      entrada(
        lead("Quero para segunda às 15h no Huambo"),
        modelo(herramienta("agendar_entrega", { produto: "sabão preto", quantidade: 1, dia: "2026-12-07", hora: "15:00", local: "Huambo", aceitou_taxa: true }), texto("Marcado.")),
      ),
    );
    expect(salida).toMatchObject({ localForaDaTabela: true, texto: FRASE_LOCAL_DESCONHECIDO });
    expect(salida.mutaciones.some((x) => x.t === "pedido")).toBe(false);
  });

  it("calcula y puede citar el total con la tasa, aunque no esté en las instrucciones", async () => {
    const salida = await ejecutarAgente(
      entrada(
        lead("Quero 1 sabão preto, entrega no Lobito"),
        modelo(
          herramienta("calcular_entrega", { produto: "sabão preto", quantidade: 1, local: "Lobito" }),
          texto("Para o Lobito há uma taxa de entrega de 3.000 Kz, o total fica 9.000 Kz. Pode ser?"),
        ),
      ),
    );
    expect(salida.texto).toContain("9.000 Kz");
    expect(salida.mutaciones).toEqual([]);
  });

  it("no marca con tasa si el cliente no la ha aceptado", async () => {
    const llamadas: unknown[] = [];
    const m = new MockLanguageModelV4({
      doGenerate: async (o) => {
        llamadas.push(o.prompt.at(-1));
        return llamadas.length === 1
          ? herramienta("agendar_entrega", { produto: "sabão", quantidade: 1, dia: "2026-12-07", hora: "15:00", local: "Lobito", aceitou_taxa: false })
          : texto("Para o Lobito há uma taxa de 3.000 Kz, total 9.000 Kz. Aceita?");
      },
    });
    const salida = await ejecutarAgente(entrada(lead("Quero para segunda às 15h no Lobito"), m));
    expect(salida.mutaciones.some((x) => x.t === "pedido")).toBe(false);
    expect(JSON.stringify(llamadas[1])).toContain("Primeiro confirma com o cliente a taxa");
  });

  it("marca la entrega con el total y la hora, y pasa el cliente a «visita»", async () => {
    const salida = await ejecutarAgente(
      entrada(
        lead("Sim, aceito a taxa"),
        modelo(
          herramienta("agendar_entrega", { produto: "sabão preto", quantidade: 2, dia: "2026-12-07", hora: "15:00", local: "Lobito, perto do mercado", aceitou_taxa: true }),
          texto("Feito: 2 sabões pretos na segunda-feira, 7/12, às 15:00, no Lobito. Total 15.000 Kz."),
        ),
      ),
    );
    const pedido = salida.mutaciones.find((x) => x.t === "pedido");
    expect(pedido).toMatchObject({ entrega: { cantidad: 2, subtotal: 12000, taxa: 3000, total: 15000, dia: "2026-12-07", hora: "15:00", zona: "Lobito", estado: "agendada" } });
    expect(salida.mutaciones.find((x) => x.t === "estado")).toMatchObject({ estado: "visita" });
  });

  it("sin local: marca igual, sin tasa y por confirmar", async () => {
    const salida = await ejecutarAgente(
      entrada(
        lead("Quero 1 para segunda às 10h"),
        modelo(
          herramienta("agendar_entrega", { produto: "sabão preto", quantidade: 1, dia: "2026-12-07", hora: "10:00", aceitou_taxa: true }),
          texto("Marcado para segunda-feira, 7/12, às 10:00. Total 6.000 Kz. No dia combinamos o local."),
        ),
      ),
    );
    expect(salida.mutaciones.find((x) => x.t === "pedido")).toMatchObject({ entrega: { localPorConfirmar: true, taxa: 0, total: 6000 } });
  });

  it("no marca en domingo ni fuera de las 09:00 a 17:00, y dice por qué", async () => {
    for (const [dia, hora, espera] of [
      ["2026-12-06", "10:00", "domingo"],
      ["2026-12-07", "20:00", "Às 20:00 não fazemos entregas"],
      ["2026-12-07", "08:30", "Às 08:30 não fazemos entregas"],
    ] as const) {
      const llamadas: unknown[] = [];
      const m = new MockLanguageModelV4({
        doGenerate: async (o) => {
          llamadas.push(o.prompt.at(-1));
          return llamadas.length === 1
            ? herramienta("agendar_entrega", { produto: "sabão preto", quantidade: 1, dia, hora, aceitou_taxa: true })
            : texto("Nesse horário não fazemos entregas: trabalhamos de segunda a sábado, das 09:00 às 17:00. Pode ser outro dia ou hora?");
        },
      });
      const salida = await ejecutarAgente(entrada(lead("Quero para amanhã"), m));
      expect(salida.mutaciones.some((x) => x.t === "pedido")).toBe(false);
      expect(JSON.stringify(llamadas[1])).toContain(espera);
    }
  });

  it("las 17:00 y un sábado sí valen; el contexto dice qué día es mañana", async () => {
    let prompt = "";
    const m = new MockLanguageModelV4({
      doGenerate: async (o) => {
        prompt ||= JSON.stringify(o.prompt[0]);
        return prompt && o.prompt.length > 2 ? texto("Marcado para sábado às 17:00.") : herramienta("agendar_entrega", { produto: "sabão preto", quantidade: 1, dia: "2026-12-12", hora: "17:00", aceitou_taxa: true });
      },
    });
    const salida = await ejecutarAgente(entrada(lead("Sábado às 17h"), m));
    expect(salida.mutaciones.some((x) => x.t === "pedido")).toBe(true);
    expect(prompt).toContain("amanhã (domingo): 2026-12-06 (domingo: sem entregas)");
  });

  it("no acepta un día que ya ha pasado", async () => {
    const llamadas: unknown[] = [];
    const m = new MockLanguageModelV4({
      doGenerate: async (o) => {
        llamadas.push(o.prompt.at(-1));
        return llamadas.length === 1
          ? herramienta("agendar_entrega", { produto: "sabão", quantidade: 1, dia: "2026-12-01", local: "Benguela", aceitou_taxa: true })
          : texto("Esse dia já passou. Para que dia quer?");
      },
    });
    const salida = await ejecutarAgente(entrada(lead("Quero para dia 1"), m));
    expect(salida.mutaciones.some((x) => x.t === "pedido")).toBe(false);
    expect(JSON.stringify(llamadas[1])).toContain("ya ha pasado");
  });

  it("hoje numa hora já passada: não marca e diz para propor outra hora ou dia", async () => {
    const llamadas: unknown[] = [];
    const m = new MockLanguageModelV4({
      doGenerate: async (o) => {
        llamadas.push(o.prompt.at(-1));
        return llamadas.length === 1
          ? herramienta("agendar_entrega", { produto: "sabão preto", quantidade: 1, dia: "2026-12-05", hora: "10:00", local: "Benguela", aceitou_taxa: true })
          : texto("Hoje às 10:00 já passou. Pode ser hoje às 12:00 ou outro dia?");
      },
    });
    const salida = await ejecutarAgente(entrada(lead("Quero para hoje às 10h"), m));
    expect(salida.mutaciones.some((x) => x.t === "pedido")).toBe(false);
    expect(JSON.stringify(llamadas[1])).toContain("já passou");
  });

  it("hoje numa hora ainda por vir marca normalmente", async () => {
    const salida = await ejecutarAgente(
      entrada(
        lead("Quero para hoje às 12h em Benguela"),
        modelo(
          herramienta("agendar_entrega", { produto: "sabão preto", quantidade: 1, dia: "2026-12-05", hora: "12:00", local: "Benguela", aceitou_taxa: true }),
          texto("Marcado para hoje às 12:00. Total 6.000 Kz."),
        ),
      ),
    );
    expect(salida.mutaciones.find((x) => x.t === "pedido")).toMatchObject({ entrega: { dia: "2026-12-05", hora: "12:00" } });
  });

  it("cancelar_entrega anula la que tenía", async () => {
    const activo: Entrega = {
      id: "e1", leadId: "x", nombre: "Cliente", telefono: "244923000000", producto: "Sabão preto", cantidad: 1, precio: 6000, subtotal: 6000,
      zona: "Benguela (cidade)", taxa: 0, total: 6000, dia: "2026-12-07", hora: "15:00", local: "Benguela", localPorConfirmar: false,
      estado: "agendada", motivo: null, pagamento: null, audio: null, creadoEn: 1, actualizadoEn: 1,
    };
    const salida = await ejecutarAgente(entrada(lead("Quero cancelar"), modelo(herramienta("cancelar_entrega", {}), texto("Pronto, a entrega fica anulada.")), activo));
    expect(salida.mutaciones.map((x) => x.t)).toEqual(["pedidoCancelar", "estado"]);
  });

  it("sin catálogo, el asistente sigue con los huecos de siempre", async () => {
    const m = modelo(texto("Hola"));
    const salida = await ejecutarAgente({ ...entrada(lead("Hola"), m), catalogoEntregas: undefined });
    expect(salida.texto).toBe("Hola");
  });
});

describe("fotos do catálogo", () => {
  it("o cliente pede a foto: sai na lista para mandar depois da resposta", async () => {
    const salida = await ejecutarAgente({
      ...entrada(lead("Tem foto do sabão preto?"), modelo(herramienta("enviar_foto_produto", { produto: "sabão preto" }), texto("Claro! Envio-te a foto 👇"))),
      fotosProdutos: ["sabao preto"],
    });
    expect(salida.texto).toBe("Claro! Envio-te a foto 👇");
    expect(salida.fotos).toEqual(["Sabão preto"]);
  });

  it("sem foto no catálogo não manda nada", async () => {
    const salida = await ejecutarAgente(entrada(lead("Manda foto"), modelo(herramienta("enviar_foto_produto", { produto: "sabão preto" }), texto("Ainda não tenho foto, mas é um sabão escuro."))));
    expect(salida.fotos).toBeUndefined();
  });
});
