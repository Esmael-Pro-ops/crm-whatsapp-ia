import { describe, expect, it } from "vitest";
import {
  emHorarioAtendimento,
  followupDevido,
  lembreteDevido,
  nomeCliente,
  proximaAbertura,
  respostaLembrete,
  templateAprovada,
  textoFollowup,
  textoLembrete,
} from "./automaticas";
import type { Entrega } from "./entregas";
import type { Lead, Mensaje } from "./tipos";

// Luanda é UTC+1: 09:00 de Luanda = 08:00Z. 2026-12-16 é quarta, 19 sábado, 20 domingo, 21 segunda.
const luanda = (dia: string, hora: string) => Date.parse(`${dia}T${hora}:00+01:00`);

const msg = (de: "cliente" | "agente", texto: string, ts: number, extra: Partial<Mensaje> = {}): Mensaje => ({
  id: `${de}-${ts}`,
  de,
  texto,
  ts,
  ...extra,
});

function lead(extra: Partial<Lead> = {}, mensajes?: Mensaje[]): Lead {
  const cliente = luanda("2026-12-15", "10:00");
  return {
    id: "244900000000:perfil",
    telefono: "244900000000",
    perfilId: "perfil",
    perfilNombre: "E.I Store",
    nombre: "Maria dos Santos",
    origen: "whatsapp",
    estado: "conversacion",
    datos: {},
    mensajes: mensajes ?? [
      msg("cliente", "Quero o Sabão Preto", cliente),
      msg("agente", "O Sabão Preto custa 6.000 Kz, com entrega grátis em Benguela e pagamento na entrega.", cliente + 60_000),
    ],
    creadoEn: cliente,
    actualizadoEn: cliente,
    cambioEstadoEn: cliente,
    huecosOfrecidos: [],
    ...extra,
  };
}

function entrega(extra: Partial<Entrega> = {}): Entrega {
  return {
    id: "ent-1",
    leadId: "244900000000:perfil",
    nombre: "Maria dos Santos",
    telefono: "244900000000",
    producto: "Sabão Preto",
    cantidad: 1,
    precio: 6000,
    subtotal: 6000,
    zona: null,
    taxa: 0,
    total: 6000,
    dia: "2026-12-16",
    hora: "14:00",
    local: "Catumbela, junto ao mercado",
    localPorConfirmar: false,
    estado: "agendada",
    motivo: null,
    pagamento: null,
    audio: null,
    creadoEn: luanda("2026-12-15", "11:00"),
    actualizadoEn: luanda("2026-12-15", "11:00"),
    ...extra,
  };
}

describe("horário de atendimento (Luanda)", () => {
  it("seg–sáb 09:00–17:00; domingo e noite fora", () => {
    expect(emHorarioAtendimento(luanda("2026-12-16", "09:00"))).toBe(true);
    expect(emHorarioAtendimento(luanda("2026-12-19", "16:59"))).toBe(true);
    expect(emHorarioAtendimento(luanda("2026-12-19", "17:00"))).toBe(false);
    expect(emHorarioAtendimento(luanda("2026-12-20", "10:00"))).toBe(false);
    expect(emHorarioAtendimento(luanda("2026-12-16", "08:59"))).toBe(false);
  });

  it("Natal 25 e 26 fechados; abertura seguinte é segunda 28 às 09:00", () => {
    expect(emHorarioAtendimento(luanda("2026-12-24", "10:00"))).toBe(true);
    expect(emHorarioAtendimento(luanda("2026-12-25", "10:00"))).toBe(false);
    expect(emHorarioAtendimento(luanda("2026-12-26", "10:00"))).toBe(false);
    expect(emHorarioAtendimento(luanda("2026-12-28", "10:00"))).toBe(true);
    expect(proximaAbertura(luanda("2026-12-24", "18:00"))).toBe(luanda("2026-12-28", "09:00"));
    expect(proximaAbertura(luanda("2026-12-25", "10:00"))).toBe(luanda("2026-12-28", "09:00"));
  });

  it("a abertura seguinte salta a noite e o domingo", () => {
    expect(proximaAbertura(luanda("2026-12-16", "18:00"))).toBe(luanda("2026-12-17", "09:00"));
    expect(proximaAbertura(luanda("2026-12-19", "18:00"))).toBe(luanda("2026-12-21", "09:00"));
    expect(proximaAbertura(luanda("2026-12-16", "10:00"))).toBe(luanda("2026-12-16", "10:00"));
  });
});

