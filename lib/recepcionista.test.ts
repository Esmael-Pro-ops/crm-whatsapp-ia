import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  atualizarChamadaRecepcionista,
  guardarAjustes,
  guardarCatalogoEntregas,
  lerChamadasRecepcionista,
  leerEntregasDomicilio,
  reclamarChamadaRecepcionista,
  reiniciarBd,
} from "./bd";
import { CATALOGO_POR_DEFECTO } from "./entregas";
import {
  assinarWebhookParaTeste,
  assinaturaWebhookValida,
  criarGestorSideband,
  executarFerramentaRecepcionista,
  processarWebhookRecepcionista,
  type DependenciasRecepcionista,
} from "./recepcionista";

// Configuração simulada: recepcionista e tetos mudam por teste via `estado`.
const estado = vi.hoisted(() => ({ activa: false, minutosMes: 100, minutosChamada: 5 }));
vi.mock("./configuracion-servidor", () => ({
  configuracionActiva: async () => ({
    perfil: { id: "eistore", nombre: "E.I Store" },
    config: {
      regional: { prefijo: "244" },
      calendario: { zona: "Africa/Luanda" },
      negocio: { nombre: "E.I Store" },
      sistema: { recepcionista: { ...estado } },
    },
  }),
}));
vi.mock("./push", () => ({ avisarPush: vi.fn() }));

// Sábado 5 dez 2026, 11:00 em Luanda.
const AGORA = new Date("2026-12-05T10:00:00Z");
const SEGREDO = "whsec_" + Buffer.from("segredo-de-teste-recepcionista").toString("base64");

function corpoWebhook(sessaoId: string): string {
  return JSON.stringify({
    object: "event",
    id: `evt_${sessaoId}`,
    type: "live.transport.incoming",
    created_at: Math.floor(AGORA.getTime() / 1000),
    data: {
      type: "sip",
      session_id: sessaoId,
      sip_headers: [
        { name: "From", value: "sip:+244923000000@sip.example.com" },
        { name: "To", value: "sip:+244900000000@sip.example.com" },
      ],
    },
  });
}

function cabecalhos(corpo: string, id = "wh_teste") {
  const ts = Math.floor(AGORA.getTime() / 1000);
  return { id, timestamp: String(ts), assinatura: assinarWebhookParaTeste(corpo, id, ts, SEGREDO) };
}

function deps(avisos: string[] = []): DependenciasRecepcionista & { pedidos: { caminho: string; corpo: unknown }[]; sidebands: string[] } {
  const pedidos: { caminho: string; corpo: unknown }[] = [];
  const sidebands: string[] = [];
  return {
    pedidos,
    sidebands,
    agora: () => AGORA,
    pedirOpenAI: async (caminho, corpo) => {
      pedidos.push({ caminho, corpo });
      return { ok: true, status: 200 };
    },
    ligarSideband: (sessaoId) => sidebands.push(sessaoId),
    avisar: (titulo) => avisos.push(titulo),
  };
}

beforeEach(async () => {
  estado.activa = false;
  estado.minutosMes = 100;
  estado.minutosChamada = 5;
  process.env.RECEPCIONISTA_WEBHOOK_SECRET = SEGREDO;
  process.env.RECEPCIONISTA_OPENAI_API_KEY = "chave-de-teste";
  await guardarAjustes({ leadsPrueba: false });
  await reiniciarBd(undefined, { ejemplos: false });
  await guardarCatalogoEntregas(CATALOGO_POR_DEFECTO);
});

describe("assinatura do webhook", () => {
  it("aceita a assinatura certa e recusa a errada ou velha", () => {
    const corpo = corpoWebhook("live_assinatura");
    const c = cabecalhos(corpo);
    expect(assinaturaWebhookValida(corpo, c, SEGREDO, Math.floor(AGORA.getTime() / 1000))).toBe(true);
    expect(assinaturaWebhookValida(corpo + " ", c, SEGREDO, Math.floor(AGORA.getTime() / 1000))).toBe(false);
    expect(assinaturaWebhookValida(corpo, c, SEGREDO, Math.floor(AGORA.getTime() / 1000) + 3600)).toBe(false);
    expect(assinaturaWebhookValida(corpo, { ...c, assinatura: "v1,AAAA" }, SEGREDO, Math.floor(AGORA.getTime() / 1000))).toBe(false);
  });

  it("assinatura inválida devolve 401 e não regista chamada", async () => {
    const corpo = corpoWebhook("live_invalida");
    const d = deps();
    const r = await processarWebhookRecepcionista(corpo, { id: "wh_x", timestamp: "1", assinatura: "v1,AAAA" }, d);
    expect(r).toEqual({ status: 401, decisao: "invalida" });
    expect(d.pedidos).toHaveLength(0);
    expect(await lerChamadasRecepcionista()).toHaveLength(0);
  });
});

