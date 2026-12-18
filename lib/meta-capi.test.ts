import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Entrega } from "./entregas";
import { cuerpoCompraMeta, enviarCompraMeta, telefonoParaMeta } from "./meta-capi";

const entrega: Entrega = {
  id: "e1", leadId: "244923000000:p", nombre: "Ana", telefono: "+244 923 000 000", producto: "Sabão preto",
  cantidad: 2, precio: 6000, subtotal: 12000, zona: "Benguela", taxa: 0, total: 12000, dia: "2026-12-12",
  hora: "15:00", local: "Benguela", localPorConfirmar: false, estado: "entregue", motivo: null,
  pagamento: "dinheiro", audio: null, creadoEn: 1, actualizadoEn: 2,
};

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const ENTORNO = {
  META_DATASET_ID: "1730681771949453",
  META_CAPI_ACCESS_TOKEN: "token-de-prueba",
  WHATSAPP_BUSINESS_ACCOUNT_ID: "987654321",
};

describe("cuerpoCompraMeta", () => {
  it("con ctwa_clid va por business_messaging, sin hashear el clic y con el teléfono hasheado", () => {
    const cuerpo = cuerpoCompraMeta(entrega, { tipo: "anuncio", plataforma: "Meta", anuncioId: "120", ctwaClid: "ARclic123" }, 1_800_000_000_000, ENTORNO);
    const evento = cuerpo.data[0] as Record<string, any>;
    expect(evento).toMatchObject({
      event_name: "Purchase",
      event_time: 1_800_000_000,
      event_id: "compra-e1",
      action_source: "business_messaging",
      messaging_channel: "whatsapp",
    });
    expect(evento.user_data.ctwa_clid).toBe("ARclic123");
    expect(evento.user_data.whatsapp_business_account_id).toBe("987654321");
    expect(evento.user_data.page_id).toBeUndefined();
    expect(evento.user_data.ph).toEqual([sha("244923000000")]);
    expect(evento.custom_data).toMatchObject({ currency: "AOA", value: 12000, content_name: "Sabão preto", num_items: 2, order_id: "e1" });
    expect(evento.custom_data.contents).toEqual([{ id: "Sabão preto", quantity: 2, item_price: 6000 }]);
    expect(cuerpo.test_event_code).toBeUndefined();
  });

  it("com adicional, contents e num_items levam todos os produtos", () => {
    const multi = {
      ...entrega, cantidad: 3, subtotal: 19000, total: 19000,
      itens: [
        { producto: "Sabão preto", cantidad: 2, precio: 6000 },
        { producto: "Sabão mulato", cantidad: 1, precio: 7000 },
      ],
    };
    const evento = cuerpoCompraMeta(multi, undefined, 1000, ENTORNO).data[0] as Record<string, any>;
    expect(evento.custom_data).toMatchObject({ value: 19000, content_name: "Sabão preto + Sabão mulato", num_items: 3 });
    expect(evento.custom_data.contents).toEqual([
      { id: "Sabão preto", quantity: 2, item_price: 6000 },
      { id: "Sabão mulato", quantity: 1, item_price: 7000 },
    ]);
  });

  it("sin ctwa_clid pero con página usa page_id; sin ninguno, va como chat", () => {
    const conPagina = cuerpoCompraMeta(entrega, undefined, 1000, { ...ENTORNO, META_PAGE_ID: "994215407113135" });
    expect(conPagina.data[0]).toMatchObject({ action_source: "business_messaging", messaging_channel: "whatsapp" });
    expect((conPagina.data[0] as Record<string, any>).user_data.page_id).toBe("994215407113135");

    const sinNada = cuerpoCompraMeta(entrega, undefined, 1000, {});
    expect(sinNada.data[0]).toMatchObject({ action_source: "chat" });
    expect((sinNada.data[0] as Record<string, any>).messaging_channel).toBeUndefined();
  });

  it("el código de prueba solo va si está en el entorno", () => {
    const cuerpo = cuerpoCompraMeta(entrega, undefined, 1000, { ...ENTORNO, META_CAPI_TEST_EVENT_CODE: "TEST12345" });
    expect(cuerpo.test_event_code).toBe("TEST12345");
  });

  it("el teléfono queda en dígitos con prefijo de país", () => {
    expect(telefonoParaMeta("+244 923-000-000")).toBe("244923000000");
  });

  it("un móvil de Angola sin prefijo (9 dígitos empezando por 9) lleva el 244 delante", () => {
    expect(telefonoParaMeta("923 000 000")).toBe("244923000000");
    expect(telefonoParaMeta("954007069")).toBe("244954007069");
    // Ya con prefijo, intacto; y lo que no es un móvil angoleño de 9 dígitos, también.
    expect(telefonoParaMeta("244923000000")).toBe("244923000000");
    expect(telefonoParaMeta("+351 912 345 678")).toBe("351912345678");
    expect(telefonoParaMeta("223000000")).toBe("223000000");
    expect(telefonoParaMeta("92300000")).toBe("92300000");
  });

  it("la compra de un cliente manual sin prefijo hashea el número con 244", () => {
    const manual = { ...entrega, telefono: "923 000 000" };
    const cuerpo = cuerpoCompraMeta(manual, undefined, 1000, ENTORNO);
    expect((cuerpo.data[0] as Record<string, any>).user_data.ph).toEqual([sha("244923000000")]);
  });
});

describe("enviarCompraMeta", () => {
  it("sin dataset o sin token no envía nada y lo dice", async () => {
    const pedir = vi.fn();
    const r = await enviarCompraMeta(entrega, undefined, 1000, { entorno: {}, pedir: pedir as never });
    expect(r.estado).toBe("omitido");
    expect(r.detalle).toContain("META_DATASET_ID");
    expect(pedir).not.toHaveBeenCalled();
  });

  it("envía al dataset con el token en la cabecera, nunca en la dirección", async () => {
    const pedir = vi.fn(async () => new Response(JSON.stringify({ events_received: 1, fbtrace_id: "abc" }), { status: 200 }));
    const r = await enviarCompraMeta(entrega, { tipo: "anuncio", ctwaClid: "ARclic123" }, 1_800_000_000_000, {
      entorno: ENTORNO,
      pedir: pedir as never,
    });
    expect(r).toEqual({ estado: "enviado", detalle: "events_received=1 fbtrace=abc" });
    const [url, init] = pedir.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.facebook.com/v26.0/1730681771949453/events");
    expect(url).not.toContain("token-de-prueba");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token-de-prueba");
    expect(String(init.body)).not.toContain("923000000");
  });

  it("un rechazo de Meta se devuelve como fallido, sin lanzar", async () => {
    const pedir = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: "Invalid parameter", code: 100 } }), { status: 400 }),
    );
    const r = await enviarCompraMeta(entrega, undefined, 1000, { entorno: ENTORNO, pedir: pedir as never });
    expect(r.estado).toBe("fallido");
    expect(r.detalle).toContain("código 100");
  });

  it("sin red tampoco lanza", async () => {
    const pedir = vi.fn(async () => {
      throw new Error("fetch failed");
    });
    const r = await enviarCompraMeta(entrega, undefined, 1000, { entorno: ENTORNO, pedir: pedir as never });
    expect(r).toEqual({ estado: "fallido", detalle: "fetch failed" });
  });
});
