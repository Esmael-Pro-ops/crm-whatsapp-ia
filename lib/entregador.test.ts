import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  guardarAjustes,
  guardarAudioEntrega,
  guardarEntregador,
  guardarMutaciones,
  leerAudioEntrega,
  leerEntregaDomicilio,
  leerEntregasDomicilio,
  reiniciarBd,
  remarcarEntregaDomicilio,
} from "./bd";
import type { Entrega } from "./entregas";
import { crearLead } from "./negocio";
import { hashClave } from "./sesion";
import { COOKIE_ENTREGADOR, entregadorDeCookie, errorDeCodigoEntregador, firmarSesionEntregador } from "./sesion-entregador";

vi.mock("./configuracion-servidor", () => ({
  configuracionActiva: async () => ({ perfil: { id: "p" }, config: { calendario: { zona: "Africa/Luanda" }, regional: { moneda: "AOA", prefijo: "244" } } }),
}));

const lead = crearLead({ telefono: "244923000000", perfilId: "p", perfilNombre: "E.I Store", nombre: "Ana", origen: "whatsapp", creadoEn: 1 });
const entrega: Entrega = {
  id: "e1", leadId: lead.id, nombre: "Ana", telefono: lead.telefono, producto: "Sabão preto", cantidad: 1, precio: 6000, subtotal: 6000,
  zona: "Lobito", taxa: 3000, total: 9000, dia: "2026-12-07", hora: "15:00", local: "Lobito", localPorConfirmar: false,
  estado: "agendada", motivo: null, pagamento: null, audio: null, creadoEn: 10, actualizadoEn: 10,
};

beforeEach(async () => {
  vi.stubEnv("SESION_SECRETO", "secreto-de-pruebas-0123456789");
  await guardarAjustes({ leadsPrueba: false });
  await reiniciarBd(undefined, { ejemplos: false });
  await guardarMutaciones([{ t: "lead", lead }, { t: "pedido", entrega }]);
});
afterEach(() => vi.unstubAllEnvs());

describe("la sesión del entregador", () => {
  it("el código: de 6 a 32 letras o números", () => {
    expect(errorDeCodigoEntregador("ABC123")).toBeNull();
    expect(errorDeCodigoEntregador("abc 12-3")).toBeNull();
    expect(errorDeCodigoEntregador("ABC")).not.toBeNull();
    expect(errorDeCodigoEntregador("ABC!123")).not.toBeNull();
  });

  it("la cookie vale solo para ese entregador, con su código actual y sin caducar", async () => {
    const e = { id: "x", nombre: "Paulo", hash: await hashClave("PAULO123"), creadoEn: 1 };
    const cookie = firmarSesionEntregador(e, 1000);
    expect(entregadorDeCookie(cookie, [e], 2000)?.nombre).toBe("Paulo");
    expect(entregadorDeCookie(cookie, [], 2000)).toBeNull(); // le quitaron el acceso
    expect(entregadorDeCookie(cookie, [{ ...e, hash: await hashClave("OTRO123") }], 2000)).toBeNull(); // código cambiado
    expect(entregadorDeCookie(cookie, [e], 1000 + 31 * 24 * 3600 * 1000)).toBeNull(); // caducada
    expect(entregadorDeCookie(`${cookie}x`, [e], 2000)).toBeNull(); // manipulada
  });
});

describe("remarcar y audios", () => {
  it("remarcar deja la original «remarcada» y crea otra agendada en el día nuevo", async () => {
    const nueva = await remarcarEntregaDomicilio("e1", "2026-12-09", "Cliente pediu", 50);
    expect(nueva).toMatchObject({ dia: "2026-12-09", estado: "agendada", total: 9000 });
    expect((await leerEntregaDomicilio("e1"))?.estado).toBe("remarcada");
    expect(await leerEntregasDomicilio({ dia: "2026-12-09" })).toHaveLength(1);
    expect(await remarcarEntregaDomicilio("no-existe", "2026-12-09", null)).toBeNull();
  });

  it("guarda y lee el audio", async () => {
    expect(await guardarAudioEntrega("e1", "audio/webm", new Uint8Array([1, 2, 3]), 60)).toBe(true);
    expect(await leerAudioEntrega("e1")).toEqual({ mime: "audio/webm", datos: new Uint8Array([1, 2, 3]) });
    expect((await leerEntregaDomicilio("e1"))?.audio).toBe("60");
    expect(await guardarAudioEntrega("no-existe", "audio/webm", new Uint8Array([1]))).toBe(false);
  });
});

