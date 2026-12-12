import { beforeEach, describe, expect, it, vi } from "vitest";

const enviados: { endpoint: string; cuerpo: { titulo: string; cuerpo: string; url: string } }[] = [];
let fallo: number | null = null;
vi.mock("web-push", () => ({
  default: {
    generateVAPIDKeys: () => ({ publicKey: "PUB", privateKey: "PRIV" }),
    sendNotification: async (s: { endpoint: string }, cuerpo: string) => {
      if (fallo) throw Object.assign(new Error("x"), { statusCode: fallo });
      enviados.push({ endpoint: s.endpoint, cuerpo: JSON.parse(cuerpo) });
    },
  },
}));
vi.mock("./configuracion-servidor", () => ({
  configuracionActiva: async () => ({ perfil: { id: "p" }, config: { calendario: { zona: "Africa/Luanda" }, regional: { moneda: "AOA", prefijo: "244" } } }),
}));

import { guardarAjustes, guardarEntregador, guardarMutaciones, guardarSuscripcionPush, leerSuscripcionesPush, reiniciarBd } from "./bd";
import type { Entrega } from "./entregas";
import { crearLead } from "./negocio";
import { arrancarAvisosPush, clavePublicaPush, enviarPush, resumoDaManha, suscripcionDeCuerpo } from "./push";

const sub = (n: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: { p256dh: "k", auth: "a" } });
const lead = crearLead({ telefono: "244923000001", perfilId: "p", perfilNombre: "E.I Store", nombre: "Ana", origen: "whatsapp", creadoEn: 1 });
const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Luanda" });
const entrega: Entrega = {
  id: "p1", leadId: lead.id, nombre: "Ana", telefono: lead.telefono, producto: "Sabão preto", cantidad: 1, precio: 6000, subtotal: 6000,
  zona: null, taxa: 0, total: 6000, dia: hoje, hora: "10:00", local: "", localPorConfirmar: true, estado: "agendada",
  motivo: null, pagamento: null, audio: null, creadoEn: 5, actualizadoEn: 5,
};
const esperar = () => new Promise((r) => setTimeout(r, 50));

beforeEach(async () => {
  enviados.length = 0;
  fallo = null;
  await guardarAjustes({ leadsPrueba: false });
  await reiniciarBd(undefined, { ejemplos: false });
  for (const s of await leerSuscripcionesPush()) await (await import("./bd")).borrarSuscripcionPush(s.endpoint);
  await guardarEntregador({ id: "ent1", nombre: "Paulo", hash: "h", creadoEn: 1 });
  await guardarSuscripcionPush({ endpoint: sub("equipo").endpoint, destino: "equipo", entregadorId: null, datos: sub("equipo") });
  await guardarSuscripcionPush({ endpoint: sub("paulo").endpoint, destino: "entregador", entregadorId: "ent1", datos: sub("paulo") });
});

describe("suscripcionDeCuerpo", () => {
  it("solo servicios de avisos conocidos", () => {
    expect(suscripcionDeCuerpo(sub("x"))).not.toBeNull();
    expect(suscripcionDeCuerpo({ ...sub("x"), endpoint: "https://web.push.apple.com/abc" })).not.toBeNull();
    expect(suscripcionDeCuerpo({ ...sub("x"), endpoint: "https://127.0.0.1/abc" })).toBeNull();
    expect(suscripcionDeCuerpo({ ...sub("x"), endpoint: "http://fcm.googleapis.com/x" })).toBeNull();
    expect(suscripcionDeCuerpo({ endpoint: sub("x").endpoint })).toBeNull();
  });
});

describe("enviar", () => {
  it("crea las claves una vez y envía al destino justo", async () => {
    expect(await clavePublicaPush()).toBe("PUB");
    expect(await enviarPush({ a: "equipo" }, { titulo: "t", cuerpo: "c", url: "/" })).toBe(1);
    expect(await enviarPush({ a: "entregador", id: "otro" }, { titulo: "t", cuerpo: "c", url: "/" })).toBe(0);
    expect(enviados.map((e) => e.endpoint)).toEqual([sub("equipo").endpoint]);
  });

  it("borra la suscripción caducada", async () => {
    fallo = 410;
    await enviarPush({ a: "equipo" }, { titulo: "t", cuerpo: "c", url: "/" });
    expect((await leerSuscripcionesPush("equipo")).length).toBe(0);
  });
});

describe("al guardar", () => {
  it("cliente nuevo, entrega nueva (equipo y entregador) y local por confirmar", async () => {
    arrancarAvisosPush();
    await guardarMutaciones([{ t: "lead", lead }]);
    await esperar();
    expect(enviados.map((e) => e.cuerpo.titulo)).toEqual(["Novo em conversa: Ana"]);
    enviados.length = 0;
    await guardarMutaciones([{ t: "lead", lead }]); // ya existe: nada
    await guardarMutaciones([{ t: "pedido", entrega }]);
    await esperar();
    const titulos = enviados.map((e) => `${e.endpoint.split("/").pop()}:${e.cuerpo.titulo}`).sort();
    expect(titulos).toEqual(["equipo:Local por confirmar: Ana", "equipo:Nova entrega: Ana", "paulo:Nova entrega para hoje"]);
  });

  it("«precisa de ti» con el motivo", async () => {
    arrancarAvisosPush();
    await guardarMutaciones([{ t: "lead", lead }]);
    await esperar();
    enviados.length = 0;
    await guardarMutaciones([{ t: "estado", leadId: lead.id, estado: "persona", ts: 9, motivo: "Quer desconto" }]);
    await esperar();
    expect(enviados.map((e) => e.cuerpo)).toMatchObject([{ titulo: "Precisa de ti: Ana", cuerpo: "Quer desconto" }]);
  });
});

describe("resumo da manhã", () => {
  it("una vez al día, desde las 8:00", async () => {
    await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega }]);
    await esperar();
    enviados.length = 0;
    const manha = new Date(`${hoje}T09:00:00+01:00`);
    expect(await resumoDaManha(new Date(`${hoje}T06:00:00+01:00`))).toBe(false);
    expect(await resumoDaManha(manha)).toBe(true);
    await esperar();
    expect(await resumoDaManha(manha)).toBe(false);
    expect(enviados.map((e) => e.cuerpo.titulo).sort()).toEqual(["Hoje tens 1 entrega", "Hoje: 1 entrega"]);
  });
});