describe("decisão aceitar/recusar", () => {
  it("desligada recusa com 486, sem sideband nem custo de voz", async () => {
    const corpo = corpoWebhook("live_desligada");
    const d = deps();
    const r = await processarWebhookRecepcionista(corpo, cabecalhos(corpo), d);
    expect(r).toEqual({ status: 200, decisao: "recusada" });
    expect(d.pedidos).toEqual([{ caminho: "/v1/live/sessions/live_desligada/reject", corpo: { status_code: 486 } }]);
    expect(d.sidebands).toHaveLength(0);
    const [chamada] = await lerChamadasRecepcionista();
    expect(chamada).toMatchObject({ estado: "recusada", chamador: "244923000000" });
  });

  it("ligada aceita com gpt-live-1.1, ferramentas e sideband; webhook repetido não duplica", async () => {
    estado.activa = true;
    const corpo = corpoWebhook("live_aceite");
    const d = deps();
    const r = await processarWebhookRecepcionista(corpo, cabecalhos(corpo), d);
    expect(r).toEqual({ status: 200, decisao: "aceite" });
    expect(d.pedidos).toHaveLength(1);
    expect(d.pedidos[0].caminho).toBe("/v1/live/sessions/live_aceite/accept");
    const sessao = (d.pedidos[0].corpo as { session: Record<string, unknown> }).session;
    expect(sessao.model).toBe("gpt-live-1.1");
    expect(String(sessao.instructions)).toContain("Sabão preto");
    const delegacao = sessao.delegation as { type: string; responses: { tools: { name: string }[] } };
    expect(delegacao.type).toBe("responses");
    expect(delegacao.responses.tools.map((t) => t.name)).toEqual(["calcular_entrega", "agendar_entrega", "passar_a_pessoa"]);
    expect(d.sidebands).toEqual(["live_aceite"]);

    const repetido = await processarWebhookRecepcionista(corpo, cabecalhos(corpo, "wh_outro"), d);
    expect(repetido).toEqual({ status: 200, decisao: "repetida" });
    expect(d.pedidos).toHaveLength(1);
    expect(await lerChamadasRecepcionista()).toHaveLength(1);
  });

  it("teto de minutos atingido recusa e avisa uma só vez no mês", async () => {
    estado.activa = true;
    estado.minutosMes = 10;
    await reclamarChamadaRecepcionista("live_antiga", "244923000000", AGORA.getTime() - 86_400_000);
    await atualizarChamadaRecepcionista("live_antiga", { estado: "terminada", duracaoSeg: 600, terminadoEm: AGORA.getTime() - 86_400_000 });
    const avisos: string[] = [];
    const d = deps(avisos);
    const corpo1 = corpoWebhook("live_teto1");
    expect(await processarWebhookRecepcionista(corpo1, cabecalhos(corpo1), d)).toEqual({ status: 200, decisao: "recusada" });
    const corpo2 = corpoWebhook("live_teto2");
    expect(await processarWebhookRecepcionista(corpo2, cabecalhos(corpo2), d)).toEqual({ status: 200, decisao: "recusada" });
    expect(avisos).toEqual(["Recepcionista: teto de minutos atingido"]);
    expect(d.sidebands).toHaveLength(0);
  });
});