describe("las rutas del entregador", () => {
  async function conCodigo(codigo: string) {
    await guardarEntregador({ id: "x", nombre: "Paulo", hash: await hashClave(codigo), creadoEn: 1 });
  }

  it("sin código no ve nada; con código ve las entregas del día y cierra una", async () => {
    await conCodigo("PAULO123");
    const lista = await import("../app/api/entregador/entregas/route");
    const sesion = await import("../app/api/entregador/sesion/route");
    const una = await import("../app/api/entregador/entregas/[id]/route");

    expect((await lista.GET(new Request("https://x/api/entregador/entregas?dia=2026-12-07"))).status).toBe(401);

    const mal = await sesion.POST(new Request("https://x/api/entregador/sesion", { method: "POST", body: JSON.stringify({ codigo: "ERRADO1" }) }));
    expect(mal.status).toBe(401);
    const bien = await sesion.POST(new Request("https://x/api/entregador/sesion", { method: "POST", body: JSON.stringify({ codigo: "paulo 123" }) }));
    expect(bien.status).toBe(200);
    const cookie = (bien.headers.get("set-cookie") ?? "").split(";")[0];
    expect(cookie.startsWith(`${COOKIE_ENTREGADOR}=`)).toBe(true);

    const r = await lista.GET(new Request("https://x/api/entregador/entregas?dia=2026-12-07", { headers: { cookie } }));
    const cuerpo = (await r.json()) as { entregas: Entrega[]; entregador: string };
    expect(cuerpo.entregador).toBe("Paulo");
    expect(cuerpo.entregas.map((e) => e.id)).toEqual(["e1"]);

    const ctx = { params: Promise.resolve({ id: "e1" }) };
    const patch = (corpo: object) => una.PATCH(new Request("https://x", { method: "PATCH", headers: { cookie }, body: JSON.stringify(corpo) }), ctx);
    expect((await patch({ estado: "entregue" })).status).toBe(400); // falta cómo pagó
    expect((await patch({ estado: "cancelada" })).status).toBe(400); // falta el motivo
    expect((await patch({ estado: "entregue", pagamento: "tpa" })).status).toBe(200);
    expect(await leerEntregaDomicilio("e1")).toMatchObject({ estado: "entregue", pagamento: "tpa" });
  });
});

describe("pagamento dividido nas rotas", () => {
  async function sessao() {
    await guardarEntregador({ id: "x", nombre: "Paulo", hash: await hashClave("PAULO123"), creadoEn: 1 });
    const sesion = await import("../app/api/entregador/sesion/route");
    const bien = await sesion.POST(new Request("https://x/api/entregador/sesion", { method: "POST", body: JSON.stringify({ codigo: "PAULO123" }) }));
    return (bien.headers.get("set-cookie") ?? "").split(";")[0];
  }

  it("entregador marca entregue dividido, soma errada recusa e corrige depois sem mudar o estado", async () => {
    const cookie = await sessao();
    const una = await import("../app/api/entregador/entregas/[id]/route");
    const ctx = { params: Promise.resolve({ id: "e1" }) };
    const patch = (corpo: object) => una.PATCH(new Request("https://x", { method: "PATCH", headers: { cookie }, body: JSON.stringify(corpo) }), ctx);
    // Total 9 000: 4 000 + 4 000 não bate.
    expect((await patch({ estado: "entregue", pagamentos: { dinheiro: 4000, transferencia: 4000 } })).status).toBe(400);
    expect((await leerEntregaDomicilio("e1"))?.estado).toBe("agendada");
    // Negativo também recusa.
    expect((await patch({ estado: "entregue", pagamentos: { dinheiro: 10000, transferencia: -1000 } })).status).toBe(400);
    expect((await patch({ estado: "entregue", pagamentos: { dinheiro: 3000, transferencia: 6000 } })).status).toBe(200);
    expect(await leerEntregaDomicilio("e1")).toMatchObject({ estado: "entregue", pagamentos: { dinheiro: 3000, transferencia: 6000 } });
    // Duplo clique com a mesma repartição não duplica nada.
    expect((await patch({ estado: "entregue", pagamentos: { dinheiro: 3000, transferencia: 6000 } })).status).toBe(200);
    // Correção posterior só do pagamento, pelo entregador.
    expect((await patch({ pagamentos: { transferencia: 5000, dinheiro: 4000 } })).status).toBe(200);
    expect(await leerEntregaDomicilio("e1")).toMatchObject({ estado: "entregue", pagamentos: { transferencia: 5000, dinheiro: 4000 } });
  });

  it("painel marca e corrige o dividido; soma errada recusa sem guardar", async () => {
    const painel = await import("../app/api/entregas/[id]/route");
    const ctx = { params: Promise.resolve({ id: "e1" }) };
    const patch = (corpo: object) => painel.PATCH(new Request("https://x", { method: "PATCH", body: JSON.stringify(corpo) }), ctx);
    expect((await patch({ estado: "entregue", pagamentos: { dinheiro: 3000, transferencia: 3000 } })).status).toBe(400);
    expect((await patch({ estado: "entregue", pagamentos: { dinheiro: 4500, tpa: 4500 } })).status).toBe(200);
    expect(await leerEntregaDomicilio("e1")).toMatchObject({ estado: "entregue", pagamentos: { dinheiro: 4500, tpa: 4500 } });
    expect((await patch({ pagamentos: { dinheiro: 9000 } })).status).toBe(200);
    expect(await leerEntregaDomicilio("e1")).toMatchObject({ pagamento: "dinheiro", pagamentos: { dinheiro: 9000 } });
    // Voltar a método único limpa a repartição.
    expect((await patch({ pagamento: "transferencia" })).status).toBe(200);
    expect(await leerEntregaDomicilio("e1")).toMatchObject({ pagamento: "transferencia", pagamentos: null });
  });
});
