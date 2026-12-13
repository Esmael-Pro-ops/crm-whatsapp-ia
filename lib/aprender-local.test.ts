import { describe, expect, it } from "vitest";
import { comZonaAprendida, extrairLocalAprendido, localDoMotivo } from "./aprender-local";
import { buscarZona, CATALOGO_POR_DEFECTO } from "./entregas";
import type { Mensaje } from "./tipos";

let n = 0;
const cliente = (texto: string): Mensaje => ({ id: `m${n++}`, de: "cliente", texto, ts: n });
const dono = (texto: string): Mensaje => ({ id: `m${n++}`, de: "agente", texto, ts: n, manual: true });
const assistente = (texto: string): Mensaje => ({ id: `m${n++}`, de: "agente", texto, ts: n });
const motivo = "Local fora da tabela de entregas: «Kassequel»";
const lead = (mensajes: Mensaje[], motivoPersona: string | null = motivo) => ({ motivoPersona, mensajes });

describe("aprender locais com o dono", () => {
  it("o local sai do motivo guardado", () => {
    expect(localDoMotivo(motivo)).toBe("Kassequel");
    expect(localDoMotivo("Local fora da tabela de entregas: «sem local»")).toBeNull();
    expect(localDoMotivo("Pide hablar con una persona")).toBeNull();
  });

  it("aprende grátis: dono confirma «entregamos aí, é grátis»", () => {
    const mensagens = [cliente("Moro no Kassequel"), dono("Sim, entregamos aí, a entrega é grátis.")];
    expect(extrairLocalAprendido(lead(mensagens), CATALOGO_POR_DEFECTO)).toEqual({ nombre: "Kassequel", taxa: 0 });
  });

  it("aprende com taxa: «fazemos entrega aí, taxa de 500 kz»", () => {
    const mensagens = [cliente("Moro no Kassequel"), dono("Fazemos entrega aí sim, a taxa é 500 kz.")];
    expect(extrairLocalAprendido(lead(mensagens), CATALOGO_POR_DEFECTO)).toEqual({ nombre: "Kassequel", taxa: 500 });
  });

  it("aprende nomeando o local na mensagem, mesmo sem motivo", () => {
    const mensagens = [dono("Entregamos no Kassequel, taxa de entrega 1.000 kz.")];
    expect(extrairLocalAprendido(lead(mensagens, null), CATALOGO_POR_DEFECTO)).toEqual({ nombre: "Kassequel", taxa: 1000 });
  });

  it("ambíguo não aprende: confirma sem dizer a taxa", () => {
    expect(extrairLocalAprendido(lead([dono("Sim, entregamos aí.")]), CATALOGO_POR_DEFECTO)).toBeNull();
  });

  it("ambíguo não aprende: grátis e taxa na mesma mensagem, ou duas taxas", () => {
    expect(extrairLocalAprendido(lead([dono("Entregamos aí, é grátis, taxa 500 kz.")]), CATALOGO_POR_DEFECTO)).toBeNull();
    expect(extrairLocalAprendido(lead([dono("Entregamos aí, taxa 500 kz, ou 700 kz de taxa.")]), CATALOGO_POR_DEFECTO)).toBeNull();
    expect(
      extrairLocalAprendido(lead([dono("Entregamos aí, taxa 500 kz."), dono("Afinal entregamos aí com taxa 700 kz.")]), CATALOGO_POR_DEFECTO),
    ).toBeNull();
  });

  it("preço do produto solto não é taxa", () => {
    expect(extrairLocalAprendido(lead([dono("Entregamos aí sim, o sabão são 6.000 kz.")]), CATALOGO_POR_DEFECTO)).toBeNull();
  });

  it("negação não aprende", () => {
    expect(extrairLocalAprendido(lead([dono("Não entregamos aí, nem com taxa 500 kz.")]), CATALOGO_POR_DEFECTO)).toBeNull();
  });

  it("o cliente não ensina, nem o assistente: só mensagens manuais do dono", () => {
    const mensagens = [
      cliente("Entregam no Kassequel? A taxa é 500 kz, certo?"),
      assistente("Entregamos aí, taxa 500 kz."),
    ];
    expect(extrairLocalAprendido(lead(mensagens), CATALOGO_POR_DEFECTO)).toBeNull();
  });

  it("local já conhecido não se aprende outra vez", () => {
    const mensagens = [dono("Entregamos na Catumbela, taxa 500 kz.")];
    expect(extrairLocalAprendido(lead(mensagens, null), CATALOGO_POR_DEFECTO)).toBeNull();
  });

  it("a zona aprendida entra no catálogo e a IA passa a reconhecê-la", () => {
    const novo = comZonaAprendida(CATALOGO_POR_DEFECTO, { nombre: "Kassequel", taxa: 500 });
    expect(novo).not.toBeNull();
    expect(buscarZona("moro no kassequel", novo!)?.taxa).toBe(500);
    expect(comZonaAprendida(novo!, { nombre: "Kassequel", taxa: 500 })).toBeNull();
    // As outras zonas e os produtos ficam intactos.
    expect(novo!.productos).toEqual(CATALOGO_POR_DEFECTO.productos);
    expect(novo!.zonas.length).toBe(CATALOGO_POR_DEFECTO.zonas.length + 1);
  });
});