describe("follow-up", () => {
  // Última mensagem do cliente: 15 dez 10:00 → janela fecha 16 dez 10:00; devido às 07:00, mas
  // fora do horário, por isso só às 09:00 da abertura, ainda dentro da janela.
  it("cerca de 3 h antes de fechar a janela, ajustado à abertura", () => {
    expect(followupDevido(lead(), [], luanda("2026-12-16", "08:59"))).toBeNull();
    const devido = followupDevido(lead(), [], luanda("2026-12-16", "09:00"), ["Sabão Preto"]);
    expect(devido?.modo).toBe("livre");
    expect(devido?.produto).toBe("Sabão Preto");
    expect(devido?.chave).toBe(`followup-244900000000:perfil-${luanda("2026-12-15", "10:00")}`);
  });

  it("fora da janela só por template, e só em horário de atendimento", () => {
    expect(followupDevido(lead(), [], luanda("2026-12-16", "10:30"))?.modo).toBe("template");
    expect(followupDevido(lead(), [], luanda("2026-12-16", "20:00"))).toBeNull();
    expect(followupDevido(lead(), [], luanda("2026-12-17", "09:05"))?.modo).toBe("template");
  });

  it("episódio antigo (janela fechada há mais de 3 dias) já não recebe follow-up", () => {
    expect(followupDevido(lead(), [], luanda("2026-12-21", "10:00"))).toBeNull();
  });

  it("não vai a quem está com uma pessoa, pediu para parar, espera resposta ou já fechou", () => {
    const agora = luanda("2026-12-16", "09:30");
    expect(followupDevido(lead({ estado: "persona" }), [], agora)).toBeNull();
    expect(followupDevido(lead({ silenciadoEn: agora }), [], agora)).toBeNull();
    expect(followupDevido(lead({ cierre: "no" }), [], agora)).toBeNull();
    const porResponder = lead({}, [
      msg("agente", "Custa 6.000 Kz.", luanda("2026-12-15", "10:00")),
      msg("cliente", "E a entrega?", luanda("2026-12-15", "10:05")),
    ]);
    expect(followupDevido(porResponder, [], agora)).toBeNull();
  });

  it("não vai a quem tem entrega agendada nem a quem comprou há menos de 7 dias", () => {
    const agora = luanda("2026-12-16", "09:30");
    expect(followupDevido(lead(), [entrega()], agora)).toBeNull();
    expect(followupDevido(lead(), [entrega({ estado: "entregue", actualizadoEn: luanda("2026-12-14", "12:00") })], agora)).toBeNull();
    expect(
      followupDevido(lead(), [entrega({ estado: "entregue", actualizadoEn: luanda("2026-12-01", "12:00") })], agora),
    ).not.toBeNull();
  });

  it("sem proposta nossa (ou proposta manual de Esmael) não há follow-up", () => {
    const agora = luanda("2026-12-16", "09:30");
    const semProposta = lead({}, [
      msg("cliente", "Olá", luanda("2026-12-15", "10:00")),
      msg("agente", "Olá! Como posso ajudar?", luanda("2026-12-15", "10:01")),
    ]);
    expect(followupDevido(semProposta, [], agora)).toBeNull();
    const manual = lead({}, [
      msg("cliente", "Quero o sabão", luanda("2026-12-15", "10:00")),
      msg("agente", "Custa 6.000 Kz.", luanda("2026-12-15", "10:01"), { manual: true }),
    ]);
    expect(followupDevido(manual, [], agora)).toBeNull();
  });

  it("um episódio novo (o cliente respondeu e voltou a parar) tem chave nova", () => {
    const outro = lead({}, [
      msg("cliente", "Quero o Sabão Preto", luanda("2026-12-15", "10:00")),
      msg("agente", "Custa 6.000 Kz.", luanda("2026-12-15", "10:01")),
      msg("cliente", "Vou pensar", luanda("2026-12-15", "12:00")),
      msg("agente", "Sem problema, o total é 6.000 Kz com entrega grátis.", luanda("2026-12-15", "12:01")),
    ]);
    const devido = followupDevido(outro, [], luanda("2026-12-16", "09:30"));
    expect(devido?.chave).toBe(`followup-244900000000:perfil-${luanda("2026-12-15", "12:00")}`);
  });

  it("texto curto em português, sem desconto inventado", () => {
    expect(textoFollowup("Maria", "Sabão Preto")).toContain("falávamos de Sabão Preto: ainda tens interesse?");
    expect(textoFollowup("Maria", "Sabão Preto")).not.toMatch(/desconto|%/);
    expect(textoFollowup("", null)).toContain("continuamos por aqui sobre o teu pedido");
  });
});

