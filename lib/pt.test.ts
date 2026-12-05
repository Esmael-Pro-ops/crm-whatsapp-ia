import { describe, expect, it } from "vitest";
import { concordarPt, fechaPt, formasPt, frasesPt, nombresEtapaPt, traducirServidor, vocabularioPt } from "./pt";
import { VOCABULARIO_REFORMAS } from "./vocabulario";

const v = { ...VOCABULARIO_REFORMAS, cita: { singular: "cita", plural: "citas", genero: "f" as const } };

describe("el panel en portugués", () => {
  it("la cita se llama entrega", () => {
    const f = frasesPt(v, { simbolo: "Kz", nombre: "kwanzas" });
    expect(f.conCita).toBe("Com entrega");
    expect(f.comoFue).toBe("Como correu a entrega?");
    expect(f.citasHoyYManana).toBe("Entregas de hoje e amanhã");
    expect(f.importeConSimbolo).toBe("Valor (Kz)");
    expect(nombresEtapaPt(v).persona.nombre).toBe("É a tua vez");
    expect(vocabularioPt(v).cita.singular).toBe("entrega");
    expect(formasPt(vocabularioPt(v).cita).un).toBe("uma");
    expect(concordarPt(vocabularioPt(v).cita, "marcad", true)).toBe("marcadas");
  });

  it("traduce lo que llega del servidor y deja lo desconocido", () => {
    expect(traducirServidor("Ha vuelto a escribir")).toBe("Voltou a escrever");
    expect(traducirServidor("Entrega reservado: martes 3 nov a las 10:00")).toBe("Entrega marcada: terça 3 nov às 10:00");
    expect(traducirServidor("Sin contestar · 5 min")).toBe("Sem resposta · 5 min");
    expect(traducirServidor("Tienes que entrar con tu contraseña")).toBe("Tens de entrar com a tua palavra-passe");
    expect(traducirServidor("Olá, quero sabão")).toBe("Olá, quero sabão");
  });

  it("las fechas", () => {
    expect(fechaPt("martes 3 nov")).toBe("terça 3 nov");
    expect(fechaPt("Hoy, 10:00")).toBe("Hoje, 10:00");
    expect(fechaPt("mar 3, 10:00")).toBe("ter 3, 10:00");
    expect(fechaPt("3 mar 2025, 10:00")).toBe("3 mar 2025, 10:00");
    expect(fechaPt("viernes 5 dic a las 17:00")).toBe("sexta 5 dez às 17:00");
    expect(fechaPt("mié 2, 21:30")).toBe("qua 2, 21:30");
    expect(fechaPt("lunes 7 dic a las 10:00 o martes 8 dic a las 17:00")).toBe("segunda 7 dez às 10:00 ou terça 8 dez às 17:00");
  });
});