describe("ferramentas", () => {
  beforeEach(async () => {
    await reclamarChamadaRecepcionista("live_ferramentas", "244923000000", AGORA.getTime());
    await atualizarChamadaRecepcionista("live_ferramentas", { estado: "em_curso" });
  });

  const pedidoValido = {
    nome: "Maria",
    telefone: "244923000000",
    produto: "Sabão preto",
    quantidade: 2,
    local: "Lobito, perto do mercado",
    dia: "2026-12-07",
    hora: "15:00",
    confirmado: true,
    aceitou_taxa: true,
  };

  it("sem confirmação em voz não marca; com confirmação cria a entrega com a taxa do código", async () => {
    const semConfirmar = await executarFerramentaRecepcionista("live_ferramentas", "agendar_entrega", { ...pedidoValido, confirmado: false }, deps());
    expect(semConfirmar.ok).toBe(false);
    expect(await leerEntregasDomicilio({ dia: "2026-12-07" })).toHaveLength(0);

    const r = await executarFerramentaRecepcionista("live_ferramentas", "agendar_entrega", pedidoValido, deps());
    expect(r).toMatchObject({ ok: true, total: 15000, taxa: 3000 });
    const entregas = await leerEntregasDomicilio({ dia: "2026-12-07" });
    expect(entregas).toHaveLength(1);
    expect(entregas[0]).toMatchObject({ nombre: "Maria", telefono: "244923000000", total: 15000, zona: "Lobito" });

    // Repetir a ferramenta na mesma chamada não cria segunda entrega.
    const outra = await executarFerramentaRecepcionista("live_ferramentas", "agendar_entrega", pedidoValido, deps());
    expect(outra).toMatchObject({ ok: true, ja_marcada: true });
    expect(await leerEntregasDomicilio({ dia: "2026-12-07" })).toHaveLength(1);
  });

  it("local desconhecido não inventa taxa: passa a pessoa e avisa", async () => {
    const avisos: string[] = [];
    const r = await executarFerramentaRecepcionista(
      "live_ferramentas",
      "agendar_entrega",
      { ...pedidoValido, local: "Bairro Novo Desconhecido" },
      deps(avisos),
    );
    expect(r).toMatchObject({ ok: true, passou_a_pessoa: true });
    expect(await leerEntregasDomicilio({ dia: "2026-12-07" })).toHaveLength(0);
    const [chamada] = await lerChamadasRecepcionista();
    expect(chamada.estado).toBe("passou_a_pessoa");
    expect(avisos).toEqual(["Recepcionista: ligar de volta"]);
  });

  it("hora já passada recusa e propõe a próxima hora válida", async () => {
    const r = await executarFerramentaRecepcionista(
      "live_ferramentas",
      "agendar_entrega",
      { ...pedidoValido, dia: "2026-12-05", hora: "10:00", local: "Benguela" },
      deps(),
    );
    expect(r.ok).toBe(false);
    expect(String(r.motivo)).toContain("12:00");
    expect(await leerEntregasDomicilio({ dia: "2026-12-05" })).toHaveLength(0);
  });

  it("passar_a_pessoa regista motivo/resumo e avisa uma vez", async () => {
    const avisos: string[] = [];
    const d = deps(avisos);
    const r = await executarFerramentaRecepcionista("live_ferramentas", "passar_a_pessoa", { motivo: "Regateio", resumo: "Quer desconto" }, d);
    expect(r).toMatchObject({ ok: true, passou_a_pessoa: true });
    await executarFerramentaRecepcionista("live_ferramentas", "passar_a_pessoa", { motivo: "Regateio", resumo: "Quer desconto" }, d);
    expect(avisos).toEqual(["Recepcionista: ligar de volta"]);
    const [chamada] = await lerChamadasRecepcionista();
    expect(chamada).toMatchObject({ estado: "passou_a_pessoa", motivo: "Regateio", resumo: "Quer desconto" });
  });
});

describe("sideband", () => {
  it("executa a ferramenta uma vez, devolve o resultado e fecha com duração/transcrição", async () => {
    await reclamarChamadaRecepcionista("live_sideband", "244923000000", AGORA.getTime());
    await atualizarChamadaRecepcionista("live_sideband", { estado: "em_curso" });
    const enviados: Record<string, unknown>[] = [];
    const gestor = criarGestorSideband("live_sideband", (e) => enviados.push(e), deps());
    const eventoFerramenta = {
      type: "response.event",
      event: {
        type: "response.output_item.done",
        item: {
          type: "function_call",
          call_id: "call_1",
          name: "calcular_entrega",
          arguments: JSON.stringify({ produto: "Sabão preto", quantidade: 1, local: "Catumbela" }),
        },
      },
    };
    await gestor.tratar({ type: "session.input_transcript.delta", delta: "Quero um sabão" });
    await gestor.tratar(eventoFerramenta);
    await gestor.tratar(eventoFerramenta); // replay: não executa outra vez
    expect(enviados.map((e) => e.type)).toEqual(["response.item.create", "response.create"]);
    const item = enviados[0].item as { call_id: string; output: string };
    expect(item.call_id).toBe("call_1");
    expect(JSON.parse(item.output)).toMatchObject({ ok: true, taxa: 1000, total: 7000 });

    await gestor.tratar({ type: "session.usage.updated", usage: { seconds: 95 } });
    await gestor.tratar({ type: "session.closed", reason: "remote_hangup", usage: { seconds: 100 } });
    const [chamada] = await lerChamadasRecepcionista();
    expect(chamada.estado).toBe("terminada");
    expect(chamada.duracaoSeg).toBe(100);
    expect(chamada.transcricao).toContain("Quero um sabão");
  });
});
