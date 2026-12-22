import { describe, expect, it } from "vitest";
import { decidirRespostaAoDevolver, pedidoPendente, revalidarReprocesso } from "./devolver-assistente";
import type { Lead, Mensaje } from "./tipos";

const AGORA = 1_800_000_000_000;
const HORA = 3_600_000;
const FRASE_PASE = "Entendido, vou passar a conversa a alguém da equipa.";

let n = 0;
function msg(de: Mensaje["de"], texto: string, extra: Partial<Mensaje> = {}): Mensaje {
  n++;
  return { id: `m${n}`, de, texto, ts: AGORA - HORA + n * 60_000, ...extra };
}

function lead(mensajes: Mensaje[], extra: Partial<Lead> = {}): Pick<Lead, "mensajes" | "estado" | "silenciadoEn" | "ejemplo"> {
  return { mensajes, estado: "persona", ...extra };
}

const ctx = (extra: Partial<Parameters<typeof decidirRespostaAoDevolver>[1]> = {}) => ({
  agora: AGORA,
  assistenteActivo: true,
  frasePase: FRASE_PASE,
  estadosEntregas: [] as string[],
  ...extra,
});

describe("pedidoPendente", () => {
  it("inclui o pedido antes da frase de passagem e o que veio depois", () => {
    const mensajes = [
      msg("cliente", "Olá, quero o sabão preto"),
      msg("agente", "Custa 6.000 Kz, entrega grátis em Benguela."),
      msg("cliente", "Têm também o óleo mupeque?"),
      msg("agente", FRASE_PASE),
      msg("cliente", "E o clareador dental?"),
    ];
    expect(pedidoPendente(mensajes, FRASE_PASE).map((m) => m.texto)).toEqual(["Têm também o óleo mupeque?", "E o clareador dental?"]);
  });

  it("a frase de local desconhecido também não resolve o pendente", () => {
    const mensajes = [
      msg("cliente", "Entregam na Catumbela?"),
      msg("agente", "Obrigado. Vou confirmar se fazemos entrega nesse local e já te respondo por aqui."),
    ];
    expect(pedidoPendente(mensajes, FRASE_PASE)).toHaveLength(1);
  });

  it("resposta manual da equipa resolve: sem pendente depois dela", () => {
    const mensajes = [
      msg("cliente", "Têm óleo mupeque?"),
      msg("agente", FRASE_PASE),
      msg("agente", "Sim, temos. Queres que entregue hoje?", { manual: true }),
    ];
    expect(pedidoPendente(mensajes, FRASE_PASE)).toEqual([]);
  });

  it("resposta normal do assistente resolve; template não", () => {
    const respondido = [msg("cliente", "Preço?"), msg("agente", "6.000 Kz.")];
    expect(pedidoPendente(respondido, FRASE_PASE)).toEqual([]);
    const comTemplate = [msg("cliente", "Preço?"), msg("agente", "Olá! Ainda queres?", { plantilla: true })];
    expect(pedidoPendente(comTemplate, FRASE_PASE)).toHaveLength(1);
  });
});

describe("decidirRespostaAoDevolver", () => {
  const comPendente = () => lead([msg("cliente", "Têm óleo mupeque?"), msg("agente", FRASE_PASE)]);

  it("responde já ao pendente dentro da janela de 24 h", () => {
    const d = decidirRespostaAoDevolver(comPendente(), ctx());
    expect(d.responder).toBe(true);
    expect(d.pendentes).toHaveLength(1);
  });

  it("fora da janela de 24 h não envia texto livre, só religa", () => {
    const velho = lead([{ id: "v1", de: "cliente", texto: "Têm óleo?", ts: AGORA - 25 * HORA }]);
    const d = decidirRespostaAoDevolver(velho, ctx());
    expect(d).toMatchObject({ responder: false, motivo: "fora-da-janela" });
  });

  it("resposta manual entretanto bloqueia", () => {
    const tratado = lead([
      msg("cliente", "Têm óleo mupeque?"),
      msg("agente", FRASE_PASE),
      msg("agente", "Sim, temos.", { manual: true }),
    ]);
    expect(decidirRespostaAoDevolver(tratado, ctx())).toMatchObject({ responder: false, motivo: "sem-pendente" });
  });

  it("entrega registada bloqueia (agendada, entregue ou cancelada)", () => {
    for (const estado of ["agendada", "em_rota", "entregue", "cancelada"]) {
      expect(decidirRespostaAoDevolver(comPendente(), ctx({ estadosEntregas: [estado] }))).toMatchObject({
        responder: false,
        motivo: "entrega-registada",
      });
    }
  });

  it("assistente desligado, silenciado ou spam não responde", () => {
    expect(decidirRespostaAoDevolver(comPendente(), ctx({ assistenteActivo: false })).motivo).toBe("assistente-desligado");
    expect(decidirRespostaAoDevolver(lead(comPendente().mensajes, { silenciadoEn: AGORA }), ctx()).motivo).toBe("silenciado-ou-spam");
    expect(decidirRespostaAoDevolver(lead(comPendente().mensajes, { estado: "spam" }), ctx()).motivo).toBe("silenciado-ou-spam");
  });
});

describe("revalidarReprocesso", () => {
  function cenario() {
    const pedido = msg("cliente", "Têm óleo mupeque?");
    const passagem = msg("agente", FRASE_PASE);
    return { pedido, mensagens: [pedido, passagem] };
  }

  it("válido quando nada mudou entretanto", () => {
    const { pedido, mensagens } = cenario();
    expect(revalidarReprocesso(lead(mensagens, { estado: "conversacion" }), [pedido.id], ctx())).toBe(true);
  });

  it("resposta manual entretanto cancela", () => {
    const { pedido, mensagens } = cenario();
    const comManual = [...mensagens, msg("agente", "Sim, temos.", { manual: true })];
    expect(revalidarReprocesso(lead(comManual, { estado: "conversacion" }), [pedido.id], ctx())).toBe(false);
  });

  it("cliente escreveu outra vez cancela (o lote novo responde)", () => {
    const { pedido, mensagens } = cenario();
    const comNova = [...mensagens, msg("cliente", "Então?")];
    expect(revalidarReprocesso(lead(comNova, { estado: "conversacion" }), [pedido.id], ctx())).toBe(false);
  });

  it("assistente já respondeu por outro lote cancela", () => {
    const { pedido, mensagens } = cenario();
    const comResposta = [...mensagens, msg("agente", "Sim, temos óleo mupeque.")];
    expect(revalidarReprocesso(lead(comResposta, { estado: "conversacion" }), [pedido.id], ctx())).toBe(false);
  });

  it("voltou a pessoa, janela fechou ou apareceu entrega: cancela", () => {
    const { pedido, mensagens } = cenario();
    expect(revalidarReprocesso(lead(mensagens, { estado: "persona" }), [pedido.id], ctx())).toBe(false);
    expect(revalidarReprocesso(lead(mensagens, { estado: "conversacion" }), [pedido.id], ctx({ agora: AGORA + 25 * HORA }))).toBe(false);
    expect(revalidarReprocesso(lead(mensagens, { estado: "conversacion" }), [pedido.id], ctx({ estadosEntregas: ["agendada"] }))).toBe(false);
  });
});
