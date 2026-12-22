import { ejecutarAgente, type SalidaAgente } from "./agente";
import { enviarFotoProduto } from "./fotos-produtos";
import { MOTIVO_CONTACTO } from "./contacto-telemovel";
import { programarAnalise } from "./analise-entregas";
import { aplicaReglaSpam, levantaSilencio, porQueNoContesta } from "./asistente";
import { respostaLembrete } from "./automaticas";
import { avisarComercial } from "./aviso";
import { estadosEntregasDoLead, fotosDosProdutos, guardarMutaciones, leerCatalogoEntregasActivo, leerLead, leerPedidoActivo, leerReservas, lembretePorResponder, mensajesDeClientesDesde, registarRespostaLembrete } from "./bd";
import { revalidarReprocesso } from "./devolver-assistente";
import { formatoImporte } from "./regional";
import { buzon, type Ejecucion } from "./buzon";
import { mensajeWeb, parametroSeguro, type ConfiguracionResuelta } from "./configuracion";
import { configuracionActiva } from "./configuracion-servidor";
import { entradaParaAgente } from "./entrada-agente";
import { explicar, explicarClaude, type ErrorExplicado } from "./errores";
import { avisarLlegada, avisarLlegadaFallida, marcarEscribiendo } from "./eventos";
import { combinarFuenteLanding, esMensajeDeLaWeb, fuenteDeLanding, fuenteDeReferido, FUENTE_WEB } from "./fuente";
import { log, logAviso, logError, recortar } from "./log";
import { conPresentacion, crearLead, enmascararTelefono, idDeLead, necesitaPresentacion, pideBaja, pideBorrarDatos } from "./negocio";
import { detectarSpam } from "./spam";
import type { Entrante, Lead, Lote, Mensaje, Mutacion } from "./tipos";
import { transcribir } from "./transcripcion";
import { descreverImagem, podeVer } from "./visao";
import { nombreDePila } from "./vocabulario";
import { ErrorWhatsApp, enviarTexto, marcarLeido } from "./whatsapp";

const HORA_MS = 60 * 60_000;
const MOTIVO_BORRAR_DATOS = "Pide que borres sus datos";
const MOTIVO_FALHA_IA = "A IA falhou a responder: a conversa passou para ti";
const MOTIVO_RESPOSTA_LEMBRETE = "Resposta ao lembrete de entrega: o cliente quer mudar ou tem uma dúvida";

/** Lo que se guarda de cada mensaje entrante. Un audio se guarda ya transcrito. */
async function leerEntrante(m: Entrante): Promise<{ mensaje: Mensaje; entendido: boolean; audio: boolean }> {
  const base = { id: m.wamid, de: "cliente" as const, ts: m.ts, ...(m.midia ? { midia: m.midia.tipo } : {}), ...(m.respondeA ? { respondeA: m.respondeA } : {}) };
  // Una foto: la IA la mira y el asistente contesta a lo que ha visto, sin pedir que se lo escriban.
  // Los contactos del móvil (familia, amigos) que aún no son clientes no pasan por la IA.
  if (m.midia && podeVer(m.midia.tipo) && !m.contactoTelemovel) {
    const legenda = m.texto.replace(/^\((foto|sticker)\)\s*/, "");
    const descricao = await descreverImagem(m.wamid, m.midia, legenda);
    if (descricao) return { mensaje: { ...base, texto: m.texto, descricao }, entendido: true, audio: false };
    return { mensaje: { ...base, texto: m.texto }, entendido: !!legenda, audio: false };
  }
  if (m.tipo !== "audio" || !m.mediaId) return { mensaje: { ...base, texto: m.texto }, entendido: m.tipo === "texto", audio: false };
  try {
    const texto = await transcribir(m.wamid, m.mediaId);
    if (texto) return { mensaje: { ...base, texto, audio: true }, entendido: true, audio: true };
    log("Nota de voz sin nada que se entienda");
  } catch (error) {
    logError("al transcribir una nota de voz", error);
  }
  return { mensaje: { ...base, texto: m.texto }, entendido: false, audio: true };
}

/** Un número que parezca un estado HTTP, en el error o en su causa (el APICallError del AI SDK lo lleva). */
function estadoHttp(error: unknown): { status?: number; mensaje?: string } {
  const candidatos: unknown[] = [error];
  for (let i = 0; i < candidatos.length && i < 6; i++) {
    const e = candidatos[i];
    if (typeof e !== "object" || e === null) continue;
    const o = e as Record<string, unknown>;
    const status = typeof o.statusCode === "number" ? o.statusCode : typeof o.status === "number" ? o.status : undefined;
    if (status !== undefined) {
      const partes = [o.message, o.responseBody].filter((p): p is string => typeof p === "string");
      return { status, mensaje: partes.join(" ") };
    }
    candidatos.push(o.cause, o.lastError);
  }
  return {};
}

