import { generateText, Output } from "ai";
import { z } from "zod";
import { fechaEn, sumarDias } from "./agenda";
import { guardarCatalogoEntregas, guardarMutaciones, leadsAtendidosPorPessoaDesde, leadsComMensagensDesde, leerCatalogoEntregasActivo, leerLead, leerPedidoActivo, leerUltimaEntregaFechada, marcarAnalise, ultimaAnalise } from "./bd";
import { comZonaAprendida, extrairLocalAprendido } from "./aprender-local";
import { configuracionActiva } from "./configuracion-servidor";
import { calcularEntrega, type CatalogoEntregas, diaFechado, type Entrega, horaValida, nomeDoDia, resumoItens, revisarDia } from "./entregas";
import { MOTIVO_CONTACTO } from "./contacto-telemovel";
import { log, logError } from "./log";
import { esEjemplo } from "./negocio";
import { hayClaveIA, modeloDeIA } from "./proveedor-ia";
import type { Lead, Mutacion } from "./tipos";

// Lee una conversación (la lleve el asistente, el dueño desde el móvil o el panel, o quien sea) y, si en
// ella se ha acordado, cancelado o cambiado una entrega, lo apunta en Entregas sin que nadie lo teclee.
// El modelo solo dice lo que ve; el código valida producto, día y hora y decide qué se guarda. Solo con
// certeza «alta». Lo ya mirado no se vuelve a mirar (analise_entregas.ultimo_ts).

const MODELO_ANALISE = "claude-haiku-5-5";
const MENSAGENS = 40;
/** Tras el último mensaje, lo que se espera antes de mirar la conversación: así ya está entera. */
export const ESPERA_ANALISE_MS = 3 * 60_000;

const DECISAO = z.object({
  acao: z.enum(["nada", "agendar", "remarcar", "cancelar"]),
  certeza: z.enum(["alta", "media", "baixa"]),
  produto: z.string().nullable(),
  quantidade: z.number().int().nullable(),
  dia: z.string().nullable().describe("AAAA-MM-DD"),
  hora: z.string().nullable().describe("HH:MM, ou null se não combinaram hora"),
  local: z.string().nullable(),
  motivo: z.string().nullable().describe("Em poucas palavras, porquê"),
});
export type DecisaoAnalise = z.infer<typeof DECISAO>;

export interface ResultadoAnalise {
  leadId: string;
  feito: "nada" | "agendada" | "remarcada" | "cancelada" | "sem-mudancas" | "ignorada";
  detalhe?: string;
}

