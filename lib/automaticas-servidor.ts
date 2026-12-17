// O agendador das mensagens automáticas (follow-up e lembrete de entrega): corre no servidor a
// cada 5 minutos, reclama cada chave na base de dados antes de enviar (idempotente em
// restart/retry) e regista o envio no histórico do cliente. Fora da janela de 24 h só sai com a
// template aprovada na Meta; sem aprovação (ou sem conseguir ler a lista) não reclama nem queima
// tentativas: espera e volta a tentar no ciclo seguinte.
//
// Correções da auditoria de 2026-12-17: os lembretes vão antes dos follow-ups e o estado real
// (interruptores, lead, entregas) é relido imediatamente antes de cada envio — se o cliente
// respondeu, pediu para parar, cancelou/remarcou, o interruptor desligou ou a hora passou,
// não envia. Se o WhatsApp aceitou mas o registo falhou, marca «enviado» na mesma para o retry
// não duplicar a mensagem ao cliente.

import { fechaEn, sumarDias } from "./agenda";
import {
  followupDevido,
  ZONA_LUANDA,
  lembreteDevido,
  nomeCliente,
  templateAprovada,
  textoFollowup,
  textoLembrete,
} from "./automaticas";
import {
  guardarMutaciones,
  leerBd,
  leerCatalogoEntregasActivo,
  leerEntregasDomicilio,
  leerLead,
  libertarMensagemAutomatica,
  reclamarMensagemAutomatica,
  registarResultadoAutomatica,
} from "./bd";
import { parametroSeguro } from "./configuracion";
import { configuracionActiva } from "./configuracion-servidor";
import type { Entrega } from "./entregas";
import { log, logError } from "./log";
import type { PlantillaAprobada } from "./api-tipos";
import { plantillasAprobadasOuErro } from "./meta";
import { PLANTILLA_LEMBRETE, PLANTILLA_RETOMAR, rellenar } from "./plantillas";
import { formatoImporte } from "./regional";
import type { Lead, Mutacion } from "./tipos";
import { enviarPlantillaConVariables, enviarTexto } from "./whatsapp";

const CICLO_MS = 5 * 60_000;
/** «Falhado» volta a tentar passado isto, até 3 tentativas. «Não enviado» não queima tentativas. */
const REPETIR_APOS_MS = 30 * 60_000;

interface Envio {
  chave: string;
  tipo: "followup" | "lembrete";
  lead: Lead;
  entregaId?: string;
  modo: "livre" | "template";
  texto: string;
  template: { nombre: string; idioma: string; variables: string[]; textoAprovado: string };
  atividade: string;
}

interface Candidato {
  tipo: "followup" | "lembrete";
  leadId: string;
  entregaId?: string;
}

export interface ResultadoCiclo {
  followups: number;
  lembretes: number;
  naoEnviados: number;
}

/**
 * Constrói o envio a partir do estado relido agora, ou null se já não é devido: interruptor
 * desligado, assistente em pausa, cliente respondeu/opt-out/com pessoa, entrega cancelada/
 * remarcada/entregue ou hora já passada. É a revalidação imediatamente antes de enviar.
 */