describe("follow-up no Natal", () => {
  it("não dispara 25/26; vai na abertura de segunda 28 dentro das regras", () => {
    const l = lead({}, [
      msg("cliente", "Quero o Sabão Preto", luanda("2026-12-24", "10:00")),
      msg("agente", "O Sabão Preto custa 6.000 Kz, com entrega grátis em Benguela e pagamento na entrega.", luanda("2026-12-24", "10:01")),
    ]);
    expect(followupDevido(l, [], luanda("2026-12-25", "10:00"), ["Sabão Preto"])).toBeNull();
    expect(followupDevido(l, [], luanda("2026-12-26", "10:00"), ["Sabão Preto"])).toBeNull();
    expect(followupDevido(l, [], luanda("2026-12-28", "09:05"), ["Sabão Preto"])).not.toBeNull();
  });
});

describe("lembrete de entrega", () => {
  it("cerca de 2 h antes da hora marcada, dentro da janela em texto livre", () => {
    const l = lead({}, [msg("cliente", "Confirmo a morada", luanda("2026-12-16", "08:00"))]);
    expect(lembreteDevido(entrega(), l, luanda("2026-12-16", "11:59"))).toBeNull();
    expect(lembreteDevido(entrega(), l, luanda("2026-12-16", "12:00"))?.modo).toBe("livre");
    expect(lembreteDevido(entrega(), l, luanda("2026-12-16", "14:00"))).toBeNull(); // já é a hora
  });

  it("fora da janela de 24 h só por template", () => {
    // Última mensagem do cliente há mais de 24 h.
    expect(lembreteDevido(entrega(), lead(), luanda("2026-12-16", "12:30"))?.modo).toBe("template");
  });

  it("marcada com menos de 2 h: logo que possível, sem ser depois da hora", () => {
    const e = entrega({ hora: "15:00", creadoEn: luanda("2026-12-16", "14:10") });
    const l = lead({}, [msg("cliente", "Pode ser às 15h", luanda("2026-12-16", "14:05"))]);
    expect(lembreteDevido(e, l, luanda("2026-12-16", "14:09"))).toBeNull();
    expect(lembreteDevido(e, l, luanda("2026-12-16", "14:11"))?.modo).toBe("livre");
    expect(lembreteDevido(e, l, luanda("2026-12-16", "15:00"))).toBeNull();
  });

  it("entrega cedo: nunca antes das 09:00", () => {
    const e = entrega({ hora: "10:00" });
    const l = lead({}, [msg("cliente", "Olá", luanda("2026-12-15", "16:00"))]);
    expect(lembreteDevido(e, l, luanda("2026-12-16", "08:30"))).toBeNull();
    expect(lembreteDevido(e, l, luanda("2026-12-16", "09:00"))).not.toBeNull();
  });

  it("sem hora: manhã do dia (09:00) e nunca depois das 17:00", () => {
    const e = entrega({ hora: "" });
    const l = lead({}, [msg("cliente", "Olá", luanda("2026-12-15", "16:00"))]);
    expect(lembreteDevido(e, l, luanda("2026-12-16", "08:59"))).toBeNull();
    expect(lembreteDevido(e, l, luanda("2026-12-16", "09:00"))).not.toBeNull();
    expect(lembreteDevido(e, l, luanda("2026-12-16", "17:00"))).toBeNull();
  });

  it("não vai a quem pediu para parar, nem a entregas que já não estão agendadas", () => {
    const agora = luanda("2026-12-16", "12:30");
    expect(lembreteDevido(entrega(), lead({ silenciadoEn: agora }), agora)).toBeNull();
    expect(lembreteDevido(entrega({ estado: "cancelada" }), lead(), agora)).toBeNull();
    expect(lembreteDevido(entrega({ estado: "entregue" }), lead(), agora)).toBeNull();
  });

  it("Natal: lembrete não dispara dia 25/26, nem para entrega antiga marcada nesses dias; dia 28 normal", () => {
    const l = lead({}, [msg("cliente", "Confirmo", luanda("2026-12-24", "10:00"))]);
    const e25 = entrega({ dia: "2026-12-25", hora: "14:00", creadoEn: luanda("2026-12-23", "10:00") });
    const e26 = entrega({ dia: "2026-12-26", hora: "14:00", creadoEn: luanda("2026-12-23", "10:00") });
    expect(lembreteDevido(e25, l, luanda("2026-12-25", "12:30"))).toBeNull();
    expect(lembreteDevido(e26, l, luanda("2026-12-26", "12:30"))).toBeNull();
    const e28 = entrega({ dia: "2026-12-28", hora: "14:00", creadoEn: luanda("2026-12-23", "10:00") });
    expect(lembreteDevido(e28, l, luanda("2026-12-28", "12:30"))).not.toBeNull();
  });

  it("texto confirma produto, local, valor e pede «confirmas?»", () => {
    const texto = textoLembrete(entrega(), "Maria", "6.000 Kz");
    expect(texto).toContain("hoje às 14:00");
    expect(texto).toContain("1× Sabão Preto");
    expect(texto).toContain("em Catumbela, junto ao mercado");
    expect(texto).toContain("valor a pagar na entrega 6.000 Kz");
    expect(texto).toContain("Confirmas?");
    expect(textoLembrete(entrega({ hora: "", localPorConfirmar: true, local: "" }), "", "6.000 Kz")).toContain("local por confirmar");
  });
});

