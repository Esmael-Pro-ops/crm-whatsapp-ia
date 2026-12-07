import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./configuracion-servidor", () => ({
  configuracionActiva: async () => ({ perfil: { id: "p", nombre: "E.I Store" }, config: { calendario: { zona: "Africa/Luanda" }, regional: { moneda: "AOA", prefijo: "244" } } }),
}));
const recibidos: string[] = [];
vi.mock("./buzon", () => ({
  buzon: { tomarControl: vi.fn(), recibir: async (e: { telefono: string; contactoTelemovel?: boolean }) => (recibidos.push(e.contactoTelemovel ? `${e.telefono} (contacto)` : e.telefono), true) },
}));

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

  it("el webhook marca al contacto del móvil que no es cliente (se pregunta antes de contestar); a los clientes, no", async () => {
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
    expect(recibidos).toEqual(["244911111111 (contacto)", "244923000002", "244933333333"]);
    await new Promise((r) => setTimeout(r, 30));
    expect((await leerCoexistencia()).numeroNegocio).toBe("244900000000");

    recibidos.length = 0;
    await guardarIgnorarContactos(false);
    await enviar("244911111111");
    expect(recibidos).toEqual(["244911111111"]);
  });
});

describe("/webhook/<secreto> (Dualhook)", () => {
  const cuerpoDe = (de: string, phoneId: string) =>
    JSON.stringify({
      entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: phoneId }, messages: [{ id: `wamid.s${de}${phoneId}`, from: de, timestamp: "300", type: "text", text: { body: "Olá" } }] } }] }],
    });

  it("sin firma, con el secreto; solo lo de tu número; secreto malo = 404", async () => {
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "111");
    const { secretoDelWebhook, renovarSecreto } = await import("./coexistencia");
    const ruta = await import("../app/webhook/[secreto]/route");
    const secreto = await secretoDelWebhook();
    expect(secreto.length).toBeGreaterThanOrEqual(40);
    expect(await secretoDelWebhook()).toBe(secreto);
    const ctx = (s: string) => ({ params: Promise.resolve({ secreto: s }) });

    const ok = await ruta.POST(new Request(`https://x/webhook/${secreto}`, { method: "POST", body: cuerpoDe("244944444444", "111") }), ctx(secreto));
    expect(ok.status).toBe(200);
    await ruta.POST(new Request(`https://x/webhook/${secreto}`, { method: "POST", body: cuerpoDe("244955555555", "999") }), ctx(secreto));
    expect(recibidos).toEqual(["244944444444"]);

    const malo = await ruta.POST(new Request("https://x/webhook/x", { method: "POST", body: cuerpoDe("244966666666", "111") }), ctx("a".repeat(43)));
    expect(malo.status).toBe(404);

    const verif = await ruta.GET(new Request(`https://x/webhook/${secreto}?hub.mode=subscribe&hub.verify_token=${secreto}&hub.challenge=42`), ctx(secreto));
    expect(await verif.text()).toBe("42");
    expect((await ruta.GET(new Request(`https://x/webhook/${secreto}?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=42`), ctx(secreto))).status).toBe(404);

    const nuevo = await renovarSecreto();
    expect(nuevo).not.toBe(secreto);
    expect((await ruta.POST(new Request("https://x", { method: "POST", body: cuerpoDe("244977777777", "111") }), ctx(secreto))).status).toBe(404);
  });
});