async function envioAtual(c: Candidato, produtos: string[]): Promise<Envio | null> {
  const agora = Date.now();
  const { perfil, config } = await configuracionActiva();
  const interruptores = config.sistema.automaticas;
  if (!config.sistema.asistente.activo) return null;
  if (c.tipo === "followup" && !interruptores.followup) return null;
  if (c.tipo === "lembrete" && !interruptores.lembrete) return null;

  const lead = await leerLead(c.leadId);
  if (!lead) return null;
  const entregas = await leerEntregasDomicilio({ leadId: c.leadId });
  const negocio = parametroSeguro(config.negocio.nombre) || perfil.nombre;
  const nome = nomeCliente(lead.nombre);

  if (c.tipo === "followup") {
    const devido = followupDevido(lead, entregas, agora, produtos);
    if (!devido) return null;
    return {
      chave: devido.chave,
      tipo: "followup",
      lead,
      modo: devido.modo,
      texto: textoFollowup(nome, devido.produto),
      template: {
        nombre: PLANTILLA_RETOMAR.nombre,
        idioma: PLANTILLA_RETOMAR.idioma,
        variables: [nome || "cliente", negocio],
        textoAprovado: PLANTILLA_RETOMAR.texto,
      },
      atividade: "Follow-up automático enviado",
    };
  }

  const entrega = entregas.find((e) => e.id === c.entregaId);
  if (!entrega || entrega.estado !== "agendada") return null;
  const devido = lembreteDevido(entrega, lead, agora);
  if (!devido || agora >= devido.limite) return null;
  const valor = formatoImporte(entrega.total, config.regional.moneda);
  return {
    chave: devido.chave,
    tipo: "lembrete",
    lead,
    entregaId: entrega.id,
    modo: devido.modo,
    texto: textoLembrete(entrega, nome, valor),
    template: {
      nombre: PLANTILLA_LEMBRETE.nombre,
      idioma: PLANTILLA_LEMBRETE.idioma,
      variables: [nome || "cliente", `${entrega.cantidad}× ${entrega.producto}`, entrega.hora ? `às ${entrega.hora}` : "em hora a combinar", valor],
      textoAprovado: PLANTILLA_LEMBRETE.texto,
    },
    atividade: "Lembrete de entrega enviado",
  };
}