describe("resposta ao lembrete", () => {
  it("confirmações claras em português", () => {
    for (const t of ["Sim", "confirmado", "Confirmo", "Está confirmado", "ok", "Pode vir", "Sim, confirmo!", "👍"]) {
      expect(respostaLembrete(t), t).toBe("confirmada");
    }
  });

  it("remarcar, cancelar ou outra coisa passa a pessoa", () => {
    for (const t of ["Não posso hoje", "Sim, mas pode ser amanhã?", "Quero remarcar", "Cancela por favor", "Quanto é mesmo?", ""]) {
      expect(respostaLembrete(t), t).toBe("outra");
    }
  });

  it("nome do cliente: primeiro nome, sem telefone mascarado", () => {
    expect(nomeCliente("Maria dos Santos")).toBe("Maria");
    expect(nomeCliente("+244 9•• ••• 123")).toBe("");
    expect(nomeCliente("")).toBe("");
  });
});

describe("template aprovada na Meta", () => {
  it("só nome + idioma exatos contam como aprovada", () => {
    const aprovadas = [{ nombre: "retomar_conversa", idioma: "pt_PT" }];
    expect(templateAprovada(aprovadas, "retomar_conversa", "pt_PT")).toBe(true);
    expect(templateAprovada(aprovadas, "lembrete_entrega", "pt_PT")).toBe(false);
    expect(templateAprovada(aprovadas, "retomar_conversa", "es_ES")).toBe(false);
    expect(templateAprovada([], "retomar_conversa", "pt_PT")).toBe(false);
  });
});