/** Por qué no ha podido contestar Claude. Sin estado HTTP (descartada dos veces, tiempo agotado), «Algo ha fallado». */
function falloDeClaude(error: unknown): ErrorExplicado {
  const { status, mensaje } = estadoHttp(error);
  return status === undefined ? explicar("desconocido") : explicarClaude(status, mensaje);
}

/** La presentación («Soy el asistente virtual de…») en la primera respuesta libre, frases fijas incluidas. */
function presentar(texto: string, lead: Lead, config: ConfiguracionResuelta, negocio: string): string {
  const frase = config.agente.frases.presentacion.replace("{negocio}", negocio);
  return necesitaPresentacion(lead.mensajes, frase) ? conPresentacion(texto, frase) : texto;
}

/** El aviso al comercial nunca hace esperar a la respuesta ni la rompe. */
function avisarSinEsperar(lead: Lead, motivo: string, ultimoMensaje: string, config: ConfiguracionResuelta): void {
  avisarComercial(lead, motivo, ultimoMensaje, config).catch((error) => logError("al avisar al comercial", error));
}

/**
 * Procesa un lote y envía la respuesta. Lo que ha escrito el cliente se guarda al momento, para
 * que el panel lo enseñe sin esperar. Lo que decide el agente se guarda después de enviar: si se
 * cancela o falla el envío, no deja rastro y el cliente no ha leído nada que no sea cierto.
 */