/** Um ciclo: lembretes e follow-ups devidos agora, lembretes primeiro. Com o assistente em pausa não sai nada. */
export async function correrMensagensAutomaticas(agora = Date.now()): Promise<ResultadoCiclo> {
  const resultado: ResultadoCiclo = { followups: 0, lembretes: 0, naoEnviados: 0 };
  const { config } = await configuracionActiva();
  const interruptores = config.sistema.automaticas;
  if (!config.sistema.asistente.activo || (!interruptores.followup && !interruptores.lembrete)) return resultado;

  const [bd, entregas, catalogo] = await Promise.all([
    leerBd(),
    leerEntregasDomicilio({ desde: sumarDias(fechaEn(new Date(agora), ZONA_LUANDA).fecha, -8) }),
    leerCatalogoEntregasActivo(),
  ]);
  const produtos = (catalogo?.productos ?? []).map((p) => p.nombre);
  const entregasPorLead = new Map<string, Entrega[]>();
  for (const e of entregas) entregasPorLead.set(e.leadId, [...(entregasPorLead.get(e.leadId) ?? []), e]);

  // Candidatos do snapshot inicial; cada um é revalidado com estado relido antes de enviar.
  // Lembretes primeiro: têm hora limite, o follow-up pode esperar pelo ciclo seguinte.
  const candidatos: Candidato[] = [];
  if (interruptores.lembrete) {
    for (const entrega of entregas) {
      if (entrega.estado !== "agendada") continue;
      const lead = bd.leads[entrega.leadId];
      if (!lead || !lembreteDevido(entrega, lead, agora)) continue;
      candidatos.push({ tipo: "lembrete", leadId: lead.id, entregaId: entrega.id });
    }
  }
  if (interruptores.followup) {
    for (const lead of Object.values(bd.leads)) {
      if (!followupDevido(lead, entregasPorLead.get(lead.id) ?? [], agora, produtos)) continue;
      candidatos.push({ tipo: "followup", leadId: lead.id });
    }
  }
  if (candidatos.length === 0) return resultado;

  // A lista de aprovadas só se pede se algum envio for fora da janela; null = não se sabe
  // (erro/sem chaves): esses esperam sem reclamar nem queimar tentativas.
  let aprovadas: PlantillaAprobada[] | null | undefined;

  for (const candidato of candidatos) {
    const envio = await envioAtual(candidato, produtos).catch((error) => {
      logError(`ao revalidar ${candidato.tipo} automático`, error);
      return null;
    });
    if (!envio) continue; // o estado mudou: já não é devido, nada a reclamar

    if (envio.modo === "template") {
      if (aprovadas === undefined) aprovadas = await plantillasAprobadasOuErro();
      if (!aprovadas || !templateAprovada(aprovadas, envio.template.nombre, envio.template.idioma)) {
        resultado.naoEnviados++;
        continue; // template por aprovar ou lista ilegível: espera, sem queimar tentativas
      }
    }

    const reclamada = await reclamarMensagemAutomatica(
      { chave: envio.chave, tipo: envio.tipo, leadId: envio.lead.id, entregaId: envio.entregaId ?? null },
      Date.now(),
      { repetirAposMs: REPETIR_APOS_MS, maxTentativas: 3 },
    );
    if (!reclamada) continue; // já enviado, ou outro ciclo a tratar dele

    // Segunda revalidação, já com a chave reclamada: se mudou entretanto, liberta sem queimar.
    const confirmado = await envioAtual(candidato, produtos).catch(() => null);
    if (!confirmado || confirmado.chave !== envio.chave) {
      await libertarMensagemAutomatica(envio.chave).catch((e) => logError("ao libertar a mensagem automática", e));
      continue;
    }

    let wamid: string;
    let textoGuardado: string;
    let plantilla = false;
    try {
      if (confirmado.modo === "livre") {
        textoGuardado = confirmado.texto;
        wamid = await enviarTexto(confirmado.lead.telefono, textoGuardado);
      } else {
        plantilla = true;
        textoGuardado = rellenar(confirmado.template.textoAprovado, confirmado.template.variables);
        wamid = await enviarPlantillaConVariables(confirmado.lead.telefono, confirmado.template);
      }
    } catch (error) {
      await registarResultadoAutomatica(
        confirmado.chave,
        "falhado",
        error instanceof Error ? error.message : String(error),
        Date.now(),
      ).catch((e) => logError("al registar a falha da mensagem automática", e));
      resultado.naoEnviados++;
      logError(`al enviar ${confirmado.tipo} automático`, error);
      continue;
    }

    // O WhatsApp aceitou: a partir daqui nunca se volta a enviar, mesmo se o registo falhar.
    const ts = Date.now();
    const mutacoes: Mutacion[] = [
      {
        t: "mensaje",
        leadId: confirmado.lead.id,
        mensaje: {
          id: wamid || confirmado.chave,
          de: "agente",
          texto: textoGuardado,
          ts,
          ...(wamid ? { entrega: "enviado" as const } : {}),
          ...(plantilla ? { plantilla: true, nombrePlantilla: confirmado.template.nombre } : {}),
        },
      },
      { t: "actividad", leadId: confirmado.lead.id, id: confirmado.chave, texto: confirmado.atividade, ts },
    ];
    try {
      await guardarMutaciones(mutacoes);
      await registarResultadoAutomatica(
        confirmado.chave,
        "enviado",
        plantilla ? `Template ${confirmado.template.nombre}` : "Texto livre dentro da janela de 24 h",
        ts,
      );
    } catch (error) {
      logError("mensagem automática enviada mas o registo falhou; marcada enviada para não duplicar", error);
      await registarResultadoAutomatica(confirmado.chave, "enviado", "Enviado; registo no histórico falhou", ts).catch((e) =>
        logError("ao marcar a mensagem automática como enviada", e),
      );
    }
    if (confirmado.tipo === "followup") resultado.followups++;
    else resultado.lembretes++;
    log(`${confirmado.atividade}: ${confirmado.lead.nombre}`);
  }
  return resultado;
}

const gr = globalThis as unknown as {
  __crmAutomaticas?: ReturnType<typeof setInterval>;
  __crmAutomaticasACorrer?: boolean;
};

/** Ao arrancar (ao fim de 1 minuto) e depois a cada 5 minutos. Um ciclo não se sobrepõe a outro. */
export function programarMensagensAutomaticas(): void {
  if (process.env.BD_LOCAL || gr.__crmAutomaticas) return;
  const correr = () => {
    if (gr.__crmAutomaticasACorrer) return;
    gr.__crmAutomaticasACorrer = true;
    void correrMensagensAutomaticas()
      .catch((error) => logError("no ciclo de mensagens automáticas", error))
      .finally(() => {
        gr.__crmAutomaticasACorrer = false;
      });
  };
  setTimeout(correr, 60_000).unref?.();
  gr.__crmAutomaticas = setInterval(correr, CICLO_MS);
  gr.__crmAutomaticas.unref?.();
}
