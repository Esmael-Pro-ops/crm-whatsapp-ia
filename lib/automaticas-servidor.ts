// O agendador das mensagens automáticas (follow-up e lembrete de entrega): corre no servidor a
// cada 5 minutos, reclama cada chave na base de dados antes de enviar (idempotente em
// restart/retry) e regista o envio no histórico do cliente. Fora da janela de 24 h só sai com a
// template aprovada na Meta; sem aprovação fica registado «não enviado», sem erro ruidoso, e
// volta a tentar mais tarde (a aprovação pode chegar entretanto).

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
  reclamarMensagemAutomatica,
  registarResultadoAutomatica,
} from "./bd";
import { parametroSeguro } from "./configuracion";
import { configuracionActiva } from "./configuracion-servidor";
import type { Entrega } from "./entregas";
import { log, logError } from "./log";
import { plantillasAprobadas } from "./meta";
import { PLANTILLA_LEMBRETE, PLANTILLA_RETOMAR, rellenar } from "./plantillas";
import { formatoImporte } from "./regional";
import type { Lead, Mutacion } from "./tipos";
import { enviarPlantillaConVariables, enviarTexto } from "./whatsapp";

const CICLO_MS = 5 * 60_000;
/** «Não enviado» (template por aprovar) e «falhado» voltam a tentar passado isto, até 3 tentativas. */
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

export interface ResultadoCiclo {
  followups: number;
  lembretes: number;
  naoEnviados: number;
}

/** Um ciclo: follow-ups e lembretes devidos agora. Com o assistente em pausa não sai nada. */
export async function correrMensagensAutomaticas(agora = Date.now()): Promise<ResultadoCiclo> {
  const resultado: ResultadoCiclo = { followups: 0, lembretes: 0, naoEnviados: 0 };
  const { perfil, config } = await configuracionActiva();
  const interruptores = config.sistema.automaticas;
  if (!config.sistema.asistente.activo || (!interruptores.followup && !interruptores.lembrete)) return resultado;

  const negocio = parametroSeguro(config.negocio.nombre) || perfil.nombre;
  const [bd, entregas, catalogo] = await Promise.all([
    leerBd(),
    leerEntregasDomicilio({ desde: sumarDias(fechaEn(new Date(agora), ZONA_LUANDA).fecha, -8) }),
    leerCatalogoEntregasActivo(),
  ]);
  const produtos = (catalogo?.productos ?? []).map((p) => p.nombre);
  const entregasPorLead = new Map<string, Entrega[]>();
  for (const e of entregas) entregasPorLead.set(e.leadId, [...(entregasPorLead.get(e.leadId) ?? []), e]);

  const envios: Envio[] = [];
  if (interruptores.followup) {
    for (const lead of Object.values(bd.leads)) {
      const devido = followupDevido(lead, entregasPorLead.get(lead.id) ?? [], agora, produtos);
      if (!devido) continue;
      const nome = nomeCliente(lead.nombre);
      envios.push({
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
      });
    }
  }
  if (interruptores.lembrete) {
    for (const entrega of entregas) {
      if (entrega.estado !== "agendada") continue;
      const lead = bd.leads[entrega.leadId];
      if (!lead) continue;
      const devido = lembreteDevido(entrega, lead, agora);
      if (!devido) continue;
      const nome = nomeCliente(lead.nombre);
      const valor = formatoImporte(entrega.total, config.regional.moneda);
      envios.push({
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
      });
    }
  }
  if (envios.length === 0) return resultado;

  // A lista de aprovadas só se pede se algum envio for fora da janela.
  const aprovadas = envios.some((e) => e.modo === "template") ? await plantillasAprobadas() : [];

  for (const envio of envios) {
    const reclamada = await reclamarMensagemAutomatica(
      { chave: envio.chave, tipo: envio.tipo, leadId: envio.lead.id, entregaId: envio.entregaId ?? null },
      agora,
      { repetirAposMs: REPETIR_APOS_MS, maxTentativas: 3 },
    );
    if (!reclamada) continue; // já enviado, ou outro ciclo a tratar dele
    try {
      let wamid: string;
      let textoGuardado: string;
      let plantilla = false;
      if (envio.modo === "livre") {
        textoGuardado = envio.texto;
        wamid = await enviarTexto(envio.lead.telefono, textoGuardado);
      } else if (templateAprovada(aprovadas, envio.template.nombre, envio.template.idioma)) {
        plantilla = true;
        textoGuardado = rellenar(envio.template.textoAprovado, envio.template.variables);
        wamid = await enviarPlantillaConVariables(envio.lead.telefono, envio.template);
      } else {
        await registarResultadoAutomatica(
          envio.chave,
          "nao_enviado",
          `Fora da janela de 24 h e a template ${envio.template.nombre} (${envio.template.idioma}) ainda não está aprovada na Meta`,
          Date.now(),
        );
        resultado.naoEnviados++;
        continue;
      }
      const ts = Date.now();
      const mutacoes: Mutacion[] = [
        {
          t: "mensaje",
          leadId: envio.lead.id,
          mensaje: {
            id: wamid || envio.chave,
            de: "agente",
            texto: textoGuardado,
            ts,
            ...(wamid ? { entrega: "enviado" as const } : {}),
            ...(plantilla ? { plantilla: true, nombrePlantilla: envio.template.nombre } : {}),
          },
        },
        { t: "actividad", leadId: envio.lead.id, id: envio.chave, texto: envio.atividade, ts },
      ];
      await guardarMutaciones(mutacoes);
      await registarResultadoAutomatica(envio.chave, "enviado", plantilla ? `Template ${envio.template.nombre}` : "Texto livre dentro da janela de 24 h", ts);
      if (envio.tipo === "followup") resultado.followups++;
      else resultado.lembretes++;
      log(`${envio.atividade}: ${envio.lead.nombre}`);
    } catch (error) {
      await registarResultadoAutomatica(envio.chave, "falhado", error instanceof Error ? error.message : String(error), Date.now()).catch(
        (e) => logError("al registar a falha da mensagem automática", e),
      );
      resultado.naoEnviados++;
      logError(`al enviar ${envio.tipo} automático`, error);
    }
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
