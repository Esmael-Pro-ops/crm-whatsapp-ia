import { describe, expect, it } from "vitest";
import { controles, paseObligado, pideBorrarDatos, regateaPt, revisarRespuesta } from "./guion";
import { buscarZona, CATALOGO_POR_DEFECTO, type CatalogoEntregas } from "./entregas";

// Rede de segurança em português (Angola): antes só reconhecia espanhol e as frases reais dos
// clientes passavam sem controlo. O espanhol continua a funcionar (lib/guion.test.ts).

const c = controles();

describe("rede de segurança em português", () => {
  it("pedir uma pessoa em português passa a pessoa", () => {
    for (const frase of [
      "Quero falar com uma pessoa",
      "Passa-me para alguém da loja",
      "Não quero falar com um robô",
      "Quero um humano de verdade",
    ]) {
      expect(paseObligado(frase, "")?.motivo, frase).toBeTruthy();
    }
    // Falar com alguém do banco não é pedir uma pessoa da loja.
    expect(paseObligado("Preciso falar com alguém do banco primeiro", "")).toBeNull();
  });

  it("promessas em português são apanhadas", () => {
    for (const frase of [
      "A equipa vai ligar-te para combinar.",
      "Vamos escrever-te depois.",
      "Ligo-te amanhã de manhã.",
      "Já avisei a equipa, vão tratar disso.",
      "Entramos em contacto contigo em breve.",
    ]) {
      expect(c.AVISA_PERSONA.test(frase), frase).toBe(true);
    }
    expect(c.AVISA_PERSONA.test("Não vamos ligar-te mais, fica descansado.")).toBe(false);
  });

  it("lembrete prometido em português é apanhado", () => {
    for (const frase of ["Amanhã lembro-te da entrega.", "Vou lembrar-te um dia antes.", "Envio-te um lembrete na véspera."]) {
      expect(c.PROMETE_RECORDATORIO.test(frase), frase).toBe(true);
    }
  });

  it("confirmar sem marcar em português é rejeitado; com marcação passa", () => {
    const base = { validas: [], pasoAPersona: false, horasExtra: ["10:00"] };
    expect(revisarRespuesta({ ...base, texto: "Fica confirmado para amanhã às 10:00.", reservo: false })).toBeTruthy();
    expect(revisarRespuesta({ ...base, texto: "Entrega confirmada para amanhã às 10:00.", reservo: false })).toBeTruthy();
    expect(revisarRespuesta({ ...base, texto: "Fica confirmado para amanhã às 10:00.", reservo: true })).toBeNull();
  });

  it("cancelar sem cancelar em português é reconhecido", () => {
    expect(c.CANCELA.test("Pronto, fica cancelado.")).toBe(true);
    expect(c.CANCELA.test("A entrega está anulada.")).toBe(true);
  });

  it("apagar dados em português passa a pessoa; negado não", () => {
    expect(pideBorrarDatos("Apaguem os meus dados, por favor")).toBe(true);
    expect(pideBorrarDatos("Elimina o meu número da vossa lista")).toBe(true);
    expect(pideBorrarDatos("Não apaguem os meus dados")).toBe(false);
  });
});

describe("zonas com grafia parecida", () => {
  it("erro de escrita numa palavra longa ainda reconhece a zona", () => {
    expect(buscarZona("moro na Catumbella")?.nombre).toBe("Catumbela");
    expect(buscarZona("entrega no Miramr")?.nombre).toBe("Miramar");
    expect(buscarZona("na Piadera")?.nombre).toBe("Piadeira");
    expect(buscarZona("bela vsta")?.nombre).toBe("Bela Vista");
  });

  it("acentos e caixa já eram tolerados e continuam", () => {
    expect(buscarZona("BAÍA FARTA")?.taxa).toBeNull();
    expect(buscarZona("graca")?.nombre).toBe("Graça");
  });

  it("grafia que pode ser duas zonas não adivinha: passa a pessoa", () => {
    const cat: CatalogoEntregas = {
      ...CATALOGO_POR_DEFECTO,
      zonas: [
        { nombre: "Cassequel", alias: [], taxa: 500 },
        { nombre: "Cassequei", alias: [], taxa: 700 },
      ],
    };
    expect(buscarZona("moro no casseque", cat)).toBeNull();
    expect(buscarZona("moro no cassequel", cat)?.taxa).toBe(500);
  });

  it("regateio em português passa a pessoa; a IA não inventa desconto", () => {
    for (const frase of [
      "Está caro",
      "Isso está muito caro para mim",
      "Faz desconto?",
      "Tem desconto se levar dois?",
      "Baixa o preço um pouco",
      "Qual é o último preço?",
      "Aceita menos? Pago 5000",
      "Consegue baixar?",
      "Não dá mais barato?",
    ]) {
      expect(regateaPt(frase), frase).toBe(true);
      expect(paseObligado(frase, "")?.motivo, frase).toContain("negociar");
    }
    // Negado ou conversa normal não é regateio.
    for (const frase of ["Não está caro, quero um", "O preço está bom", "Quero 1 sabão preto para amanhã", "Quanto custa?"]) {
      expect(regateaPt(frase), frase).toBe(false);
      expect(paseObligado(frase, ""), frase).toBeNull();
    }
    // «negociar: no» explícito na configuração continua a mandar.
    expect(paseObligado("Está caro, faz desconto", "", { negociar: "no" })).toBeNull();
  });

  it("local desconhecido continua desconhecido", () => {
    expect(buscarZona("Huambo")).toBeNull();
    expect(buscarZona("Kassequel")).toBeNull();
  });
});
