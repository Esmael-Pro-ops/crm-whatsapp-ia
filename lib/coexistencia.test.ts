import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./configuracion-servidor", () => ({
  configuracionActiva: async () => ({ perfil: { id: "p", nombre: "E.I Store" }, config: { calendario: { zona: "Africa/Luanda" }, regional: { moneda: "AOA", prefijo: "244" } } }),
}));
const recibidos: string[] = [];
vi.mock("./buzon", () => ({ buzon: { tomarControl: vi.fn(), recibir: async (e: { telefono: string }) => (recibidos.push(e.telefono), true) } }));

import { aplicarContactosTelemovel, guardarAjustes, guardarIgnorarContactos, guardarMutaciones, leerCoexistencia, leerLead, reiniciarBd } from "./bd";
import { cambiosDeContactos, MOTIVO_TELEMOVEL, procesarEco, textoDeEco } from "./coexistencia";
import { crearLead } from "./negocio";

const lead = crearLead({ telefono: "244923000002", perfilId: "p", perfilNombre: "E.I Store", nombre: "Ana", origen: "whatsapp", creadoEn: 1 });

beforeEach(async () => {
  recibidos.length = 0;
  await guardarAjustes({ leadsPrueba: false });
  await reiniciarBd(undefined, { ejemplos: false });
  await guardarMutaciones([{ t: "lead", lead }, { t: "estado", leadId: lead.id, estado: "conversacion", ts: 2 }]);
});
afterEach(() => vi.unstubAllEnvs());

describe("ecos del móvil", () => {
  it("el texto de cada tipo; editar y borrar no son mensajes", () => {
    expect(textoDeEco({ type: "text", text: { body: "Olá" } })).toBe("Olá");
    expect(textoDeEco({ type: "image", image: { caption: "o produto" } })).toBe("(foto) o produto");
    expect(textoDeEco({ type: "revoke" })).toBeNull();
    expect(textoDeEco({ type: "edit" })).toBeNull();
  });

  it("de un cliente del CRM: se guarda como mensaje tuyo y el asistente deja de contestarle", async () => {
    expect(await procesarEco({ to: "244923000002", id: "wamid.eco1", timestamp: "100", type: "text", text: { body: "Já te ligo" } })).toBe("guardado");
    const l = await leerLead(lead.id);
    expect(l?.estado).toBe("persona");
    expect(l?.motivoPersona).toBe(MOTIVO_TELEMOVEL);
    expect(l?.mensajes.at(-1)).toMatchObject({ id: "wamid.eco1", de: "agente", manual: true, texto: "Já te ligo" });
    expect(await procesarEco({ to: "244923000002", id: "wamid.eco1", timestamp: "100", type: "text", text: { body: "Já te ligo" } })).toBe("ignorado");
  });

  it("de alguien que no está en el CRM (família, amigos): no se guarda", async () => {
    expect(await procesarEco({ to: "244911111111", id: "wamid.eco2", type: "text", text: { body: "Olá mãe" } })).toBe("ignorado");
    expect(await leerLead("244911111111:p")).toBeUndefined();
  });
});

describe("contactos del móvil", () => {
  it("altas y bajas", () => {
    expect(
      cambiosDeContactos([
        { type: "contact", action: "add", contact: { full_name: "Mãe", phone_number: "+244 911 111 111" } },
        { type: "contact", action: "remove", contact: { phone_number: "244922222222" } },
        { type: "contact", action: "add", contact: { phone_number: "12" } },
      ]),
    ).toEqual([
      { telefono: "244911111111", nombre: "Mãe", quitar: false },
      { telefono: "244922222222", nombre: null, quitar: true },
    ]);
  });

  it("el webhook no guarda ni contesta a un contacto del móvil que no es cliente; a los clientes, sí", async () => {
    vi.stubEnv("META_APP_SECRET", "secreto");
    await aplicarContactosTelemovel([{ telefono: "244911111111", nombre: "Mãe", quitar: false }, { telefono: "244923000002", nombre: "Ana", quitar: false }]);
    await guardarIgnorarContactos(true);
    const { POST } = await import("../app/webhook/route");
    const enviar = (de: string) => {
      const cuerpo = JSON.stringify({
        entry: [{ changes: [{ field: "messages", value: { metadata: { display_phone_number: "244900000000" }, messages: [{ id: `wamid.${de}`, from: de, timestamp: "200", type: "text", text: { body: "Olá" } }] } }] }],
      });
      const firma = `sha256=${createHmac("sha256", "secreto").update(cuerpo).digest("hex")}`;
      return POST(new Request("https://x/webhook", { method: "POST", body: cuerpo, headers: { "x-hub-signature-256": firma } }));
    };
    await enviar("244911111111");
    await enviar("244923000002");
    await enviar("244933333333");
    expect(recibidos).toEqual(["244923000002", "244933333333"]);
    await new Promise((r) => setTimeout(r, 30));
    expect((await leerCoexistencia()).numeroNegocio).toBe("244900000000");

    recibidos.length = 0;
    await guardarIgnorarContactos(false);
    await enviar("244911111111");
    expect(recibidos).toEqual(["244911111111"]);
  });
});