function hora(ts: number, zona: string): string {
  return new Intl.DateTimeFormat("pt-PT", { timeZone: zona, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(ts);
}

function transcricao(lead: Lead, zona: string): string {
  return lead.mensajes
    .slice(-MENSAGENS)
    .map((m) => `[${hora(m.ts, zona)}] ${m.de === "cliente" ? "Cliente" : m.manual ? "Loja (pessoa)" : "Loja (assistente)"}: ${(m.descricao ? `${m.texto} [foto: ${m.descricao}]` : m.texto).replace(/\s+/g, " ").slice(0, 600)}`)
    .join("\n");
}

function instrucoes(cat: CatalogoEntregas, pedido: Entrega | null, hoy: string, fechada?: Entrega | null): string {
  const dias = Array.from({ length: 8 }, (_, i) => {
    const d = sumarDias(hoy, i);
    return `${i === 0 ? "hoje" : i === 1 ? "amanhã" : nomeDoDia(d)} (${nomeDoDia(d)}) = ${d}${diaFechado(d) ? " (loja fechada pelo Natal: sem entregas)" : ""}`;
  });
  return [
    "Analisas uma conversa de WhatsApp de uma loja que vende com entrega e pagamento na entrega.",
    "Diz só o que a conversa mostra sobre a entrega deste cliente. Não inventes nada.",
    "",
    "Ações:",
    "- agendar: o cliente e a loja combinaram claramente uma entrega (pelo menos o produto e o dia) e ainda não há entrega marcada.",
    "- remarcar: já há entrega marcada e combinaram outro dia, outra hora, outro local ou outra quantidade. Também é remarcar quando a loja (pessoa ou assistente) e o cliente CONFIRMAM o local e/ou a hora de uma entrega que estava com o local por confirmar ou sem hora, mesmo que dia, produto e quantidade não mudem: uma confirmação clara do local/hora atualiza a entrega existente, não é «nada». Devolve o local e a hora confirmados nos campos local/hora.",
    "- cancelar: já há entrega marcada e o cliente desistiu ou cancelou de forma clara.",
    "- nada: tudo o resto (só perguntas, ainda a negociar, a entrega marcada já está certa e completa, conversa que não é sobre comprar). Se a entrega marcada está com o local por confirmar ou sem hora e a conversa confirma esse local/hora, não é «nada»: é remarcar.",
    "certeza «alta» só quando não há dúvida nenhuma. Se a loja ainda não confirmou, ou o cliente disse «talvez», «vou ver», é «media» ou «baixa».",
    "Converte «amanhã», «sábado», etc. para AAAA-MM-DD com esta lista: " + dias.join("; ") + ".",
    "A hora em HH:MM (24 h). Se não combinaram hora, hora = null. Se não disseram o local, local = null.",
    "",
    `Produtos: ${cat.productos.map((p) => `${p.nombre} (${p.precio})`).join(", ")}.`,
    `Zonas de entrega: ${cat.zonas.map((z) => z.nombre).join(", ")}.`,
    pedido
      ? `Entrega já marcada: ${resumoItens(pedido)}, dia ${pedido.dia}${pedido.hora ? ` às ${pedido.hora}` : " (hora por confirmar)"}, ${pedido.localPorConfirmar ? `local por confirmar${pedido.local ? ` (disseram: ${pedido.local})` : ""}` : pedido.local}.`
      : "Este cliente não tem nenhuma entrega marcada.",
    ...(!pedido && fechada
      ? [`A última entrega deste cliente já acabou: ficou «${fechada.estado}» (${resumoItens(fechada)}, dia ${fechada.dia}${fechada.hora ? ` às ${fechada.hora}` : ""}). Esse acordo antigo NÃO se volta a agendar ao reler a conversa. Só é «agendar» se o cliente pedir uma entrega nova de forma clara depois disso; uma conversa antiga sobre aquela entrega, ou um «obrigado», é «nada».`]
      : []),
  ].join("\n");
}

/** Lo que el código hace con la decisión del modelo. Exportado para las pruebas. */
export function aplicarDecisao(d: DecisaoAnalise, lead: Lead, pedido: Entrega | null, cat: CatalogoEntregas, hoy: string, ts: number): { mutaciones: Mutacion[]; resultado: ResultadoAnalise } {
  const nada = (detalhe?: string) => ({ mutaciones: [], resultado: { leadId: lead.id, feito: "nada" as const, ...(detalhe ? { detalhe } : {}) } });
  if (d.acao === "nada" || d.certeza !== "alta") return nada(d.acao === "nada" ? undefined : `certeza ${d.certeza}`);
  const atividade = (texto: string): Mutacion => ({ t: "actividad", leadId: lead.id, id: `analise-${lead.id}-${ts}`, texto, ts });

  if (d.acao === "cancelar") {
    if (!pedido) return nada("não há entrega para cancelar");
    const motivo = d.motivo?.trim() || "Cancelada na conversa";
    return {
      mutaciones: [{ t: "pedidoCancelar", leadId: lead.id, ts, motivo }, atividade(`Entrega cancelada automaticamente (análise da conversa): ${motivo}`)],
      resultado: { leadId: lead.id, feito: "cancelada", detalhe: motivo },
    };
  }

  // agendar o remarcar: lo que falte se toma de la entrega que ya hay.
  const produto = d.produto?.trim() || pedido?.producto || "";
  const quantidade = d.quantidade && d.quantidade > 0 ? d.quantidade : (pedido?.cantidad ?? 1);
  const dia = (d.dia ?? pedido?.dia ?? "").trim();
  const h = (d.hora ?? (d.dia && d.dia !== pedido?.dia ? "" : (pedido?.hora ?? ""))).trim();
  const local = (d.local ?? pedido?.local ?? "").trim();
  if (!dia || revisarDia(dia, hoy)) return nada("dia inválido ou passado");
  // Natal (só 25): a análise nunca agenda nem remarca para dia fechado. Confirmar local/hora de
  // uma entrega antiga já marcada para esse dia não a move: fica como está, decide o dono.
  if (diaFechado(dia) && dia !== pedido?.dia) return nada("loja fechada pelo Natal (só dia 25)");
  if (!horaValida(h)) return nada("hora inválida");
  // Un sitio que no está en la tabla no impide apuntarla: queda con el local por confirmar.
  let r = calcularEntrega({ producto: produto, cantidad: quantidade, local: local || undefined }, cat);
  if (!r.ok && (r.motivo === "zona_desconocida" || r.motivo === "sin_entrega")) r = calcularEntrega({ producto: produto, cantidad: quantidade }, cat);
  if (!r.ok) return nada(r.motivo === "producto_desconocido" ? `produto desconhecido: ${produto}` : "quantidade inválida");

  const nova: Entrega = {
    id: pedido?.id ?? `${lead.id}:${ts}`,
    leadId: lead.id,
    nombre: lead.nombre,
    telefono: lead.telefono,
    producto: r.producto,
    cantidad: r.cantidad,
    precio: r.precio,
    subtotal: r.subtotal,
    zona: r.zona,
    taxa: r.taxa,
    total: r.total,
    dia,
    hora: h,
    local,
    localPorConfirmar: r.localPorConfirmar,
    estado: "agendada",
    motivo: null,
    pagamento: null,
    audio: null,
    creadoEn: pedido?.creadoEn ?? ts,
    actualizadoEn: ts,
  };
  // Sem mudanças só se está tudo igual, incluindo o local confirmado e a taxa/total recalculados:
  // confirmar o local de uma entrega «por confirmar» muda localPorConfirmar/zona/taxa/total e guarda-se.
  if (
    pedido &&
    pedido.producto === nova.producto &&
    pedido.cantidad === nova.cantidad &&
    pedido.dia === nova.dia &&
    pedido.hora === nova.hora &&
    pedido.local === nova.local &&
    pedido.localPorConfirmar === nova.localPorConfirmar &&
    (pedido.zona ?? null) === (nova.zona ?? null) &&
    pedido.taxa === nova.taxa &&
    pedido.total === nova.total
  ) {
    return { mutaciones: [], resultado: { leadId: lead.id, feito: "sem-mudancas" } };
  }
  const feito = pedido ? "remarcada" : "agendada";
  const resumo = `${nova.cantidad}× ${nova.producto}, ${nova.dia}${nova.hora ? ` às ${nova.hora}` : ""}${nova.local ? `, ${nova.local}` : ", local por confirmar"}`;
  return {
    mutaciones: [{ t: "pedido", entrega: nova, origem: "analise" }, atividade(`Entrega ${feito} automaticamente (análise da conversa): ${resumo}`)],
    resultado: { leadId: lead.id, feito, detalhe: resumo },
  };
}

/** Mira una conversación. Con `forcar`, aunque no haya mensajes nuevos desde la última vez. */
export async function analisarConversa(leadId: string, o: { forcar?: boolean; decidir?: (sistema: string, conversa: string) => Promise<DecisaoAnalise> } = {}): Promise<ResultadoAnalise> {
  const lead = await leerLead(leadId);
  if (!lead || esEjemplo(lead) || lead.mensajes.length === 0) return { leadId, feito: "ignorada" };
  // Un contacto del móvil a la espera de que el dueño decida: aún no es un cliente, salvo que el dueño ya le haya escrito.
  if (lead.motivoPersona === MOTIVO_CONTACTO && !lead.mensajes.some((m) => m.manual)) return { leadId, feito: "ignorada", detalhe: "contacto do telemóvel" };
  let cat = await leerCatalogoEntregasActivo();
  if (!cat) return { leadId, feito: "ignorada", detalhe: "entregas desligadas" };
  // Aprender locais com o dono (lib/aprender-local.ts): determinístico, sem modelo, e antes das
  // portas de «sem mensagens novas»/«sem chave» — uma confirmação manual com taxa/grátis regista
  // o local na tabela de zonas e a IA passa a conhecê-lo. Relê o catálogo fresco antes de gravar
  // para não pisar uma edição feita entretanto na aba Zonas.
  const aprendido = extrairLocalAprendido(lead, cat);
  if (aprendido) {
    const fresco = (await leerCatalogoEntregasActivo()) ?? cat;
    const novo = comZonaAprendida(fresco, aprendido);
    if (novo) {
      await guardarCatalogoEntregas(novo);
      cat = novo;
      const tsAprendido = Date.now();
      await guardarMutaciones([
        { t: "actividad", leadId, id: `zona-aprendida-${leadId}-${tsAprendido}`, texto: `Local aprendido da conversa: ${aprendido.nombre} (${aprendido.taxa === 0 ? "entrega grátis" : `taxa ${aprendido.taxa}`}). Ficou na aba Zonas.`, ts: tsAprendido },
      ]);
      log(`${lead.nombre}: local aprendido «${aprendido.nombre}» (taxa ${aprendido.taxa})`);
    }
  }
  const ultimo = Math.max(...lead.mensajes.map((m) => m.ts));
  if (!o.forcar && (await ultimaAnalise(leadId)) >= ultimo) return { leadId, feito: "ignorada", detalhe: "sem mensagens novas" };
  if (!o.decidir && !hayClaveIA()) return { leadId, feito: "ignorada", detalhe: "sem chave da IA" };

  const { config } = await configuracionActiva();
  const zona = config.calendario.zona;
  const hoy = fechaEn(new Date(), zona).fecha;
  const pedido = await leerPedidoActivo(leadId);
  const fechada = pedido ? null : await leerUltimaEntregaFechada(leadId);
  const sistema = instrucoes(cat, pedido, hoy, fechada);
  const conversa = transcricao(lead, zona);
  const decidir =
    o.decidir ??
    (async (s: string, c: string) => {
      const r = await generateText({ model: modeloDeIA(MODELO_ANALISE), system: s, prompt: c, output: Output.object({ schema: DECISAO }), maxRetries: 1 });
      return r.output as DecisaoAnalise;
    });
  const decisao = await decidir(sistema, conversa);
  const ts = Date.now();
  const { mutaciones, resultado } = aplicarDecisao(decisao, lead, pedido, cat, hoy, ts);
  if (mutaciones.length) await guardarMutaciones(mutaciones);
  await marcarAnalise(leadId, ultimo, ts);
  if (resultado.feito !== "nada" && resultado.feito !== "sem-mudancas") log(`${lead.nombre}: entrega ${resultado.feito} pela análise da conversa (${resultado.detalhe ?? ""})`);
  return resultado;
}

// ---- Cuándo se mira: unos minutos después del último mensaje de una conversación ----

const g = globalThis as unknown as { __crmAnalise?: Map<string, ReturnType<typeof setTimeout>> };
const pendentes = (g.__crmAnalise ??= new Map());

/** Cada mensaje nuevo (del cliente o de la loja) aplaza el análisis de esa conversación. */
export function programarAnalise(leadId: string, espera = ESPERA_ANALISE_MS): void {
  if (process.env.BD_LOCAL) return;
  clearTimeout(pendentes.get(leadId));
  const t = setTimeout(() => {
    pendentes.delete(leadId);
    void analisarConversa(leadId).catch((e) => logError("na análise das entregas", e));
  }, espera);
  t.unref?.();
  pendentes.set(leadId, t);
}

/** Las conversaciones con mensajes de los últimos `dias`, de una en una. */
export async function analisarRecentes(dias: number): Promise<ResultadoAnalise[]> {
  const ids = await leadsComMensagensDesde(Date.now() - dias * 86_400_000);
  const resultados: ResultadoAnalise[] = [];
  for (const id of ids) {
    try {
      resultados.push(await analisarConversa(id));
    } catch (e) {
      logError("na análise das entregas", e);
      resultados.push({ leadId: id, feito: "ignorada", detalhe: "erro" });
    }
  }
  return resultados;
}

// ---- Revisión automática: por si un aviso se perdió (reinicio del servidor) o la conversación es anterior ----

export const REVISAO_CADA_MS = 20 * 60_000;
const gr = globalThis as unknown as { __crmRevisao?: ReturnType<typeof setInterval>; __crmRevisaoACorrer?: boolean };

/**
 * Mira las conversaciones que lleva una persona (tú, por el WhatsApp o el CRM) con mensajes de los
 * últimos `dias`. Las que no tienen nada nuevo desde la última vez no gastan IA.
 */
export async function revisarConversasDaLoja(dias: number, analisar: (id: string) => Promise<ResultadoAnalise> = (id) => analisarConversa(id)): Promise<ResultadoAnalise[]> {
  if (gr.__crmRevisaoACorrer) return [];
  gr.__crmRevisaoACorrer = true;
  try {
    const ids = await leadsAtendidosPorPessoaDesde(Date.now() - dias * 86_400_000);
    const resultados: ResultadoAnalise[] = [];
    for (const id of ids) {
      if (pendentes.has(id)) continue; // ya tiene un análisis programado
      try {
        resultados.push(await analisar(id));
      } catch (e) {
        logError("na revisão automática das entregas", e);
      }
    }
    return resultados;
  } finally {
    gr.__crmRevisaoACorrer = false;
  }
}

/** Al arrancar mira los últimos 7 días; después, cada 20 minutos, los últimos 3. */
export function programarRevisaoAutomatica(): void {
  if (process.env.BD_LOCAL || gr.__crmRevisao) return;
  const correr = (dias: number) => () => {
    if (!hayClaveIA()) return;
    void revisarConversasDaLoja(dias).catch((e) => logError("na revisão automática das entregas", e));
  };
  setTimeout(correr(7), 2 * 60_000).unref?.();
  gr.__crmRevisao = setInterval(correr(3), REVISAO_CADA_MS);
  gr.__crmRevisao.unref?.();
}
