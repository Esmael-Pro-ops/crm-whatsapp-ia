import { MockLanguageModelV4, mockValues } from "ai/test";
import { describe, expect, it } from "vitest";
import { ejecutarAgente } from "./agente";
import { CATALOGO_POR_DEFECTO, type CatalogoEntregas } from "./entregas";
import { crearLead } from "./negocio";

// Os textos do Catálogo (descrição/benefícios/modo de uso, escritos pelo dono no painel) têm de
// chegar ao contexto da conversa: sem isto a IA respondia sobre o produto só com o prompt.

const AHORA = new Date("2026-12-14T09:00:00Z"); // segunda-feira
const USO = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

async function contextoComCatalogo(catalogo: CatalogoEntregas): Promise<string> {
  const siguiente = mockValues({
    content: [{ type: "text" as const, text: "Olá! Como posso ajudar?" }],
    finishReason: { unified: "stop" as const, raw: undefined },
    usage: USO,
    warnings: [],
  }) as () => never;
  const modelo = new MockLanguageModelV4({ doGenerate: async () => siguiente() });
  const prompts: unknown[] = [];
  const generar = modelo.doGenerate.bind(modelo);
  modelo.doGenerate = async (opciones) => {
    prompts.push(opciones.prompt);
    return generar(opciones);
  };
  const lead = crearLead({
    telefono: "244900000000",
    perfilId: "p",
    perfilNombre: "P",
    nombre: "Ana",
    origen: "whatsapp",
    mensajes: [{ id: "1", de: "cliente", texto: "Como se usa o sabão preto?", ts: 1 }],
  });
  await ejecutarAgente({
    instrucciones: "# Instruções",
    lead,
    reservas: [],
    ahora: AHORA,
    senal: new AbortController().signal,
    modelo,
    catalogoEntregas: catalogo,
  });
  return JSON.stringify(prompts);
}

describe("textos do Catálogo no contexto da IA", () => {
  it("descrição, benefícios e modo de uso chegam à conversa", async () => {
    const catalogo: CatalogoEntregas = {
      ...CATALOGO_POR_DEFECTO,
      productos: [
        {
          nombre: "Sabão preto",
          alias: ["sabao preto"],
          precio: 6000,
          descricao: "Pote com pasta para o rosto.",
          beneficios: "Ajuda a clarear a aparência das manchas.",
          modoUso: "Aplicar à noite e enxaguar de manhã.",
        },
      ],
    };
    const contexto = await contextoComCatalogo(catalogo);
    expect(contexto).toContain("Pote com pasta para o rosto.");
    expect(contexto).toContain("Ajuda a clarear a aparência das manchas.");
    expect(contexto).toContain("Aplicar à noite e enxaguar de manhã.");
  });

  it("produto sem textos não inventa secção de produtos", async () => {
    const contexto = await contextoComCatalogo(CATALOGO_POR_DEFECTO);
    expect(contexto).not.toContain("textos do Catálogo");
  });
});