export async function procesarLote(lote: Lote, ejecucion: Ejecucion): Promise<void> {
  const senal = ejecucion.controlador.signal;
  if (senal.aborted) return;

  try {
    // La transcripción empezó al entrar el webhook: aquí normalmente ya está.
    const [{ perfil, config }, entrantes] = await Promise.all([configuracionActiva(), Promise.all(lote.mensajes.map(leerEntrante))]);
    if (senal.aborted) return;
    const frases = config.agente.frases;
    const negocio = parametroSeguro(config.negocio.nombre) || perfil.nombre;
    const prefijo = config.regional.prefijo;

    const leadId = idDeLead(lote.telefono, perfil.id);
    const primero = lote.mensajes[0];
    const ultimo = lote.mensajes[lote.mensajes.length - 1];
    const previo = await leerLead(leadId);
    const nuevo = !previo;

    const entrada: Mutacion[] = [];
    // A linha de origem das landing pages pode vir em qualquer mensagem de texto do lote.
    const fuenteLanding = lote.mensajes
      .filter((m) => m.tipo === "texto")
      .map((m) => fuenteDeLanding(m.texto))
      .find(Boolean);
    if (previo) {
      // Un cliente que ya existía y vuelve por un anuncio: su clic nuevo (ctwa_clid) es el que
      // vale para atribuir la próxima compra, así que la fuente se actualiza.
      const fuenteNueva = fuenteDeReferido(primero.referido);
      if (fuenteNueva?.ctwaClid || fuenteNueva?.anuncioId) {
        // Se a mesma mensagem também trouxer a linha da landing page, guarda-se ao lado
        // do clique, sem o substituir.
        const fuente = fuenteLanding ? combinarFuenteLanding(fuenteNueva, fuenteLanding) : fuenteNueva;
        entrada.push({ t: "fuente", leadId, fuente, ts: primero.ts });
      } else if (fuenteLanding) {
        // Cliente antigo que encomenda pela landing page: regista a origem sem apagar
        // um ctwa_clid/anuncioId já guardado (combinarFuenteLanding trata disso).
        entrada.push({ t: "fuente", leadId, fuente: combinarFuenteLanding(previo.fuente, fuenteLanding), ts: primero.ts });
      }
    }
    if (!previo) {
      // Sin nombre de perfil se guarda la máscara: el nombre sale en la terminal; el teléfono entero está en `telefono`.
      // El anuncio de Meta manda; a linha da landing page junta-se a ele ou, sozinha, é a fonte.
      const fuenteReferido = fuenteDeReferido(primero.referido);
      const fuente = fuenteReferido
        ? fuenteLanding
          ? combinarFuenteLanding(fuenteReferido, fuenteLanding)
          : fuenteReferido
        : fuenteLanding ?? (primero.tipo === "texto" && esMensajeDeLaWeb(primero.texto, mensajeWeb(config)) ? { ...FUENTE_WEB } : undefined);
      entrada.push({
        t: "lead",
        lead: crearLead({
          telefono: lote.telefono,
          perfilId: perfil.id,
          perfilNombre: config.negocio.nombre,
          nombre: primero.nombrePerfil || enmascararTelefono(lote.telefono, prefijo),
          origen: "whatsapp",
          creadoEn: primero.ts,
          ...(fuente ? { fuente } : {}),
        }),
      });
    }
    for (const { mensaje } of entrantes) entrada.push({ t: "mensaje", leadId, mensaje });
    // Un contacto del móvil del dueño que escribe por primera vez: se guarda y se le pregunta al dueño.
    const deContacto = nuevo && lote.mensajes.some((m) => m.contactoTelemovel);
    if (deContacto) {
      entrada.push({ t: "estado", leadId, estado: "persona", ts: ultimo.ts, motivo: MOTIVO_CONTACTO });
    } else if (!previo || previo.estado === "nuevo" || previo.estado === "conversacion") {
      entrada.push({ t: "estado", leadId, estado: "conversacion", ts: ultimo.ts });
    }
    await guardarMutaciones(entrada);
    // La conversación la lleva una persona (no el asistente): se mira en unos minutos si se acordó una entrega.
    if (deContacto || previo?.estado === "persona") programarAnalise(leadId);
    if (deContacto) {
      buzon.empezarEnvio(ejecucion, lote);
      log(`Contacto do telemóvel (${primero.nombrePerfil || enmascararTelefono(lote.telefono, prefijo)}): à espera de que decidas se o assistente responde`);
      return;
    }

    // El cronómetro del panel cuenta desde que llegó el webhook, no desde que se cerró el lote.
    if (nuevo) {
      const nombre = primero.nombrePerfil || enmascararTelefono(lote.telefono, prefijo);
      avisarLlegada({ leadId, nombre: nombreDePila(nombre), canal: "whatsapp", inicio: primero.recibidoEn ?? Date.now() });
    }

    // Las tres lecturas a la vez: con la base de datos en Supabase, cada una es un viaje por internet.
    const [leido, recientes, reservas] = await Promise.all([leerLead(leadId), mensajesDeClientesDesde(Date.now() - HORA_MS), leerReservas()]);
    if (!leido) return;
    let lead: Lead = leido;
    const textoNuevo = entrantes
      .filter((e) => e.entendido)
      .map((e) => e.mensaje.texto)
      .join(" ");

    /** La primera respuesta a un lead de WhatsApp que ha llegado en este lote: lo que tardó en contestar. */
    const respuestaPrimera = (ts: number): Mutacion[] =>
      nuevo && primero.recibidoEn !== undefined ? [{ t: "respuesta", leadId, ms: Math.max(0, ts - primero.recibidoEn) }] : [];

    /** Envía una frase fija (con la presentación si es la primera) y devuelve lo que hay que guardar. */
    const enviarFija = async (texto: string): Promise<Mutacion[]> => {
      const final = presentar(texto, lead, config, negocio);
      const ts0 = Date.now();
      try {
        const wamid = await enviarTexto(lote.telefono, final);
        const ts = Date.now();
        log(`Respuesta a ${lead.nombre} (${((ts - ultimo.ts) / 1000).toFixed(1)} s): ${recortar(final)}`);
        return [
          { t: "mensaje", leadId, mensaje: { id: wamid || `${lote.loteId}-r`, de: "agente", texto: final, ts, ...(wamid ? { entrega: "enviado" as const } : {}) } },
          ...respuestaPrimera(ts),
        ];
      } catch (error) {
        const e = error instanceof ErrorWhatsApp ? error.explicado : explicar("desconocido");
        logError(`al contestar a ${lead.nombre}`, error);
        if (nuevo) avisarLlegadaFallida({ leadId, nombre: nombreDePila(lead.nombre), codigo: e.codigo, texto: e.titulo });
        return [{ t: "actividad", leadId, id: `fallo-${leadId}-${ts0}`, texto: `No se ha podido contestar: ${e.titulo}`, ts: ts0 }];
      }
    };

    // Quien pidió que no le escribieran y ahora escribe algo de verdad: se le vuelve a contestar.
    if (levantaSilencio(lead, textoNuevo)) {
      await guardarMutaciones([{ t: "permitir", leadId, ts: Date.now(), por: "cliente" }]);
      log(`Ha vuelto a escribir: se le puede contestar (${lead.nombre})`);
      lead = { ...lead, silenciadoEn: undefined };
    }

    // Reprocesso ao devolver ao assistente: revalida mesmo antes de responder. Se entretanto a
    // equipa respondeu, o cliente escreveu outra vez, a conversa voltou a uma pessoa, a janela
    // fechou ou apareceu uma entrega, cancela-se — quem responde é esse outro caminho, sem duplicar.
    if (lote.reprocesso) {
      const valido = revalidarReprocesso(lead, lote.reprocesso.pendenteIds, {
        agora: Date.now(),
        assistenteActivo: config.sistema.asistente.activo,
        frasePase: frases.pase,
        estadosEntregas: await estadosEntregasDoLead(leadId).catch(() => ["agendada"]),
      });
      if (!valido) {
        log(`Reprocesso ao devolver cancelado, já tratado ou fora das regras: ${lead.nombre}`);
        buzon.empezarEnvio(ejecucion, lote);
        return;
      }
    }

    // Primeira resposta ao lembrete de entrega: confirmação clara regista-se no cartão da entrega
    // e a IA não mexe; remarcar/cancelar/outra coisa passa a pessoa com aviso (a IA não cancela
    // nem remarca sozinha a partir do lembrete). Só a primeira resposta: fica registada uma vez.
    if (!lote.reprocesso && textoNuevo.trim() && lead.estado !== "spam" && !pideBaja(textoNuevo)) {
      const pendente = await lembretePorResponder(leadId).catch(() => null);
      if (pendente) {
        const resposta = respostaLembrete(textoNuevo);
        const registado = await registarRespostaLembrete(pendente.chave, pendente.entregaId, leadId, resposta, Date.now());
        if (registado) {
          buzon.empezarEnvio(ejecucion, lote);
          if (resposta === "confirmada") {
            if (config.sistema.asistente.activo && !lead.silenciadoEn && lead.estado !== "persona") {
              void marcarLeido(ultimo.wamid, false);
              await guardarMutaciones(await enviarFija("Obrigado! A tua entrega fica confirmada. Até já."));
            }
            log(`Entrega confirmada pelo cliente (lembrete): ${lead.nombre}`);
            return;
          }
          const mutaciones: Mutacion[] = [{ t: "estado", leadId, estado: "persona", ts: Date.now(), motivo: MOTIVO_RESPOSTA_LEMBRETE }];
          if (config.sistema.asistente.activo && !lead.silenciadoEn && lead.estado !== "persona") {
            void marcarLeido(ultimo.wamid, false);
            mutaciones.push(...(await enviarFija("Obrigado. Vou passar a tua mensagem à equipa e já te respondemos por aqui.")));
          }
          await guardarMutaciones(mutaciones);
          log(`${MOTIVO_RESPOSTA_LEMBRETE}: ${lead.nombre}`);
          const actualizado = (await leerLead(leadId)) ?? lead;
          avisarSinEsperar(actualizado, MOTIVO_RESPOSTA_LEMBRETE, textoNuevo, config);
          return;
        }
      }
    }

    // Un cliente cerrado que vuelve a escribir: una línea por cierre, el cierre no se toca y se le contesta como siempre.
    if (lead.cierre && lote.mensajes.some((m) => m.ts > (lead.cierreEn ?? 0))) {
      await guardarMutaciones([{ t: "actividad", leadId, id: `volvio-${leadId}-${lead.cierreEn}`, texto: "Ha vuelto a escribir", ts: Date.now() }]);
    }

    const motivo = porQueNoContesta(lead, config.sistema);

    // Ya lo lleva una persona, o es spam: el asistente no contesta más a este número con este perfil.
    if (motivo === "persona" || motivo === "spam") {
      // Si lo lleva una persona no se marca como leído: así lo ve sin leer en el móvil (coexistencia).
      if (motivo === "spam") void marcarLeido(ultimo.wamid, false);
      if (motivo === "persona" && pideBaja(textoNuevo)) await guardarMutaciones([{ t: "silencio", leadId, ts: Date.now() }]);
      log(motivo === "persona" ? `Sin respuesta, ya lo lleva una persona: ${lead.nombre}` : `Sin respuesta, es spam: ${lead.nombre}`);
      buzon.empezarEnvio(ejecucion, lote);
      return;
    }

    // Pide que borren sus datos: pasa al dueño con el motivo. El asistente nunca dice que los borra.
    if (pideBorrarDatos(textoNuevo)) {
      const ts = Date.now();
      const mutaciones: Mutacion[] = [{ t: "estado", leadId, estado: "persona", ts, motivo: MOTIVO_BORRAR_DATOS }];
      if (pideBaja(textoNuevo)) mutaciones.push({ t: "silencio", leadId, ts });
      if (config.sistema.asistente.activo && !lead.silenciadoEn) {
        void marcarLeido(ultimo.wamid, false);
        buzon.empezarEnvio(ejecucion, lote);
        mutaciones.push(...(await enviarFija(frases.borrarDatos.replace("{negocio}", negocio))));
      } else {
        if (lead.silenciadoEn) void marcarLeido(ultimo.wamid, false);
        buzon.empezarEnvio(ejecucion, lote);
      }
      await guardarMutaciones(mutaciones);
      log(`${MOTIVO_BORRAR_DATOS}: ${lead.nombre}`);
      const actualizado = (await leerLead(leadId)) ?? lead;
      avisarSinEsperar(actualizado, MOTIVO_BORRAR_DATOS, textoNuevo, config);
      return;
    }

    if (motivo === "silencio") {
      void marcarLeido(ultimo.wamid, false);
      log(`Sin respuesta: ha pedido que no le escribamos (${lead.nombre})`);
      buzon.empezarEnvio(ejecucion, lote);
      return;
    }

    // La baja: una sola confirmación (si el asistente está encendido) y nadie le vuelve a escribir.
    if (pideBaja(textoNuevo)) {
      const mutaciones: Mutacion[] = [{ t: "silencio", leadId, ts: Date.now() }];
      if (config.sistema.asistente.activo) {
        void marcarLeido(ultimo.wamid, false);
        buzon.empezarEnvio(ejecucion, lote);
        mutaciones.push(...(await enviarFija(frases.baja)));
      } else {
        buzon.empezarEnvio(ejecucion, lote);
      }
      await guardarMutaciones(mutaciones);
      log(`Ha pedido que no le escribamos: ${lead.nombre}`);
      return;
    }

    if (motivo === "pausa") {
      log(`Asistente en pausa: guardado sin responder (${lead.nombre})`);
      buzon.empezarEnvio(ejecucion, lote);
      return;
    }

    // La regla de spam va antes del modelo: no gasta nada y no depende de lo que opine. Quien ha
    // rellenado el formulario, quien añadiste tú o quien tiene una cita es un cliente: no se le aplica.
    if (!lote.reprocesso && aplicaReglaSpam(lead)) {
      const ahora = Date.now();
      const spam = detectarSpam(
        {
          textos: entrantes.filter((e) => e.entendido).map((e) => e.mensaje.texto),
          recientes,
          telefono: lote.telefono,
          ahora,
        },
        config.spam,
      );
      if (spam) {
        // En un envío masivo, los que llegaron antes también lo eran: ya no se les vuelve a contestar.
        const otros = (await Promise.all(spam.otros.map((telefono) => leerLead(idDeLead(telefono, perfil.id))))).filter(
          (otro): otro is Lead => !!otro && aplicaReglaSpam(otro) && (otro.estado === "nuevo" || otro.estado === "conversacion"),
        );
        await guardarMutaciones([lead, ...otros].map((l): Mutacion => ({ t: "estado", leadId: l.id, estado: "spam", ts: ahora, motivo: spam.motivo })));
        logAviso(`Spam, no se contesta: ${lead.nombre}. ${spam.motivo}${otros.length ? ` (y ${otros.length} más con el mismo texto)` : ""}`);
        buzon.empezarEnvio(ejecucion, lote);
        return;
      }
    }

    void marcarLeido(ultimo.wamid, true);
    marcarEscribiendo(lead.id, true);
    try {
      let texto: string;
      let salida: SalidaAgente | undefined;
      let fallo: ErrorExplicado | undefined;

      if (!entrantes.some((e) => e.entendido)) {
        const soloAudios = entrantes.every((e) => e.audio);
        texto = soloAudios ? frases.audio : frases.noTexto;
        log(`${soloAudios ? "Audio que no se ha podido entender" : "Mensaje que no es texto"} de ${lead.nombre}: se le pide otra vez`);
      } else {
        try {
          const catalogoEntregas = await leerCatalogoEntregasActivo();
          const pedidoActivo = catalogoEntregas ? await leerPedidoActivo(lead.id) : null;
          const fotosProdutos = catalogoEntregas ? Object.keys(await fotosDosProdutos()) : [];
          salida = await ejecutarAgente(
            entradaParaAgente({ perfil, config, lead, reservas, senal, catalogoEntregas, pedidoActivo, fotosProdutos, reprocessoPendente: !!lote.reprocesso }),
          );
          texto = salida.texto;
        } catch (error) {
          if (senal.aborted) return;
          logError(`del agente con ${lead.nombre}`, error);
          // Falha da IA (depois do reintento interno): o cliente lê a frase curta de passagem e a
          // conversa fica com uma pessoa, avisada por push (mutação de estado) e pelo aviso habitual.
          // Não se repete: quem já está com uma pessoa nem chega aqui.
          texto = frases.pase;
          fallo = falloDeClaude(error);
          salida = {
            texto,
            mutaciones: [{ t: "estado", leadId, estado: "persona", ts: Date.now(), motivo: MOTIVO_FALHA_IA }],
            eventos: [`⚠ PASADO A PERSONA (falha da IA): ${lead.nombre}`],
            persona: MOTIVO_FALHA_IA,
          };
        }
      }

      if (senal.aborted) return;

      // Si se ha apagado el asistente mientras pensaba, no sale nada.
      const ahoraActiva = await configuracionActiva().catch(() => null);
      if (ahoraActiva && !ahoraActiva.config.sistema.asistente.activo) {
        log(`Asistente en pausa: guardado sin responder (${lead.nombre})`);
        buzon.empezarEnvio(ejecucion, lote);
        return;
      }
      if (senal.aborted) return;

      texto = presentar(texto, lead, config, negocio);

      // Punto sin retorno: a partir de aquí, lo que entre será un lote nuevo.
      buzon.empezarEnvio(ejecucion, lote);
      let wamid: string;
      try {
        wamid = await enviarTexto(lote.telefono, texto);
      } catch (error) {
        const e = error instanceof ErrorWhatsApp ? error.explicado : explicar("desconocido");
        const ts = Date.now();
        await guardarMutaciones([{ t: "actividad", leadId, id: `fallo-${leadId}-${ts}`, texto: `No se ha podido contestar: ${e.titulo}`, ts }]);
        if (nuevo) avisarLlegadaFallida({ leadId, nombre: nombreDePila(lead.nombre), codigo: e.codigo, texto: e.titulo });
        logError(`al contestar a ${lead.nombre}`, error);
        return;
      }
      const ts = Date.now();
      await guardarMutaciones([
        ...(salida?.mutaciones ?? []),
        { t: "mensaje", leadId, mensaje: { id: wamid || `${lote.loteId}-r`, de: "agente", texto, ts, ...(wamid ? { entrega: "enviado" as const } : {}) } },
        ...(fallo ? [{ t: "actividad", leadId, id: `fallo-${leadId}-${ts}`, texto: `No se ha podido contestar: ${fallo.titulo}`, ts } satisfies Mutacion] : []),
        ...(fallo ? [] : respuestaPrimera(ts)),
      ]);
      if (fallo && nuevo) avisarLlegadaFallida({ leadId, nombre: nombreDePila(lead.nombre), codigo: fallo.codigo, texto: fallo.titulo });

      // As fotos que o cliente pediu saem logo a seguir à resposta, com a descrição e o preço.
      if (salida?.fotos?.length) {
        const cat = await leerCatalogoEntregasActivo();
        for (const nome of salida.fotos) {
          const p = cat?.productos.find((x) => x.nombre === nome);
          if (p) await enviarFotoProduto(lead, p, (n) => formatoImporte(n, config.regional.moneda));
        }
      }

      const ms = ts - ultimo.ts;
      log(`Respuesta a ${lead.nombre} (${(ms / 1000).toFixed(1)} s): ${recortar(texto)}`);
      for (const evento of salida?.eventos ?? []) {
        if (evento.startsWith("⚠")) logAviso(evento);
        else log(evento);
      }

      if (salida?.persona) {
        const actualizado = (await leerLead(leadId)) ?? lead;
        const ultimoDelCliente = entrantes.map((e) => e.mensaje.texto).join(" ");
        avisarSinEsperar(actualizado, salida.persona, ultimoDelCliente, config);
      }
    } finally {
      marcarEscribiendo(lead.id, false);
    }
  } catch (error) {
    logError(`al procesar un mensaje de ${enmascararTelefono(lote.telefono)}`, error);
  }
}
