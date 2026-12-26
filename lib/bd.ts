import { createHash } from "node:crypto";
import {
  CATEGORIA_PAGAMENTO_ENTREGADOR,
  CONFIG_FINANCAS,
  despesasFixasPendentes,
  ehDataCompleta,
  somarDias,
  type ConfigFinancas,
  type Lancamento,
  type PagamentoDespesaFixa,
} from "./financas";
import type { DatosDeCliente } from "./api-tipos";
import {
  type ConfiguracionGuardada,
  type CopiaInstrucciones,
  type CopiasInstrucciones,
  CUERPO_POR_DEFECTO,
  CUERPOS_CONOCIDOS,
  LIMITES,
  normalizarGuardada,
} from "./configuracion";
import { fechaEn } from "./agenda";
import { type Conexion, type Consultas, conectar } from "./conexion";
import { avisarCambio } from "./eventos";
import { contadorDerivado } from "./hilo";
import { log, recortar } from "./log";
import { esEjemplo, NOMBRE_ETAPA } from "./negocio";
import {
  CATALOGO_POR_DEFECTO,
  type CatalogoEntregas,
  type Entrega as EntregaDomicilio,
  type EstadoEntregaDomicilio,
  erroRemarcar,
  horaValida,
  itensDaEntrega,
  resumoItens,
  subtotalItens,
  type ItemEntrega,
  type Pagamento,
  type ReparticaoPagamento,
  revisarCatalogo,
} from "./entregas";
import { enviarCompraMeta } from "./meta-capi";
import { formatoImporte } from "./regional";
import { crearSemilla, OPCIONES_POR_DEFECTO } from "./semilla";
import type { OpcionesSemilla, SemillaGenerada } from "./semillas/tipos";
import type {
  Ajustes,
  Actividad,
  Bd,
  CambioEntrega,
  CambiosFicha,
  CambiosProyecto,
  Cierre,
  EstadoEntrega,
  EstadoLead,
  EstadoObra,
  FuenteLead,
  Hueco,
  Lead,
  Mensaje,
  MotivoNoSigue,
  Mutacion,
  Nota,
  Proyecto,
  Reserva,
  Tarea,
  TipoMidia,
} from "./tipos";

// La base de datos del CRM: Postgres, en PGlite (la carpeta `datos`) o en Supabase. Guarda leads,
// mensajes, visitas, la configuración del negocio e ids de mensajes ya procesados. Las tablas se
// crean solas la primera vez que se conecta, así que no hay que preparar nada. La conexión vive en
// globalThis porque Next puede cargar este módulo una vez por cada ruta.

const ESQUEMA = [
  `CREATE TABLE IF NOT EXISTS leads (
    id text PRIMARY KEY,
    telefono text NOT NULL,
    perfil_id text NOT NULL,
    perfil_nombre text NOT NULL,
    nombre text NOT NULL,
    email text,
    zona text,
    origen text NOT NULL CHECK (origen IN ('formulario', 'whatsapp', 'prueba', 'manual')),
    estado text NOT NULL CHECK (estado IN ('nuevo', 'conversacion', 'visita', 'persona', 'spam')),
    datos jsonb NOT NULL,
    huecos_ofrecidos jsonb NOT NULL,
    motivo_persona text,
    motivo_spam text,
    ms_primer_whatsapp integer,
    creado_en bigint NOT NULL,
    actualizado_en bigint NOT NULL,
    cambio_estado_en bigint NOT NULL
  )`,
  // `orden` es el orden en que entraron los mensajes: la hora de Meta solo tiene segundos.
  `CREATE TABLE IF NOT EXISTS mensajes (
    orden bigint GENERATED ALWAYS AS IDENTITY,
    lead_id text NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    id text NOT NULL,
    de text NOT NULL CHECK (de IN ('cliente', 'agente')),
    texto text NOT NULL,
    ts bigint NOT NULL,
    plantilla boolean NOT NULL DEFAULT false,
    audio boolean NOT NULL DEFAULT false,
    manual boolean NOT NULL DEFAULT false,
    PRIMARY KEY (lead_id, id)
  )`,
  "CREATE INDEX IF NOT EXISTS mensajes_por_lead ON mensajes (lead_id, orden)",
  // Un hueco, una visita, y una visita por lead: la base de datos no admite otra cosa.
  `CREATE TABLE IF NOT EXISTS visitas (
    hueco_id text PRIMARY KEY,
    lead_id text NOT NULL UNIQUE REFERENCES leads(id) ON DELETE CASCADE,
    texto text NOT NULL,
    nombre text NOT NULL,
    perfil_nombre text NOT NULL,
    prueba boolean NOT NULL
  )`,
  // Lo que anota el equipo a mano. Se borran con su lead.
  `CREATE TABLE IF NOT EXISTS notas (
    id text PRIMARY KEY,
    lead_id text NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    texto text NOT NULL,
    ts bigint NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS tareas (
    id text PRIMARY KEY,
    lead_id text NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    texto text NOT NULL,
    vence text,
    hecha boolean NOT NULL DEFAULT false,
    ts bigint NOT NULL
  )`,
  // Columnas nuevas de la ficha. Con IF NOT EXISTS, una base que ya existe las recibe sin perder nada.
  "ALTER TABLE leads ADD COLUMN IF NOT EXISTS presupuesto integer",
  "ALTER TABLE leads ADD COLUMN IF NOT EXISTS cobrado integer",
  "ALTER TABLE leads ADD COLUMN IF NOT EXISTS etiquetas jsonb NOT NULL DEFAULT '[]'",
  "ALTER TABLE leads ADD COLUMN IF NOT EXISTS ejemplo boolean NOT NULL DEFAULT false",
  // La línea de tiempo de la ficha. El id es fijo cuando viene del asistente, así repetir un lote no la duplica.
  `CREATE TABLE IF NOT EXISTS actividad (
    id text PRIMARY KEY,
    lead_id text NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    texto text NOT NULL,
    ts bigint NOT NULL
  )`,
  // Las obras de antes. El panel de la v1.0 ya no las usa y no se siembran; la tabla se queda.
  `CREATE TABLE IF NOT EXISTS proyectos (
    id text PRIMARY KEY,
    foto integer NOT NULL,
    tipo text NOT NULL,
    barrio text NOT NULL,
    estado text NOT NULL CHECK (estado IN ('Proyecto', 'Licencias', 'En obra', 'Acabados', 'Entregada')),
    avance integer NOT NULL CHECK (avance BETWEEN 0 AND 100),
    descripcion text NOT NULL,
    lead_id text REFERENCES leads(id) ON DELETE SET NULL
  )`,
  "CREATE TABLE IF NOT EXISTS mensajes_procesados (wamid text PRIMARY KEY)",
  "CREATE TABLE IF NOT EXISTS ajustes (id integer PRIMARY KEY CHECK (id = 1), leads_prueba boolean NOT NULL)",
  // Columnas de la v1: silencio, origen del anuncio, cierre, estado de entrega y configuración del negocio.
  "ALTER TABLE leads ADD COLUMN IF NOT EXISTS silenciado_en bigint",
  "ALTER TABLE leads ADD COLUMN IF NOT EXISTS fuente jsonb",
  "ALTER TABLE leads ADD COLUMN IF NOT EXISTS ms_primera_respuesta integer",
  "ALTER TABLE leads ADD COLUMN IF NOT EXISTS cierre text CHECK (cierre IN ('si', 'no'))",
  "ALTER TABLE leads ADD COLUMN IF NOT EXISTS cierre_en bigint",
  "ALTER TABLE leads ADD COLUMN IF NOT EXISTS motivo_cierre text",
  "ALTER TABLE leads ADD COLUMN IF NOT EXISTS vuelta_vista_en bigint",
  // Contador de mensagens por responder (círculo em «Por responder»/«Local por confirmar»). Nulo nos leads antigos: deriva-se das mensagens.
  "ALTER TABLE leads ADD COLUMN IF NOT EXISTS mensagens_por_responder integer",
  // Una base de antes no admite 'manual' en origen: la regla se quita y se vuelve a poner, siempre en este orden.
  "ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_origen_check",
  "ALTER TABLE leads ADD CONSTRAINT leads_origen_check CHECK (origen IN ('formulario', 'whatsapp', 'prueba', 'manual'))",
  "ALTER TABLE mensajes ADD COLUMN IF NOT EXISTS entrega text",
  "ALTER TABLE mensajes ADD COLUMN IF NOT EXISTS fallo text",
  "ALTER TABLE mensajes ADD COLUMN IF NOT EXISTS plantilla_nombre text",
  "CREATE INDEX IF NOT EXISTS mensajes_por_id ON mensajes (id)",
  "ALTER TABLE ajustes ADD COLUMN IF NOT EXISTS configuracion jsonb NOT NULL DEFAULT '{}'",
  "ALTER TABLE ajustes ADD COLUMN IF NOT EXISTS logos jsonb NOT NULL DEFAULT '{}'",
  "ALTER TABLE ajustes ADD COLUMN IF NOT EXISTS ejemplos_de text",
  "ALTER TABLE ajustes ADD COLUMN IF NOT EXISTS instrucciones jsonb NOT NULL DEFAULT '{}'",
  // Entregas a domicilio (E.I Store): una fila por pedido, con el total ya calculado por el código.
  `CREATE TABLE IF NOT EXISTS entregas_domicilio (
    id text PRIMARY KEY,
    lead_id text NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    nombre text NOT NULL,
    telefono text NOT NULL,
    producto text NOT NULL,
    cantidad integer NOT NULL,
    precio integer NOT NULL,
    subtotal integer NOT NULL,
    zona text,
    taxa integer NOT NULL,
    total integer NOT NULL,
    dia text NOT NULL,
    hora text NOT NULL,
    local text NOT NULL,
    local_por_confirmar boolean NOT NULL,
    estado text NOT NULL CHECK (estado IN ('agendada', 'em_rota', 'entregue', 'remarcada', 'cancelada', 'imprevisto')),
    motivo text,
    pagamento text CHECK (pagamento IN ('tpa', 'dinheiro', 'transferencia')),
    audio text,
    creado_en bigint NOT NULL,
    actualizado_en bigint NOT NULL
  )`,
  "ALTER TABLE entregas_domicilio ADD COLUMN IF NOT EXISTS entregador text",
  "ALTER TABLE entregas_domicilio ADD COLUMN IF NOT EXISTS taxa_extra integer NOT NULL DEFAULT 0",
  // Todos os produtos da entrega (adicional incluído); nulo nas antigas = produto único.
  "ALTER TABLE entregas_domicilio ADD COLUMN IF NOT EXISTS itens jsonb",
  // Pagamento dividido por método ({dinheiro, transferencia, tpa}, soma = total); nulo nas
  // de método único e nas antigas, que valem pelo `pagamento`. Coluna nova simples: bases
  // antigas ganham-na no arranque, sem regra nova a rejeitar a primeira gravação.
  "ALTER TABLE entregas_domicilio ADD COLUMN IF NOT EXISTS pagamentos jsonb",
  // Los mensajes entre el equipo y el entregador sobre una entrega: texto o audio.
  `CREATE TABLE IF NOT EXISTS mensagens_entrega (
    id text PRIMARY KEY,
    entrega_id text NOT NULL REFERENCES entregas_domicilio(id) ON DELETE CASCADE,
    de text NOT NULL CHECK (de IN ('entregador', 'equipa')),
    autor text NOT NULL,
    texto text NOT NULL DEFAULT '',
    mime text,
    audio bytea,
    criado_em bigint NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS mensagens_entrega_por_entrega ON mensagens_entrega (entrega_id, criado_em)",
  // Como no WhatsApp: editar o que escreveste e reagir com um emoji (um de cada lado).
  "ALTER TABLE mensagens_entrega ADD COLUMN IF NOT EXISTS editada boolean NOT NULL DEFAULT false",
  "ALTER TABLE mensagens_entrega ADD COLUMN IF NOT EXISTS reacao_equipa text",
  "ALTER TABLE mensagens_entrega ADD COLUMN IF NOT EXISTS reacao_entregador text",
  // Finanzas: compras de producto (con proveedor), gastos y otras entradas. Las ventas salen de las entregas.
  `CREATE TABLE IF NOT EXISTS lancamentos (
    id text PRIMARY KEY,
    tipo text NOT NULL CHECK (tipo IN ('compra', 'despesa', 'entrada', 'ajuste', 'redotpay')),
    data text NOT NULL,
    descricao text NOT NULL DEFAULT '',
    categoria text NOT NULL DEFAULT '',
    fornecedor text NOT NULL DEFAULT '',
    produto text NOT NULL DEFAULT '',
    quantidade integer NOT NULL DEFAULT 0,
    valor integer NOT NULL,
    criado_em bigint NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS lancamentos_por_data ON lancamentos (data)",
  // Base antiga: a regra de tipos só admitia os tipos de então e rejeita os novos (foi o
  // Erro 500 do ajuste de stock). Em cada arranque tira-se e volta a pôr-se com todos os
  // tipos atuais — bases antigas migram sozinhas, repetir é inofensivo.
  "ALTER TABLE lancamentos DROP CONSTRAINT IF EXISTS lancamentos_tipo_check",
  "ALTER TABLE lancamentos ADD CONSTRAINT lancamentos_tipo_check CHECK (tipo IN ('compra', 'despesa', 'entrada', 'ajuste', 'redotpay'))",
  // Ajustes de las finanzas (pago por entrega, cambio del dólar, cuenta de anuncios, gastos fijos).
  "CREATE TABLE IF NOT EXISTS financas_config (id integer PRIMARY KEY CHECK (id = 1), dados jsonb NOT NULL)",
  // Lo que se paga a cada entregador (por nombre, como las entregas).
  "CREATE TABLE IF NOT EXISTS pagamentos_entregador (id text PRIMARY KEY, entregador text NOT NULL, valor integer NOT NULL, criado_em bigint NOT NULL)",
  // El gasto de cada día en Meta Ads, en la moneda de la cuenta (céntimos), copiado de Meta.
  "CREATE TABLE IF NOT EXISTS gasto_anuncios (dia text PRIMARY KEY, centimos bigint NOT NULL, moeda text NOT NULL, atualizado_em bigint NOT NULL)",
  "CREATE INDEX IF NOT EXISTS entregas_domicilio_por_dia ON entregas_domicilio (dia, hora)",
  "CREATE INDEX IF NOT EXISTS entregas_domicilio_por_lead ON entregas_domicilio (lead_id)",
  "CREATE TABLE IF NOT EXISTS catalogo_entregas (id integer PRIMARY KEY CHECK (id = 1), catalogo jsonb NOT NULL)",
  // Los entregadores entran con su código en /entregador; solo se guarda el hash.
  "CREATE TABLE IF NOT EXISTS entregadores (id text PRIMARY KEY, nombre text NOT NULL, hash text NOT NULL, creado_en bigint NOT NULL)",
  // El audio que graba el entregador al cerrar una entrega.
  `CREATE TABLE IF NOT EXISTS audios_entrega (
    entrega_id text PRIMARY KEY REFERENCES entregas_domicilio(id) ON DELETE CASCADE,
    mime text NOT NULL,
    datos bytea NOT NULL,
    creado_en bigint NOT NULL
  )`,
  // Avisos en el móvil (Web Push): las claves VAPID se crean solas la primera vez, y cada aparato
  // que activa los avisos deja aquí su suscripción, del equipo o de un entregador.
  "CREATE TABLE IF NOT EXISTS push_claves (id integer PRIMARY KEY CHECK (id = 1), publica text NOT NULL, privada text NOT NULL, resumo_dia text)",
  `CREATE TABLE IF NOT EXISTS push_suscripciones (
    endpoint text PRIMARY KEY,
    destino text NOT NULL CHECK (destino IN ('equipo', 'entregador')),
    entregador_id text REFERENCES entregadores(id) ON DELETE CASCADE,
    datos jsonb NOT NULL,
    creado_en bigint NOT NULL
  )`,
  // Coexistencia (la app WhatsApp Business del móvil y la API oficial en el mismo número): los
  // contactos guardados en el móvil, para no contestarles, y el número del negocio que dice Meta.
  "CREATE TABLE IF NOT EXISTS coexistencia (id integer PRIMARY KEY CHECK (id = 1), ignorar_contactos boolean NOT NULL DEFAULT true, numero_negocio text, actualizado_en bigint)",
  "ALTER TABLE coexistencia ADD COLUMN IF NOT EXISTS webhook_secreto text",
  "CREATE TABLE IF NOT EXISTS contactos_telemovel (telefono text PRIMARY KEY, nombre text, actualizado_en bigint NOT NULL)",
  // Cada vez que el dueño recibe del entregador el dinero que traía en mano: lo que trae es lo cobrado
  // en dinero menos lo ya entregado. Va por nombre, como las entregas.
  // Hasta qué mensaje se ha mirado cada conversación buscando entregas acordadas (lib/analise-entregas.ts).
  "CREATE TABLE IF NOT EXISTS analise_entregas (lead_id text PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE, ultimo_ts bigint NOT NULL, analisado_em bigint NOT NULL)",
  "CREATE TABLE IF NOT EXISTS acertos_entregador (id text PRIMARY KEY, entregador text NOT NULL, valor integer NOT NULL, criado_em bigint NOT NULL)",
  // Cada depósito do dinheiro em mão da empresa na conta bancária (botão «Depositei» do dashboard):
  // o em mão é os acertos dos entregadores (mais dinheiro sem entregador) menos estes depósitos.
  "CREATE TABLE IF NOT EXISTS depositos_banco (id text PRIMARY KEY, valor integer NOT NULL, criado_em bigint NOT NULL)",
  // Fecho pendente do TPA: o dinheiro de entregas pagas por TPA fica pendente até o dono fazer
  // o fecho do terminal e o valor cair na conta. Cada fecho realizado é uma linha; a base é o
  // total TPA já entregue quando a função arranca (esse dinheiro antigo NÃO entra no pendente,
  // pode já ter caído na conta) e o ajuste é o acerto manual do pendente atual.
  "CREATE TABLE IF NOT EXISTS fechos_tpa (id text PRIMARY KEY, valor integer NOT NULL, criado_em bigint NOT NULL)",
  "CREATE TABLE IF NOT EXISTS fecho_pendente (id integer PRIMARY KEY CHECK (id = 1), base_tpa integer NOT NULL, ajuste integer NOT NULL DEFAULT 0)",
  `INSERT INTO fecho_pendente (id, base_tpa, ajuste)
   SELECT 1, COALESCE((SELECT SUM(CASE WHEN pagamentos IS NOT NULL THEN COALESCE((pagamentos->>'tpa')::integer, 0) WHEN pagamento = 'tpa' THEN total ELSE 0 END) FROM entregas_domicilio WHERE estado = 'entregue'), 0), 0
   ON CONFLICT (id) DO NOTHING`,
  // Fotos, áudios, vídeos y documentos que manda el cliente: Meta solo los guarda un tiempo, aquí quedan.
  "ALTER TABLE mensajes ADD COLUMN IF NOT EXISTS midia text",
  "ALTER TABLE mensajes ADD COLUMN IF NOT EXISTS reacao text",
  "ALTER TABLE mensajes ADD COLUMN IF NOT EXISTS reacao_cliente text",
  "ALTER TABLE mensajes ADD COLUMN IF NOT EXISTS descricao text",
  "ALTER TABLE mensajes ADD COLUMN IF NOT EXISTS responde_a text",
  "ALTER TABLE mensajes ADD COLUMN IF NOT EXISTS editada boolean NOT NULL DEFAULT false",
  // Conversas e mensagens fixadas no CRM (como no WhatsApp): uma linha por cliente.
  "CREATE TABLE IF NOT EXISTS fixados (lead_id text PRIMARY KEY, conversa_em bigint, mensagem_id text)",
  // A foto de cada produto do catálogo (a chave é o nome normalizado): o assistente manda-a a quem pede.
  "CREATE TABLE IF NOT EXISTS fotos_produtos (chave text PRIMARY KEY, mime text NOT NULL, datos bytea NOT NULL, atualizado_em bigint NOT NULL)",
  // La compra enviada a Meta por cada entrega «entregue» (Conversions API): una fila por entrega,
  // para no enviarla dos veces aunque se marque, se desmarque y se vuelva a marcar. Guarda el
  // resultado y los intentos; nunca el token ni el teléfono.
  `CREATE TABLE IF NOT EXISTS meta_eventos_compra (
    entrega_id text PRIMARY KEY REFERENCES entregas_domicilio(id) ON DELETE CASCADE,
    event_id text NOT NULL UNIQUE,
    estado text NOT NULL CHECK (estado IN ('pendiente', 'enviado', 'fallido', 'omitido')),
    intentos integer NOT NULL DEFAULT 0,
    respuesta text,
    evento_en bigint NOT NULL,
    creado_en bigint NOT NULL,
    actualizado_en bigint NOT NULL,
    enviado_en bigint
  )`,
  "CREATE TABLE IF NOT EXISTS midias_mensajes (mensaje_id text PRIMARY KEY, tipo text NOT NULL, mime text NOT NULL, nome text, datos bytea NOT NULL, creado_en bigint NOT NULL)",
  // Quando o cliente confirmou a entrega ao responder ao lembrete automático.
  "ALTER TABLE entregas_domicilio ADD COLUMN IF NOT EXISTS confirmado_em bigint",
  // Snapshot da última ação manual de fechar/remarcar, para o botão Desfazer voltar exatamente
  // ao estado anterior. Só a última: uma ação nova substitui a anterior.
  "ALTER TABLE entregas_domicilio ADD COLUMN IF NOT EXISTS desfazer jsonb",
  // Entregas eliminadas à mão no painel (agendamento inventado/engano/duplicada): a linha sai
  // de entregas_domicilio, mas fica este registo para a análise da conversa não a recriar ao
  // reler o histórico, e para um snapshot velho com o mesmo id não a ressuscitar. Sem telefone.
  `CREATE TABLE IF NOT EXISTS entregas_eliminadas (
    id text PRIMARY KEY,
    lead_id text NOT NULL,
    dia text NOT NULL,
    hora text NOT NULL,
    producto text NOT NULL,
    eliminado_en bigint NOT NULL
  )`,
  // Follow-up e lembrete de entrega: uma linha por episódio/entrega (a chave), reclamada antes de
  // enviar para não duplicar em restart/retry. Guarda estado, tentativas e a resposta ao lembrete;
  // nunca o telefone nem segredos.
  `CREATE TABLE IF NOT EXISTS mensagens_automaticas (
    chave text PRIMARY KEY,
    tipo text NOT NULL CHECK (tipo IN ('followup', 'lembrete')),
    lead_id text NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    entrega_id text REFERENCES entregas_domicilio(id) ON DELETE CASCADE,
    estado text NOT NULL CHECK (estado IN ('pendente', 'enviado', 'nao_enviado', 'falhado')),
    detalhe text,
    tentativas integer NOT NULL DEFAULT 0,
    resposta text CHECK (resposta IN ('confirmada', 'outra')),
    respondido_em bigint,
    criado_em bigint NOT NULL,
    atualizado_em bigint NOT NULL,
    enviado_em bigint
  )`,
  "CREATE INDEX IF NOT EXISTS mensagens_automaticas_por_lead ON mensagens_automaticas (lead_id, tipo)",
  "CREATE INDEX IF NOT EXISTS mensagens_automaticas_por_entrega ON mensagens_automaticas (entrega_id)",
  // Recepcionista telefónica IA (GPT-Live SIP): uma linha por chamada (a sessão da OpenAI é a
  // chave, para o webhook repetido não duplicar). Guarda chamador, duração, estado, resumo/
  // transcrição, entrega criada ou motivo de passagem a pessoa. Nunca segredos.
  `CREATE TABLE IF NOT EXISTS chamadas_recepcionista (
    sessao_id text PRIMARY KEY,
    chamador text,
    estado text NOT NULL CHECK (estado IN ('recebida', 'recusada', 'em_curso', 'terminada', 'passou_a_pessoa', 'falhou')),
    motivo text,
    resumo text,
    transcricao text,
    entrega_id text,
    duracao_seg integer NOT NULL DEFAULT 0,
    iniciado_em bigint NOT NULL,
    terminado_em bigint,
    atualizado_em bigint NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS chamadas_recepcionista_por_inicio ON chamadas_recepcionista (iniciado_em)",
  // Avisos únicos da recepcionista (ex.: teto de minutos do mês atingido, uma vez por mês).
  "CREATE TABLE IF NOT EXISTS recepcionista_avisos (chave text PRIMARY KEY, criado_em bigint NOT NULL)",
  // Con RLS y sin políticas, la API pública de Supabase no puede leer ni escribir nada: hay
  // teléfonos y conversaciones reales. Solo entra el servidor, con la cadena de conexión.
  ...["leads", "mensajes", "visitas", "notas", "tareas", "actividad", "proyectos", "mensajes_procesados", "ajustes", "entregas_domicilio", "catalogo_entregas", "entregadores", "audios_entrega", "push_claves", "push_suscripciones", "coexistencia", "contactos_telemovel", "acertos_entregador", "depositos_banco", "fechos_tpa", "fecho_pendente", "analise_entregas", "mensagens_entrega", "lancamentos", "financas_config", "pagamentos_entregador", "gasto_anuncios", "midias_mensajes", "fixados", "fotos_produtos", "meta_eventos_compra", "mensagens_automaticas", "chamadas_recepcionista", "recepcionista_avisos", "entregas_eliminadas"].map(
    (tabla) => `ALTER TABLE ${tabla} ENABLE ROW LEVEL SECURITY`,
  ),
];

/** Cualquier número fijo vale: es la llave para que dos procesos no creen las tablas a la vez. */
const LLAVE_ESQUEMA = 7_301_224;

interface FilaLead {
  id: string;
  telefono: string;
  perfil_id: string;
  perfil_nombre: string;
  nombre: string;
  email: string | null;
  zona: string | null;
  origen: Lead["origen"];
  estado: Lead["estado"];
  datos: Record<string, string>;
  huecos_ofrecidos: Hueco[];
  motivo_persona: string | null;
  motivo_spam: string | null;
  ms_primer_whatsapp: number | null;
  presupuesto: number | null;
  cobrado: number | null;
  etiquetas: string[];
  ejemplo: boolean;
  creado_en: number;
  actualizado_en: number;
  cambio_estado_en: number;
  silenciado_en: number | null;
  fuente: FuenteLead | null;
  ms_primera_respuesta: number | null;
  cierre: Cierre | null;
  cierre_en: number | null;
  motivo_cierre: MotivoNoSigue | null;
  vuelta_vista_en: number | null;
  mensagens_por_responder: number | null;
}

interface FilaMensaje {
  lead_id: string;
  id: string;
  de: Mensaje["de"];
  texto: string;
  ts: number;
  plantilla: boolean;
  audio: boolean;
  manual: boolean;
  entrega: EstadoEntrega | null;
  fallo: string | null;
  plantilla_nombre: string | null;
  midia?: TipoMidia | null;
  reacao?: string | null;
  reacao_cliente?: string | null;
  descricao?: string | null;
  responde_a?: string | null;
  editada?: boolean | null;
}

interface FilaVisita {
  hueco_id: string;
  lead_id: string;
  texto: string;
  nombre: string;
  perfil_nombre: string;
  prueba: boolean;
}

interface FilaNota {
  id: string;
  lead_id: string;
  texto: string;
  ts: number;
}

interface FilaTarea {
  id: string;
  lead_id: string;
  texto: string;
  vence: string | null;
  hecha: boolean;
  ts: number;
}

interface FilaActividad {
  id: string;
  lead_id: string;
  texto: string;
  ts: number;
}

interface FilaProyecto {
  id: string;
  foto: number;
  tipo: string;
  barrio: string;
  estado: EstadoObra;
  avance: number;
  descripcion: string;
  lead_id: string | null;
}

function aProyecto(f: FilaProyecto): Proyecto {
  return {
    id: f.id,
    foto: Number(f.foto),
    tipo: f.tipo,
    barrio: f.barrio,
    estado: f.estado,
    avance: Number(f.avance),
    descripcion: f.descripcion,
    ...(f.lead_id ? { leadId: f.lead_id } : {}),
  };
}

/** Devuelve false si esa obra no existe. La tabla se queda, aunque el panel de la v1.0 ya no la usa. */
export async function editarProyecto(id: string, cambios: CambiosProyecto): Promise<boolean> {
  const asignaciones: string[] = [];
  const valores: unknown[] = [];
  if (cambios.estado !== undefined) {
    valores.push(cambios.estado);
    asignaciones.push(`estado = $${valores.length}`);
  }
  if (cambios.avance !== undefined) {
    valores.push(cambios.avance);
    asignaciones.push(`avance = $${valores.length}`);
  }
  if (cambios.leadId !== undefined) {
    valores.push(cambios.leadId);
    asignaciones.push(`lead_id = $${valores.length}`);
  }
  if (!asignaciones.length) return (await filas("SELECT id FROM proyectos WHERE id = $1", [id])).length > 0;
  valores.push(id);
  const cambiada = (await ejecutar(`UPDATE proyectos SET ${asignaciones.join(", ")} WHERE id = $${valores.length}`, valores)) > 0;
  if (cambiada) avisarCambio("leads");
  return cambiada;
}

const global_ = globalThis as unknown as { __bd?: Promise<Conexion> };

/** Se conecta al primer uso: `next build` carga las rutas y no debe conectarse. */
function abrir(): Promise<Conexion> {
  global_.__bd ??= preparar().catch((error) => {
    // Sin internet, con la cadena mal puesta o con otro CRM abierto: la siguiente petición lo vuelve a intentar.
    global_.__bd = undefined;
    throw error;
  });
  return global_.__bd;
}

/**
 * Las opciones de los ejemplos cuando nadie las da: el arranque y el reinicio sin configuración.
 * La plantilla sigue la regla E1: con PLANTILLA o PLANTILLA_IDIOMA en .env, el cuerpo de esa plantilla.
 * No lee agente.md ni la caché de la configuración: se llama dentro de la transacción del arranque.
 */
function opcionesPorDefecto(): OpcionesSemilla {
  const plantilla =
    process.env.PLANTILLA || process.env.PLANTILLA_IDIOMA
      ? (CUERPOS_CONOCIDOS[process.env.PLANTILLA || "solicitud_recibida"] ?? CUERPO_POR_DEFECTO)
      : OPCIONES_POR_DEFECTO.plantilla;
  return { ...OPCIONES_POR_DEFECTO, negocio: process.env.NOMBRE_NEGOCIO || "Estudio de reformas", plantilla };
}

async function preparar(): Promise<Conexion> {
  const bd = await conectar();
  let sembrada = false;
  try {
    await bd.transaccion(async (c) => {
      await c.filas("SELECT pg_advisory_xact_lock($1)", [LLAVE_ESQUEMA]);
      for (const sentencia of ESQUEMA) await c.ejecutar(sentencia);
      // La primera vez no hay nada guardado: se crean los ejemplos. Después, nunca más al arrancar.
      if (await c.ejecutar("INSERT INTO ajustes (id, leads_prueba) VALUES (1, true) ON CONFLICT DO NOTHING")) {
        const o = opcionesPorDefecto();
        await insertarSemilla(c, crearSemilla(o.negocio, new Date(), o));
        await c.ejecutar("UPDATE ajustes SET ejemplos_de = $1 WHERE id = 1", [o.sector]);
        sembrada = true;
      }
    });
  } catch (error) {
    await bd.cerrar().catch(() => {});
    throw error;
  }
  if (sembrada) avisarCambio("leads");
  return bd;
}

async function filas<T>(sql: string, parametros: unknown[] = []): Promise<T[]> {
  return (await abrir()).filas<T>(sql, parametros);
}

async function ejecutar(sql: string, parametros: unknown[] = []): Promise<number> {
  return (await abrir()).ejecutar(sql, parametros);
}

async function transaccion(trabajo: (c: Consultas) => Promise<void>): Promise<void> {
  await (await abrir()).transaccion(trabajo);
}

/** El JSON va como texto y lo convierte Postgres (`$1::text::jsonb`): así los dos motores lo pasan igual. */
const json = (valor: unknown) => JSON.stringify(valor);

// ---- Lectura ----

function aMensaje(f: FilaMensaje): Mensaje {
  return {
    id: f.id,
    de: f.de,
    texto: f.texto,
    ts: Number(f.ts),
    ...(f.plantilla ? { plantilla: true } : {}),
    ...(f.audio ? { audio: true } : {}),
    ...(f.manual ? { manual: true } : {}),
    ...(f.entrega ? { entrega: f.entrega } : {}),
    ...(f.fallo ? { fallo: f.fallo } : {}),
    ...(f.plantilla_nombre ? { nombrePlantilla: f.plantilla_nombre } : {}),
    ...(f.midia ? { midia: f.midia } : {}),
    ...(f.reacao ? { reacao: f.reacao } : {}),
    ...(f.reacao_cliente ? { reacaoCliente: f.reacao_cliente } : {}),
    ...(f.descricao ? { descricao: f.descricao } : {}),
    ...(f.responde_a ? { respondeA: f.responde_a } : {}),
    ...(f.editada ? { editada: true } : {}),
  };
}

function aReserva(f: FilaVisita): Reserva {
  return {
    huecoId: f.hueco_id,
    texto: f.texto,
    leadId: f.lead_id,
    nombre: f.nombre,
    perfilNombre: f.perfil_nombre,
    ...(f.prueba ? { prueba: true } : {}),
  };
}

function aNota(f: FilaNota): Nota {
  return { id: f.id, texto: f.texto, ts: Number(f.ts) };
}

function aTarea(f: FilaTarea): Tarea {
  return { id: f.id, texto: f.texto, hecha: f.hecha, ts: Number(f.ts), ...(f.vence ? { vence: f.vence } : {}) };
}

function aActividad(f: FilaActividad): Actividad {
  return { id: f.id, texto: f.texto, ts: Number(f.ts) };
}

function aLead(
  f: FilaLead,
  mensajes: Mensaje[],
  reserva?: Reserva,
  notas: Nota[] = [],
  tareas: Tarea[] = [],
  actividad: Actividad[] = [],
): Lead {
  const visita: Hueco | undefined = reserva && { id: reserva.huecoId, texto: reserva.texto };
  return {
    id: f.id,
    telefono: f.telefono,
    perfilId: f.perfil_id,
    perfilNombre: f.perfil_nombre,
    nombre: f.nombre,
    origen: f.origen,
    estado: f.estado,
    datos: f.datos,
    mensajes,
    creadoEn: Number(f.creado_en),
    actualizadoEn: Number(f.actualizado_en),
    cambioEstadoEn: Number(f.cambio_estado_en),
    huecosOfrecidos: f.huecos_ofrecidos,
    ...(f.email ? { email: f.email } : {}),
    ...(f.zona ? { zona: f.zona } : {}),
    ...(f.ms_primer_whatsapp !== null ? { msPrimerWhatsApp: Number(f.ms_primer_whatsapp) } : {}),
    ...(visita ? { visita } : {}),
    ...(f.motivo_persona ? { motivoPersona: f.motivo_persona } : {}),
    ...(f.motivo_spam ? { motivoSpam: f.motivo_spam } : {}),
    ...(f.presupuesto !== null ? { presupuesto: Number(f.presupuesto) } : {}),
    ...(f.cobrado !== null ? { cobrado: Number(f.cobrado) } : {}),
    ...(notas.length ? { notas } : {}),
    ...(tareas.length ? { tareas } : {}),
    ...(f.etiquetas.length ? { etiquetas: f.etiquetas } : {}),
    ...(f.ejemplo ? { ejemplo: true } : {}),
    ...(actividad.length ? { actividad } : {}),
    ...(f.silenciado_en != null ? { silenciadoEn: Number(f.silenciado_en) } : {}),
    ...(f.fuente ? { fuente: f.fuente } : {}),
    ...(f.ms_primera_respuesta != null ? { msPrimeraRespuesta: Number(f.ms_primera_respuesta) } : {}),
    ...(f.cierre ? { cierre: f.cierre } : {}),
    ...(f.cierre_en != null ? { cierreEn: Number(f.cierre_en) } : {}),
    ...(f.motivo_cierre ? { motivoCierre: f.motivo_cierre } : {}),
    ...(f.vuelta_vista_en != null ? { vueltaVistaEn: Number(f.vuelta_vista_en) } : {}),
    ...(f.mensagens_por_responder != null ? { mensagensPorResponder: Number(f.mensagens_por_responder) } : {}),
  };
}

export async function leerReservas(): Promise<Reserva[]> {
  return (await filas<FilaVisita>("SELECT * FROM visitas ORDER BY hueco_id")).map(aReserva);
}

export async function leerLead(id: string): Promise<Lead | undefined> {
  const [[fila], mensajes, [visita], notas, tareas, actividad] = await Promise.all([
    filas<FilaLead>("SELECT * FROM leads WHERE id = $1", [id]),
    filas<FilaMensaje>("SELECT * FROM mensajes WHERE lead_id = $1 ORDER BY orden", [id]),
    filas<FilaVisita>("SELECT * FROM visitas WHERE lead_id = $1", [id]),
    filas<FilaNota>("SELECT * FROM notas WHERE lead_id = $1 ORDER BY ts, id", [id]),
    filas<FilaTarea>("SELECT * FROM tareas WHERE lead_id = $1 ORDER BY ts, id", [id]),
    filas<FilaActividad>("SELECT * FROM actividad WHERE lead_id = $1 ORDER BY ts, id", [id]),
  ]);
  if (!fila) return undefined;
  return aLead(
    fila,
    mensajes.map(aMensaje),
    visita && aReserva(visita),
    notas.map(aNota),
    tareas.map(aTarea),
    actividad.map(aActividad),
  );
}

interface FilaAjustes {
  leads_prueba: boolean;
  ejemplos_de: string | null;
  configuracion: unknown;
}

/**
 * Todo lo que enseña el panel y la configuración guardada, de una vez. De los ajustes nunca se leen
 * los logos ni las copias de las instrucciones: pueden pesar y el panel lee esto cada 3 s.
 */
export async function leerBdYGuardada(): Promise<{ bd: Bd; guardada: unknown }> {
  const [reservas, filasMensajes, filasLeads, filasNotas, filasTareas, filasActividad, filasProyectos, [fila]] = await Promise.all([
    leerReservas(),
    filas<FilaMensaje>("SELECT * FROM mensajes ORDER BY orden"),
    filas<FilaLead>("SELECT * FROM leads ORDER BY creado_en, id"),
    filas<FilaNota>("SELECT * FROM notas ORDER BY ts, id"),
    filas<FilaTarea>("SELECT * FROM tareas ORDER BY ts, id"),
    filas<FilaActividad>("SELECT * FROM actividad ORDER BY ts, id"),
    filas<FilaProyecto>("SELECT * FROM proyectos ORDER BY foto"),
    filas<FilaAjustes>("SELECT leads_prueba, ejemplos_de, configuracion FROM ajustes WHERE id = 1"),
  ]);
  const porLead = new Map(reservas.map((r) => [r.leadId, r]));
  const mensajes = new Map<string, Mensaje[]>();
  for (const f of filasMensajes) {
    const lista = mensajes.get(f.lead_id) ?? [];
    lista.push(aMensaje(f));
    mensajes.set(f.lead_id, lista);
  }
  const notas = new Map<string, Nota[]>();
  for (const f of filasNotas) notas.set(f.lead_id, [...(notas.get(f.lead_id) ?? []), aNota(f)]);
  const tareas = new Map<string, Tarea[]>();
  for (const f of filasTareas) tareas.set(f.lead_id, [...(tareas.get(f.lead_id) ?? []), aTarea(f)]);
  const actividad = new Map<string, Actividad[]>();
  for (const f of filasActividad) actividad.set(f.lead_id, [...(actividad.get(f.lead_id) ?? []), aActividad(f)]);
  const leads: Bd["leads"] = {};
  for (const f of filasLeads) {
    leads[f.id] = aLead(
      f,
      mensajes.get(f.id) ?? [],
      porLead.get(f.id),
      notas.get(f.id) ?? [],
      tareas.get(f.id) ?? [],
      actividad.get(f.id) ?? [],
    );
  }
  // Una base de antes de la v1.0 no sabe de qué sector son sus ejemplos: entonces eran siempre de reformas.
  const ejemplosDe = fila?.ejemplos_de || (Object.values(leads).some(esEjemplo) ? "reformas" : null);
  const ajustes: Ajustes = { leadsPrueba: fila?.leads_prueba === true, ...(ejemplosDe ? { ejemplosDe } : {}) };
  return { bd: { leads, reservas, ajustes, proyectos: filasProyectos.map(aProyecto) }, guardada: fila?.configuracion ?? {} };
}

/** Todo lo que enseña el panel. */
export async function leerBd(): Promise<Bd> {
  return (await leerBdYGuardada()).bd;
}

/** La configuración del negocio tal como está guardada, o `{}`. */
export async function leerConfiguracionGuardada(): Promise<unknown> {
  const [fila] = await filas<{ configuracion: unknown }>("SELECT configuracion FROM ajustes WHERE id = 1");
  return fila?.configuracion ?? {};
}

/**
 * Cambia la configuración guardada sin pisar otro cambio a la vez: lee con FOR UPDATE, aplica `f` y
 * guarda el resultado entero (nunca `||` ni `jsonb_set`: no llegan a las claves de dentro). Con
 * `o.renombrar`, en la misma transacción, el nombre del negocio de ese perfil en sus leads y visitas.
 */
export async function modificarConfiguracionGuardada(
  f: (actual: unknown) => ConfiguracionGuardada,
  o?: { renombrar?: { perfilId: string; nombre: string } },
): Promise<ConfiguracionGuardada> {
  let nueva: ConfiguracionGuardada | undefined;
  await transaccion(async (c) => {
    const [fila] = await c.filas<{ configuracion: unknown }>("SELECT configuracion FROM ajustes WHERE id = 1 FOR UPDATE");
    const resultado = f(fila?.configuracion ?? {});
    await c.ejecutar("UPDATE ajustes SET configuracion = $1::text::jsonb WHERE id = 1", [json(resultado)]);
    if (o?.renombrar) {
      const { perfilId, nombre } = o.renombrar;
      await c.ejecutar("UPDATE leads SET perfil_nombre = $2 WHERE perfil_id = $1", [perfilId, nombre]);
      await c.ejecutar(
        "UPDATE visitas v SET perfil_nombre = $2 FROM leads l WHERE v.lead_id = l.id AND l.perfil_id = $1",
        [perfilId, nombre],
      );
    }
    nueva = resultado;
  });
  avisarCambio("configuracion");
  if (o?.renombrar) avisarCambio("leads");
  return nueva as ConfiguracionGuardada;
}

/** Las copias de las instrucciones de cada perfil, por id de perfil. */
export async function leerCopiasInstrucciones(): Promise<CopiasInstrucciones> {
  const [fila] = await filas<{ instrucciones: unknown }>("SELECT instrucciones FROM ajustes WHERE id = 1");
  const copias = fila?.instrucciones;
  return copias && typeof copias === "object" && !Array.isArray(copias) ? (copias as CopiasInstrucciones) : {};
}

/** Guarda la copia de las instrucciones de un perfil; `null` la quita. */
export async function guardarCopiaInstrucciones(perfilId: string, copia: CopiaInstrucciones | null): Promise<void> {
  if (copia === null) {
    await ejecutar("UPDATE ajustes SET instrucciones = instrucciones - $1::text WHERE id = 1", [perfilId]);
  } else {
    if (copia.texto.length > LIMITES.copia) throw new Error("Las instrucciones guardadas no pueden pasar de 50.000 caracteres");
    await ejecutar("UPDATE ajustes SET instrucciones = jsonb_set(instrucciones, ARRAY[$1::text], $2::text::jsonb) WHERE id = 1", [
      perfilId,
      json(copia),
    ]);
  }
  avisarCambio("configuracion");
}

/** El logo de un perfil como data URL, o null. Va aparte de la configuración: pesa. */
export async function leerLogo(perfilId: string): Promise<string | null> {
  const [fila] = await filas<{ logo: string | null }>("SELECT logos ->> $1 AS logo FROM ajustes WHERE id = 1", [perfilId]);
  return fila?.logo ?? null;
}

/**
 * Guarda el logo de un perfil (`null` lo quita) y apunta su versión en la configuración, para que el
 * navegador no se quede con el de antes. La versión sale del contenido: otro logo, otra versión.
 */
export async function guardarLogo(perfilId: string, dataUrl: string | null): Promise<string | null> {
  const version = dataUrl === null ? null : createHash("sha1").update(dataUrl).digest("hex").slice(0, 12);
  await transaccion(async (c) => {
    const [fila] = await c.filas<{ configuracion: unknown }>("SELECT configuracion FROM ajustes WHERE id = 1 FOR UPDATE");
    if (dataUrl === null) await c.ejecutar("UPDATE ajustes SET logos = logos - $1::text WHERE id = 1", [perfilId]);
    else {
      await c.ejecutar("UPDATE ajustes SET logos = jsonb_set(logos, ARRAY[$1::text], to_jsonb($2::text)) WHERE id = 1", [
        perfilId,
        dataUrl,
      ]);
    }
    const guardada = normalizarGuardada(fila?.configuracion ?? {});
    const perfil = guardada.perfiles[perfilId];
    if (version) guardada.perfiles[perfilId] = { ...perfil, negocio: { ...perfil?.negocio, logoVersion: version } };
    else if (perfil?.negocio) {
      const { logoVersion: _quitada, ...negocio } = perfil.negocio;
      guardada.perfiles[perfilId] = { ...perfil, negocio };
    }
    guardada.rev += 1;
    await c.ejecutar("UPDATE ajustes SET configuracion = $1::text::jsonb WHERE id = 1", [json(guardada)]);
  });
  avisarCambio("configuracion");
  return version;
}

/** Vuelve a la configuración del preset: borra lo guardado, los logos y las copias de las instrucciones. */
export async function restablecerConfiguracion(): Promise<void> {
  await ejecutar("UPDATE ajustes SET configuracion = '{}'::jsonb, logos = '{}'::jsonb, instrucciones = '{}'::jsonb WHERE id = 1");
  avisarCambio("configuracion");
}

/** Cuántos leads son de ejemplo y cuántos de verdad. */
export async function contarEjemplos(): Promise<{ ejemplo: number; reales: number }> {
  const [fila] = await filas<{ ejemplo: number; reales: number }>(
    `SELECT count(*) FILTER (WHERE ejemplo OR origen = 'prueba') AS ejemplo,
       count(*) FILTER (WHERE NOT (ejemplo OR origen = 'prueba')) AS reales FROM leads`,
  );
  return { ejemplo: Number(fila?.ejemplo ?? 0), reales: Number(fila?.reales ?? 0) };
}

/** Si ya ha escrito algún cliente de verdad: los ejemplos y las pruebas no cuentan. */
export async function hayMensajeRealDeCliente(): Promise<boolean> {
  const [fila] = await filas<{ hay: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM mensajes m JOIN leads l ON l.id = m.lead_id
       WHERE m.de = 'cliente' AND NOT l.ejemplo AND l.origen <> 'prueba') AS hay`,
  );
  return fila?.hay === true;
}

/** Todo lo que se guarda de un cliente, para dárselo si lo pide (RGPD). null si no existe. */
export async function datosDeCliente(leadId: string): Promise<DatosDeCliente | null> {
  const [cliente, citas] = await Promise.all([
    leerLead(leadId),
    filas<FilaVisita>("SELECT * FROM visitas WHERE lead_id = $1 ORDER BY hueco_id", [leadId]),
  ]);
  if (!cliente) return null;
  return {
    formato: "crm-whatsapp/cliente@1",
    exportadoEn: new Date().toISOString(),
    negocio: cliente.perfilNombre,
    cliente,
    citas: citas.map(aReserva),
  };
}

/** Mensajes de clientes desde `desde`, con su número: para ver si un texto llega desde muchos móviles. */
export async function mensajesDeClientesDesde(desde: number): Promise<{ telefono: string; texto: string; ts: number }[]> {
  const lista = await filas<{ telefono: string; texto: string; ts: number }>(
    `SELECT l.telefono AS telefono, m.texto AS texto, m.ts AS ts FROM mensajes m JOIN leads l ON l.id = m.lead_id
     WHERE m.de = 'cliente' AND m.ts >= $1 ORDER BY m.orden`,
    [desde],
  );
  return lista.map((m) => ({ ...m, ts: Number(m.ts) }));
}

export async function contarLeads(): Promise<number> {
  const [fila] = await filas<{ total: number }>("SELECT COUNT(*) AS total FROM leads");
  return Number(fila.total);
}

// ---- Escritura ----

async function insertarMensaje(c: Consultas, leadId: string, m: Mensaje): Promise<boolean> {
  const nuevas = await c.ejecutar(
    `INSERT INTO mensajes (lead_id, id, de, texto, ts, plantilla, audio, manual, entrega, fallo, plantilla_nombre, midia, descricao, responde_a)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     ON CONFLICT DO NOTHING`,
    [leadId, m.id, m.de, m.texto, m.ts, !!m.plantilla, !!m.audio, !!m.manual, m.entrega ?? null, m.fallo ?? null, m.nombrePlantilla ?? null, m.midia ?? null, m.descricao ?? null, m.respondeA ?? null],
  );
  return nuevas > 0;
}

async function insertarNota(c: Consultas, leadId: string, n: Nota): Promise<void> {
  await c.ejecutar("INSERT INTO notas (id, lead_id, texto, ts) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING", [n.id, leadId, n.texto, n.ts]);
}

async function insertarTarea(c: Consultas, leadId: string, t: Tarea): Promise<void> {
  await c.ejecutar(
    "INSERT INTO tareas (id, lead_id, texto, vence, hecha, ts) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING",
    [t.id, leadId, t.texto, t.vence ?? null, t.hecha, t.ts],
  );
}

async function insertarLead(c: Consultas, lead: Lead): Promise<void> {
  const nuevo = await c.ejecutar(
    `INSERT INTO leads (id, telefono, perfil_id, perfil_nombre, nombre, email, zona, origen, estado, datos,
       huecos_ofrecidos, motivo_persona, motivo_spam, ms_primer_whatsapp, creado_en, actualizado_en, cambio_estado_en,
       presupuesto, cobrado, etiquetas, ejemplo, silenciado_en, fuente, ms_primera_respuesta, cierre, cierre_en,
       motivo_cierre, vuelta_vista_en, mensagens_por_responder)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text::jsonb, $11::text::jsonb, $12, $13, $14, $15, $16, $17, $18, $19,
       $20::text::jsonb, $21, $22, $23::text::jsonb, $24, $25, $26, $27, $28, $29)
     ON CONFLICT DO NOTHING`,
    [
      lead.id,
      lead.telefono,
      lead.perfilId,
      lead.perfilNombre,
      lead.nombre,
      lead.email ?? null,
      lead.zona ?? null,
      lead.origen,
      lead.estado,
      json(lead.datos),
      json(lead.huecosOfrecidos),
      lead.motivoPersona ?? null,
      lead.motivoSpam ?? null,
      lead.msPrimerWhatsApp ?? null,
      lead.creadoEn,
      lead.actualizadoEn,
      lead.cambioEstadoEn,
      lead.presupuesto ?? null,
      lead.cobrado ?? null,
      json(lead.etiquetas ?? []),
      lead.ejemplo === true,
      lead.silenciadoEn ?? null,
      lead.fuente ? json(lead.fuente) : null,
      lead.msPrimeraRespuesta ?? null,
      lead.cierre ?? null,
      lead.cierreEn ?? null,
      lead.motivoCierre ?? null,
      lead.vueltaVistaEn ?? null,
      lead.mensagensPorResponder ?? null,
    ],
  );
  if (!nuevo) return;
  for (const m of lead.mensajes) await insertarMensaje(c, lead.id, m);
  for (const n of lead.notas ?? []) await insertarNota(c, lead.id, n);
  for (const t of lead.tareas ?? []) await insertarTarea(c, lead.id, t);
  for (const a of lead.actividad ?? []) await registrarActividad(c, lead.id, a.id, a.texto, a.ts);
}

async function insertarVisita(c: Consultas, r: Reserva): Promise<void> {
  await c.ejecutar(
    "INSERT INTO visitas (hueco_id, lead_id, texto, nombre, perfil_nombre, prueba) VALUES ($1, $2, $3, $4, $5, $6)",
    [r.huecoId, r.leadId, r.texto, r.nombre, r.perfilNombre, !!r.prueba],
  );
}

/** Una tabla entera de una vez: las filas van como JSON y Postgres las abre con `jsonb_to_recordset`. */
async function insertarFilas(c: Consultas, sql: string, lista: object[]): Promise<void> {
  if (lista.length) await c.ejecutar(sql, [json(lista)]);
}

/**
 * Los ejemplos, en unas pocas sentencias por tabla y no una por fila: con Supabase cada viaje cuesta.
 * Todos van marcados como ejemplo y sus visitas como prueba. Lo que choque con algo que ya existe
 * (un lead con el mismo id, un hueco ocupado por una visita real) no entra, y los mensajes, notas y
 * demás de un lead que no ha entrado tampoco. Devuelve cuántos leads de ejemplo ha metido.
 */
async function insertarSemilla(c: Consultas, s: SemillaGenerada): Promise<number> {
  const lista = Object.values(s.leads);
  if (!lista.length) return 0;
  const nuevos = await c.filas<{ id: string }>(
    `INSERT INTO leads (id, telefono, perfil_id, perfil_nombre, nombre, email, zona, origen, estado, datos, huecos_ofrecidos,
       motivo_persona, motivo_spam, ms_primer_whatsapp, creado_en, actualizado_en, cambio_estado_en, presupuesto, cobrado,
       etiquetas, ejemplo, silenciado_en, fuente, ms_primera_respuesta, cierre, cierre_en, motivo_cierre, vuelta_vista_en)
     SELECT id, telefono, perfil_id, perfil_nombre, nombre, email, zona, origen, estado, datos, huecos_ofrecidos,
       motivo_persona, motivo_spam, ms_primer_whatsapp, creado_en, actualizado_en, cambio_estado_en, presupuesto, cobrado,
       etiquetas, true, silenciado_en, fuente, ms_primera_respuesta, cierre, cierre_en, motivo_cierre, vuelta_vista_en
     FROM jsonb_to_recordset($1::text::jsonb) AS x(id text, telefono text, perfil_id text, perfil_nombre text, nombre text,
       email text, zona text, origen text, estado text, datos jsonb, huecos_ofrecidos jsonb, motivo_persona text,
       motivo_spam text, ms_primer_whatsapp integer, creado_en bigint, actualizado_en bigint, cambio_estado_en bigint,
       presupuesto integer, cobrado integer, etiquetas jsonb, silenciado_en bigint, fuente jsonb,
       ms_primera_respuesta integer, cierre text, cierre_en bigint, motivo_cierre text, vuelta_vista_en bigint)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [
      json(
        lista.map((l) => ({
          id: l.id,
          telefono: l.telefono,
          perfil_id: l.perfilId,
          perfil_nombre: l.perfilNombre,
          nombre: l.nombre,
          email: l.email ?? null,
          zona: l.zona ?? null,
          origen: l.origen,
          estado: l.estado,
          datos: l.datos,
          huecos_ofrecidos: l.huecosOfrecidos,
          motivo_persona: l.motivoPersona ?? null,
          motivo_spam: l.motivoSpam ?? null,
          ms_primer_whatsapp: l.msPrimerWhatsApp ?? null,
          creado_en: l.creadoEn,
          actualizado_en: l.actualizadoEn,
          cambio_estado_en: l.cambioEstadoEn,
          presupuesto: l.presupuesto ?? null,
          cobrado: l.cobrado ?? null,
          etiquetas: l.etiquetas ?? [],
          silenciado_en: l.silenciadoEn ?? null,
          fuente: l.fuente ?? null,
          ms_primera_respuesta: l.msPrimeraRespuesta ?? null,
          cierre: l.cierre ?? null,
          cierre_en: l.cierreEn ?? null,
          motivo_cierre: l.motivoCierre ?? null,
          vuelta_vista_en: l.vueltaVistaEn ?? null,
        })),
      ),
    ],
  );
  const ids = new Set(nuevos.map((f) => f.id));
  const entran = lista.filter((l) => ids.has(l.id));

  // `n` es el orden de la conversación: la identidad `orden` se reparte en ese orden.
  let n = 0;
  await insertarFilas(
    c,
    `INSERT INTO mensajes (lead_id, id, de, texto, ts, plantilla, audio, manual, entrega, fallo, plantilla_nombre, midia, descricao, responde_a)
     SELECT lead_id, id, de, texto, ts, plantilla, audio, manual, entrega, fallo, plantilla_nombre, midia, descricao, responde_a
     FROM jsonb_to_recordset($1::text::jsonb) AS x(lead_id text, id text, de text, texto text, ts bigint, plantilla boolean,
       audio boolean, manual boolean, entrega text, fallo text, plantilla_nombre text, midia text, descricao text, responde_a text, n integer)
     ORDER BY n
     ON CONFLICT DO NOTHING`,
    entran.flatMap((l) =>
      l.mensajes.map((m) => ({
        lead_id: l.id,
        id: m.id,
        de: m.de,
        texto: m.texto,
        ts: m.ts,
        plantilla: !!m.plantilla,
        audio: !!m.audio,
        manual: !!m.manual,
        entrega: m.entrega ?? null,
        fallo: m.fallo ?? null,
        plantilla_nombre: m.nombrePlantilla ?? null,
        midia: m.midia ?? null,
        descricao: m.descricao ?? null,
        responde_a: m.respondeA ?? null,
        n: n++,
      })),
    ),
  );
  await insertarFilas(
    c,
    `INSERT INTO notas (id, lead_id, texto, ts)
     SELECT id, lead_id, texto, ts FROM jsonb_to_recordset($1::text::jsonb) AS x(id text, lead_id text, texto text, ts bigint)
     ON CONFLICT DO NOTHING`,
    entran.flatMap((l) => (l.notas ?? []).map((x) => ({ id: x.id, lead_id: l.id, texto: x.texto, ts: x.ts }))),
  );
  await insertarFilas(
    c,
    `INSERT INTO tareas (id, lead_id, texto, vence, hecha, ts)
     SELECT id, lead_id, texto, vence, hecha, ts
     FROM jsonb_to_recordset($1::text::jsonb) AS x(id text, lead_id text, texto text, vence text, hecha boolean, ts bigint)
     ON CONFLICT DO NOTHING`,
    entran.flatMap((l) =>
      (l.tareas ?? []).map((t) => ({ id: t.id, lead_id: l.id, texto: t.texto, vence: t.vence ?? null, hecha: t.hecha, ts: t.ts })),
    ),
  );
  await insertarFilas(
    c,
    `INSERT INTO actividad (id, lead_id, texto, ts)
     SELECT id, lead_id, texto, ts FROM jsonb_to_recordset($1::text::jsonb) AS x(id text, lead_id text, texto text, ts bigint)
     ON CONFLICT DO NOTHING`,
    entran.flatMap((l) => (l.actividad ?? []).map((a) => ({ id: a.id, lead_id: l.id, texto: a.texto, ts: a.ts }))),
  );
  await insertarFilas(
    c,
    `INSERT INTO visitas (hueco_id, lead_id, texto, nombre, perfil_nombre, prueba)
     SELECT hueco_id, lead_id, texto, nombre, perfil_nombre, true
     FROM jsonb_to_recordset($1::text::jsonb) AS x(hueco_id text, lead_id text, texto text, nombre text, perfil_nombre text)
     ON CONFLICT DO NOTHING`,
    s.reservas
      .filter((r) => ids.has(r.leadId))
      .map((r) => ({ hueco_id: r.huecoId, lead_id: r.leadId, texto: r.texto, nombre: r.nombre, perfil_nombre: r.perfilNombre })),
  );
  return entran.length;
}

/** Lo que cambia el equipo desde la ficha. Solo toca lo que trae: lo demás queda como lo dejó el asistente. */
async function editarFicha(c: Consultas, leadId: string, cambios: CambiosFicha): Promise<void> {
  if (cambios.nombre !== undefined) {
    await c.ejecutar("UPDATE leads SET nombre = $1 WHERE id = $2", [cambios.nombre, leadId]);
    // La agenda guarda el nombre junto a la visita.
    await c.ejecutar("UPDATE visitas SET nombre = $1 WHERE lead_id = $2", [cambios.nombre, leadId]);
  }
  if (cambios.email !== undefined) await c.ejecutar("UPDATE leads SET email = $1 WHERE id = $2", [cambios.email, leadId]);
  if (cambios.zona !== undefined) await c.ejecutar("UPDATE leads SET zona = $1 WHERE id = $2", [cambios.zona, leadId]);
  if (cambios.presupuesto !== undefined) await c.ejecutar("UPDATE leads SET presupuesto = $1 WHERE id = $2", [cambios.presupuesto, leadId]);
  if (cambios.cobrado !== undefined) await c.ejecutar("UPDATE leads SET cobrado = $1 WHERE id = $2", [cambios.cobrado, leadId]);
  if (cambios.etiquetas !== undefined) await c.ejecutar("UPDATE leads SET etiquetas = $1::text::jsonb WHERE id = $2", [json(cambios.etiquetas), leadId]);
  for (const [campo, valor] of Object.entries(cambios.datos ?? {})) {
    if (valor === null) await c.ejecutar("UPDATE leads SET datos = datos - $1::text WHERE id = $2", [campo, leadId]);
    else await c.ejecutar("UPDATE leads SET datos = datos || jsonb_build_object($1::text, $2::text) WHERE id = $3", [campo, valor, leadId]);
  }
}

/** La línea de tiempo de la ficha. Con id fijo cuando viene del asistente: repetir un lote no la duplica. */
async function registrarActividad(c: Consultas, leadId: string, id: string, texto: string, ts: number): Promise<void> {
  await c.ejecutar("INSERT INTO actividad (id, lead_id, texto, ts) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING", [id, leadId, texto, ts]);
}

async function visitaActual(c: Consultas, leadId: string): Promise<string | undefined> {
  const [fila] = await c.filas<{ texto: string }>("SELECT texto FROM visitas WHERE lead_id = $1", [leadId]);
  return fila?.texto;
}

/** Qué ha cambiado en la ficha, en palabras: «Ficha editada: presupuesto, etiquetas». */
function textoFicha(cambios: CambiosFicha): string {
  const campos = [
    cambios.nombre !== undefined && "nombre",
    cambios.email !== undefined && "email",
    cambios.zona !== undefined && "zona",
    cambios.presupuesto !== undefined && "presupuesto",
    cambios.cobrado !== undefined && "cobrado",
    cambios.etiquetas !== undefined && "etiquetas",
    ...Object.keys(cambios.datos ?? {}),
  ].filter((campo): campo is string => typeof campo === "string");
  return `Ficha editada: ${campos.join(", ")}`;
}

function textoEstado(estado: EstadoLead, motivo?: string): string {
  const base = estado === "persona" ? "Pasado a persona" : estado === "spam" ? "Marcado como spam" : `Estado: ${NOMBRE_ETAPA[estado]}`;
  return motivo ? `${base}: ${motivo}` : base;
}

/** El motivo cuando el dueño pasa un lead a sí mismo o lo marca como publicidad sin decir por qué. */
const MOTIVO_PERSONA_PANEL = "Lo llevas tú desde el panel";
const MOTIVO_SPAM_PANEL = "Lo has marcado tú como publicidad";

/** A dónde vuelve un lead que sale de «persona» o de spam: a su cita, a su conversación o a nuevo. */
const ETAPA_DE_VUELTA = `CASE
  WHEN EXISTS (SELECT 1 FROM visitas v WHERE v.lead_id = leads.id) THEN 'visita'
  WHEN EXISTS (SELECT 1 FROM mensajes m WHERE m.lead_id = leads.id AND m.de = 'cliente') THEN 'conversacion'
  ELSE 'nuevo' END`;

/** Lo mismo que la mutación `cancelar`, pero solo si tiene cita. Devuelve si la había. */
async function anularVisita(c: Consultas, leadId: string, ts: number): Promise<boolean> {
  const anterior = await visitaActual(c, leadId);
  if (!anterior) return false;
  await c.ejecutar("DELETE FROM visitas WHERE lead_id = $1", [leadId]);
  await c.ejecutar("UPDATE leads SET actualizado_en = $1 WHERE id = $2", [ts, leadId]);
  await registrarActividad(c, leadId, `anulada-${leadId}-${ts}`, `Visita anulada: ${anterior}`, ts);
  return true;
}

type MutacionCierre = Extract<Mutacion, { t: "cierre" }>;
type MutacionEtapa = Extract<Mutacion, { t: "etapa" }>;

/** El cierre lo decide el dueño. Un lead marcado como publicidad no se cierra. */
async function aplicarCierre(c: Consultas, m: MutacionCierre): Promise<void> {
  const { leadId, ts } = m;
  if (m.accion === "si" || m.accion === "no") {
    let cerrado: number;
    if (m.accion === "si") {
      const valores: unknown[] = [m.importe, ts, leadId];
      // `cobrado` solo se toca si viene: null lo borra; sin él, se queda como estaba.
      if (m.cobrado !== undefined) valores.push(m.cobrado);
      cerrado = await c.ejecutar(
        `UPDATE leads SET presupuesto = $1, cierre = 'si', cierre_en = $2, motivo_cierre = NULL, vuelta_vista_en = NULL
           ${m.cobrado !== undefined ? ", cobrado = $4" : ""}
         WHERE id = $3 AND estado <> 'spam'`,
        valores,
      );
      if (cerrado > 0) {
        await registrarActividad(c, leadId, `cierre-${leadId}-${ts}`, `Ha dicho que sí · ${formatoImporte(m.importe, m.moneda ?? "EUR")}`, ts);
      }
    } else {
      cerrado = await c.ejecutar(
        `UPDATE leads SET cierre = 'no', motivo_cierre = $1, cierre_en = $2, vuelta_vista_en = NULL
         WHERE id = $3 AND estado <> 'spam'`,
        [m.motivo, ts, leadId],
      );
      if (cerrado > 0) {
        await registrarActividad(c, leadId, `cierre-${leadId}-${ts}`, `No sigue · ${m.motivo}`, ts);
        // Como cuando el asistente anula: la cita se va y, si estaba en «visita», vuelve a la conversación.
        if (m.anularCita && (await anularVisita(c, leadId, ts))) {
          const vuelta = await c.ejecutar(
            "UPDATE leads SET estado = 'conversacion', actualizado_en = $1, cambio_estado_en = $1 WHERE id = $2 AND estado = 'visita'",
            [ts, leadId],
          );
          if (vuelta > 0) await registrarActividad(c, leadId, `estado-${leadId}-${ts}`, textoEstado("conversacion"), ts);
        }
      }
    }
    if (cerrado > 0 && m.nota) {
      const nota: Nota = { id: `cierre-${leadId}-${ts}`, texto: m.nota, ts };
      await insertarNota(c, leadId, nota);
      await registrarActividad(c, leadId, `nota-${nota.id}`, `Nota interna: ${recortar(nota.texto, 60)}`, ts);
    }
  } else if (m.accion === "reabrir") {
    // La cita que se anuló al cerrar no vuelve: el hueco puede tenerlo ya otro.
    const reabierto = await c.ejecutar(
      "UPDATE leads SET cierre = NULL, cierre_en = NULL, motivo_cierre = NULL, vuelta_vista_en = NULL WHERE id = $1 AND cierre IS NOT NULL",
      [leadId],
    );
    if (reabierto > 0) await registrarActividad(c, leadId, `reabierto-${leadId}-${ts}`, "Reabierto", ts);
  } else {
    await c.ejecutar("UPDATE leads SET vuelta_vista_en = $1 WHERE id = $2 AND cierre IS NOT NULL", [ts, leadId]);
  }
}

/** Lo que el dueño cambia de etapa a mano. Una transición que no toca no cambia nada ni deja línea. */
async function aplicarEtapa(c: Consultas, m: MutacionEtapa): Promise<void> {
  const { leadId, ts } = m;
  if (m.a === "persona") {
    const motivo = m.motivo || null;
    const cambio = await c.ejecutar(
      `UPDATE leads SET estado = 'persona', motivo_persona = COALESCE($1, '${MOTIVO_PERSONA_PANEL}'), actualizado_en = $2, cambio_estado_en = $2
       WHERE id = $3 AND estado IN ('nuevo', 'conversacion', 'visita')`,
      [motivo, ts, leadId],
    );
    if (cambio > 0) await registrarActividad(c, leadId, `estado-${leadId}-${ts}`, textoEstado("persona", motivo ?? MOTIVO_PERSONA_PANEL), ts);
  } else if (m.a === "asistente") {
    // El único camino para salir de «persona»: la mutación `estado` del asistente no puede.
    const cambio = await c.ejecutar(
      `UPDATE leads SET estado = ${ETAPA_DE_VUELTA}, motivo_persona = NULL, mensagens_por_responder = 0, actualizado_en = $1, cambio_estado_en = $1
       WHERE id = $2 AND estado = 'persona'`,
      [ts, leadId],
    );
    if (cambio > 0) await registrarActividad(c, leadId, `etapa-${leadId}-${ts}`, "Devuelto a tu asistente", ts);
  } else if (m.a === "spam") {
    const motivo = m.motivo || null;
    const cambio = await c.ejecutar(
      `UPDATE leads SET estado = 'spam', motivo_spam = COALESCE($1, '${MOTIVO_SPAM_PANEL}'), mensagens_por_responder = 0, actualizado_en = $2, cambio_estado_en = $2
       WHERE id = $3 AND estado IN ('nuevo', 'conversacion', 'visita', 'persona')`,
      [motivo, ts, leadId],
    );
    if (cambio > 0) {
      await registrarActividad(c, leadId, `estado-${leadId}-${ts}`, textoEstado("spam", motivo ?? MOTIVO_SPAM_PANEL), ts);
      if (m.anularCita) await anularVisita(c, leadId, ts);
    }
  } else {
    const cambio = await c.ejecutar(
      `UPDATE leads SET estado = ${ETAPA_DE_VUELTA}, actualizado_en = $1, cambio_estado_en = $1 WHERE id = $2 AND estado = 'spam'`,
      [ts, leadId],
    );
    if (cambio > 0) await registrarActividad(c, leadId, `etapa-${leadId}-${ts}`, "No es publicidad", ts);
  }
}

/** Borra un cliente y todo lo suyo (RGPD). Hijos primero, por si un esquema futuro no los borra en cascada. */
async function borrarLead(c: Consultas, leadId: string): Promise<boolean> {
  for (const tabla of ["mensajes", "notas", "tareas", "actividad", "visitas"]) {
    await c.ejecutar(`DELETE FROM ${tabla} WHERE lead_id = $1`, [leadId]);
  }
  return (await c.ejecutar("DELETE FROM leads WHERE id = $1", [leadId])) > 0;
}

/**
 * `bloqueados` son los leads de este lote que ya se han encontrado y bloqueado: siguen así hasta el
 * final, así que no hace falta volver a pedirlo en cada cambio. Lo que cambia el panel y lo que
 * guarda el asistente a la vez no se pisan. `borrados`, los que este lote ya ha borrado: lo que
 * venga después para ellos no se aplica.
 */
interface EstadoLote {
  bloqueados: Set<string>;
  borrados: Set<string>;
}

async function aplicar(c: Consultas, m: Mutacion, lote: EstadoLote): Promise<void> {
  if (m.t === "lead") {
    if (lote.borrados.has(m.lead.id)) return;
    // Volver a rellenar el formulario empieza de cero (es un consentimiento nuevo). Un mensaje de WhatsApp
    // o un cliente añadido a mano no pisan lo que haya.
    if (m.lead.origen === "formulario") await c.ejecutar("DELETE FROM leads WHERE id = $1", [m.lead.id]);
    await insertarLead(c, m.lead);
    return;
  }

  const leadId = m.t === "reserva" ? m.reserva.leadId : m.t === "pedido" ? m.entrega.leadId : m.leadId;
  if (lote.borrados.has(leadId)) return;
  if (!lote.bloqueados.has(leadId)) {
    const [lead] = await c.filas("SELECT id FROM leads WHERE id = $1 FOR UPDATE", [leadId]);
    // Lo que llegue tarde tras un reinicio ya no tiene a quién aplicarse.
    if (!lead) return;
    lote.bloqueados.add(leadId);
  }

  if (m.t === "pedido") {
    await guardarPedido(c, m.entrega, m.origem);
    return;
  }
  if (m.t === "pedidoCancelar") {
    const n = await c.ejecutar(
      "UPDATE entregas_domicilio SET estado = 'cancelada', motivo = $1, actualizado_en = $2 WHERE lead_id = $3 AND estado = 'agendada'",
      [m.motivo ?? "Cancelada pelo cliente", m.ts, leadId],
    );
    if (n > 0) await registrarActividad(c, leadId, `pedido-cancelado-${leadId}-${m.ts}`, "Entrega cancelada", m.ts);
    return;
  }
  if (m.t === "mensaje") {
    // O contador por responder mexe-se aqui, uma vez por mensagem nova real (duplicado do webhook
    // não entra: insertarMensaje devolve false). Cliente soma um; resposta manual abate um;
    // resposta do assistente zera, salvo se o cliente já está à espera da equipa («persona»):
    // aí quem tem de responder é a equipa e o contador não baixa com o assistente.
    const [antes] = await c.filas<{ estado: string; mensagens_por_responder: number | null }>(
      "SELECT estado, mensagens_por_responder FROM leads WHERE id = $1",
      [leadId],
    );
    if (await insertarMensaje(c, leadId, m.mensaje)) {
      let base = antes?.mensagens_por_responder ?? null;
      if (base === null) {
        // Lead antigo sem contador guardado: parte do derivado das mensagens que já lá estavam
        // (todas menos a que acabou de entrar).
        const previas = await c.filas<{ de: Mensaje["de"]; manual: boolean }>(
          "SELECT de, manual FROM mensajes WHERE lead_id = $1 AND id <> $2 ORDER BY orden",
          [leadId, m.mensaje.id],
        );
        base = contadorDerivado(previas as Mensaje[]);
      }
      const msg = m.mensaje;
      const contador =
        msg.de === "cliente" ? base + 1 : msg.manual ? Math.max(0, base - 1) : antes?.estado === "persona" ? base : 0;
      await c.ejecutar("UPDATE leads SET actualizado_en = $1, mensagens_por_responder = $2 WHERE id = $3", [msg.ts, contador, leadId]);
    }
  } else if (m.t === "dato") {
    await c.ejecutar(
      "UPDATE leads SET datos = datos || jsonb_build_object($1::text, $2::text), actualizado_en = $3 WHERE id = $4",
      [m.campo, m.valor, m.ts, leadId],
    );
  } else if (m.t === "huecos") {
    await c.ejecutar("UPDATE leads SET huecos_ofrecidos = $1::text::jsonb WHERE id = $2", [json(m.huecos), leadId]);
  } else if (m.t === "ficha") {
    await editarFicha(c, leadId, m.cambios);
    await registrarActividad(c, leadId, crypto.randomUUID(), textoFicha(m.cambios), Date.now());
  } else if (m.t === "cancelar") {
    const anterior = await visitaActual(c, leadId);
    await c.ejecutar("DELETE FROM visitas WHERE lead_id = $1", [leadId]);
    await c.ejecutar("UPDATE leads SET actualizado_en = $1 WHERE id = $2", [m.ts, leadId]);
    if (anterior) await registrarActividad(c, leadId, `anulada-${leadId}-${m.ts}`, `Visita anulada: ${anterior}`, m.ts);
  } else if (m.t === "estado") {
    // Cada motivo va a su columna: el de spam y el de pasar a persona no se pisan. Pasar a persona
    // es definitivo: una respuesta del asistente que ya estaba en curso no lo saca de ahí.
    const columna = m.estado === "spam" ? "motivo_spam" : "motivo_persona";
    const cambio = await c.ejecutar(
      `UPDATE leads SET estado = $1, ${columna} = COALESCE($2, ${columna}), actualizado_en = $3, cambio_estado_en = $3
       WHERE id = $4 AND estado <> $1 AND estado <> 'persona'`,
      [m.estado, m.motivo ?? null, m.ts, leadId],
    );
    if (cambio > 0) await registrarActividad(c, leadId, `estado-${leadId}-${m.ts}`, textoEstado(m.estado, m.motivo), m.ts);
  } else if (m.t === "nota") {
    await insertarNota(c, leadId, m.nota);
    await registrarActividad(c, leadId, `nota-${m.nota.id}`, `Nota interna: ${recortar(m.nota.texto, 60)}`, m.nota.ts);
  } else if (m.t === "tarea") {
    await insertarTarea(c, leadId, m.tarea);
    await registrarActividad(c, leadId, `tarea-${m.tarea.id}`, `Tarea añadida: ${m.tarea.texto}`, m.tarea.ts);
  } else if (m.t === "tareaCambio") {
    // Siempre por lead_id: una tarea de otro lead no se toca aunque llegue el id.
    if (m.borrar) {
      const borradas = await c.ejecutar("DELETE FROM tareas WHERE id = $1 AND lead_id = $2", [m.tareaId, leadId]);
      if (borradas > 0) await registrarActividad(c, leadId, crypto.randomUUID(), "Tarea borrada", Date.now());
    } else if (m.hecha !== undefined) {
      const cambiadas = await c.ejecutar("UPDATE tareas SET hecha = $1 WHERE id = $2 AND lead_id = $3", [m.hecha, m.tareaId, leadId]);
      if (cambiadas > 0) await registrarActividad(c, leadId, crypto.randomUUID(), m.hecha ? "Tarea hecha" : "Tarea reabierta", Date.now());
    }
  } else if (m.t === "reserva") {
    const anterior = await visitaActual(c, leadId);
    await c.ejecutar("DELETE FROM visitas WHERE lead_id = $1", [leadId]);
    await insertarVisita(c, m.reserva);
    await c.ejecutar("UPDATE leads SET actualizado_en = $1 WHERE id = $2", [m.ts, leadId]);
    const nueva = m.reserva.texto;
    if (anterior !== nueva) {
      const texto = anterior ? `Visita cambiada: de ${anterior} a ${nueva}` : `Visita reservada: ${nueva}`;
      await registrarActividad(c, leadId, `reserva-${leadId}-${m.ts}`, texto, m.ts);
    }
  } else if (m.t === "silencio") {
    // Se puede volver a silenciar después de levantarlo: cada vez es una línea nueva.
    const cambio = await c.ejecutar(
      "UPDATE leads SET silenciado_en = COALESCE(silenciado_en, $1), actualizado_en = $1 WHERE id = $2 AND silenciado_en IS NULL",
      [m.ts, leadId],
    );
    if (cambio > 0) await registrarActividad(c, leadId, `silencio-${leadId}-${m.ts}`, "Ha pedido que no le escribamos", m.ts);
  } else if (m.t === "permitir") {
    const cambio = await c.ejecutar(
      "UPDATE leads SET silenciado_en = NULL, actualizado_en = $1 WHERE id = $2 AND silenciado_en IS NOT NULL",
      [m.ts, leadId],
    );
    if (cambio > 0) {
      const texto = m.por === "cliente" ? "Ha vuelto a escribir: se le puede contestar" : "Se le puede volver a escribir: lo has decidido tú";
      await registrarActividad(c, leadId, `permitir-${leadId}-${m.ts}`, texto, m.ts);
    }
  } else if (m.t === "cierre") {
    await aplicarCierre(c, m);
  } else if (m.t === "etapa") {
    await aplicarEtapa(c, m);
  } else if (m.t === "borrar") {
    if (await borrarLead(c, leadId)) lote.borrados.add(leadId);
    lote.bloqueados.delete(leadId);
  } else if (m.t === "actividad") {
    await registrarActividad(c, leadId, m.id, m.texto, m.ts);
  } else if (m.t === "fuente") {
    // Un clic de anuncio nuevo manda sobre la fuente anterior (es la conversación que vale ahora),
    // pero se mezcla con lo que hubiera: no se pierde, por ejemplo, la campaña de la web.
    await c.ejecutar(
      "UPDATE leads SET fuente = COALESCE(fuente, '{}'::jsonb) || $1::text::jsonb, actualizado_en = $2 WHERE id = $3",
      [json(m.fuente), m.ts, leadId],
    );
  } else if (m.t === "respuesta") {
    await c.ejecutar("UPDATE leads SET ms_primera_respuesta = $1 WHERE id = $2 AND ms_primera_respuesta IS NULL", [m.ms, leadId]);
  }
}

// ---- Entregas a domicilio ----

interface FilaEntregaDomicilio {
  id: string;
  lead_id: string;
  nombre: string;
  telefono: string;
  producto: string;
  cantidad: number;
  precio: number;
  subtotal: number;
  zona: string | null;
  taxa: number;
  total: number;
  dia: string;
  hora: string;
  local: string;
  local_por_confirmar: boolean;
  estado: EstadoEntregaDomicilio;
  motivo: string | null;
  pagamento: Pagamento | null;
  pagamentos?: Partial<ReparticaoPagamento> | null;
  audio: string | null;
  entregador?: string | null;
  taxa_extra?: number | null;
  itens?: ItemEntrega[] | null;
  confirmado_em?: string | number | null;
  desfazer?: DesfazerEntrega | null;
  creado_en: string | number;
  actualizado_en: string | number;
}

/** O que o botão Desfazer precisa de repor, e o estado em que a entrega tem de estar para valer. */
interface DesfazerEntrega {
  antes: { estado: EstadoEntregaDomicilio; dia: string; hora: string; motivo: string | null; pagamento: Pagamento | null; pagamentos?: Partial<ReparticaoPagamento> | null; entregador: string | null; confirmadoEm: number | null };
  esperado: { estado: EstadoEntregaDomicilio; dia: string; hora: string };
  novaId: string | null;
  ts: number;
}

const ESTADOS_FECHADOS: EstadoEntregaDomicilio[] = ["entregue", "cancelada", "remarcada", "imprevisto"];

function aEntregaDomicilio(f: FilaEntregaDomicilio): EntregaDomicilio {
  return {
    id: f.id,
    leadId: f.lead_id,
    nombre: f.nombre,
    telefono: f.telefono,
    producto: f.producto,
    cantidad: f.cantidad,
    precio: f.precio,
    itens: itensDaEntrega({ producto: f.producto, cantidad: f.cantidad, precio: f.precio, itens: f.itens ?? undefined }),
    subtotal: f.subtotal,
    zona: f.zona,
    taxa: f.taxa,
    total: f.total,
    dia: f.dia,
    hora: f.hora,
    local: f.local,
    localPorConfirmar: f.local_por_confirmar,
    estado: f.estado,
    motivo: f.motivo,
    pagamento: f.pagamento,
    pagamentos: f.pagamentos ?? null,
    audio: f.audio,
    entregador: f.entregador ?? null,
    taxaExtra: Number(f.taxa_extra ?? 0),
    confirmadoEm: f.confirmado_em == null ? null : Number(f.confirmado_em),
    lembreteEstado: null,
    desfazer: f.desfazer?.antes
      ? { anterior: f.desfazer.antes.estado, diaAnterior: f.desfazer.antes.dia, horaAnterior: f.desfazer.antes.hora, ts: f.desfazer.ts }
      : null,
    creadoEn: Number(f.creado_en),
    actualizadoEn: Number(f.actualizado_en),
  };
}

/** Un pedido nuevo o el mismo pedido corregido. Solo hay un pedido «agendada» por cliente: el nuevo sustituye al anterior. */
async function guardarPedido(c: Consultas, e: EntregaDomicilio, origem?: "analise" | "assistente" | "manual"): Promise<void> {
  const [antes] = await c.filas<FilaEntregaDomicilio>("SELECT * FROM entregas_domicilio WHERE id = $1 FOR UPDATE", [e.id]);
  // Uma entrega eliminada à mão no painel não volta: nem por um snapshot velho com o mesmo id,
  // nem pela análise da conversa a reler o acordo antigo no mesmo dia/hora/produto. Um pedido
  // novo a sério (assistente/manual/recepcionista) tem id novo e continua a poder entrar.
  const [eliminada] = await c.filas<{ id: string }>(
    `SELECT id FROM entregas_eliminadas WHERE id = $1
       OR ($2 = 'analise' AND lead_id = $3 AND dia = $4 AND lower(producto) = lower($5)
           AND (hora = $6 OR hora = '' OR $6 = '')) LIMIT 1`,
    [e.id, origem ?? "", e.leadId, e.dia, e.producto, e.hora],
  );
  if (eliminada) return;
  // Uma entrega fechada não ressuscita por um snapshot velho: a IA/análise leu-a «agendada» e,
  // enquanto o modelo pensava, a equipa/entregador entregou, cancelou ou remarcou. Reutilizar o
  // mesmo id com estado «agendada» pisava o fecho (ficava entregue e agendada ao mesmo tempo).
  // A correção manual continua a poder mudar o estado (editarEntregaDomicilio, PR #15).
  if (antes && ESTADOS_FECHADOS.includes(antes.estado) && e.estado === "agendada") return;
  // A análise da conversa infere do histórico: depois de entregue/cancelada/remarcada, reler a
  // conversa antiga fazia-a «agendar» outra vez o mesmo dia/hora/produto, criando uma duplicada
  // agendada ao lado da fechada. Inferência não recria um acordo já fechado no mesmo horário;
  // um pedido novo a sério entra pelo assistente, pelo painel/entregador ou pela recepcionista.
  if (origem === "analise" && e.estado === "agendada" && (!antes || antes.dia !== e.dia || antes.hora !== e.hora)) {
    const [fechada] = await c.filas<{ id: string }>(
      `SELECT id FROM entregas_domicilio WHERE lead_id = $1 AND id <> $2 AND dia = $3
         AND estado IN ('entregue', 'cancelada', 'remarcada', 'imprevisto')
         AND lower(producto) = lower($4) AND (hora = $5 OR hora = '' OR $5 = '') LIMIT 1`,
      [e.leadId, e.id, e.dia, e.producto, e.hora],
    );
    if (fechada) return;
  }
  // A IA/análise só conhece um produto: reler a conversa não pode apagar os adicionais que a
  // equipa/entregador juntaram à mão. Sem itens no snapshot e com vários guardados, ficam os
  // guardados (produto, quantidades e subtotal) e só dia/hora/local/taxa acompanham.
  if (antes && !e.itens && Array.isArray(antes.itens) && antes.itens.length > 1) {
    e = { ...e, producto: antes.producto, cantidad: antes.cantidad, precio: antes.precio, itens: antes.itens, subtotal: antes.subtotal, total: antes.subtotal + e.taxa + Number(antes.taxa_extra ?? 0) };
  }
  // A taxa adicional era do local anterior: se a conversa/IA muda o local ou a zona, ela sai
  // do total e do resumo do entregador (que deriva da entrega). Mesmo local: fica como estava.
  const mudouLocal = !!antes && (antes.local !== e.local || antes.zona !== e.zona);
  const taxaExtraFinal = antes ? (mudouLocal ? 0 : Number(antes.taxa_extra ?? 0)) : (e.taxaExtra ?? 0);
  if (antes) e = { ...e, taxaExtra: taxaExtraFinal, total: e.subtotal + e.taxa + taxaExtraFinal };
  if (!antes) {
    await c.ejecutar(
      "UPDATE entregas_domicilio SET estado = 'cancelada', motivo = 'Substituída por outra marcação', actualizado_en = $1 WHERE lead_id = $2 AND estado = 'agendada'",
      [e.actualizadoEn, e.leadId],
    );
  }
  await c.ejecutar(
    `INSERT INTO entregas_domicilio (id, lead_id, nombre, telefono, producto, cantidad, precio, subtotal, zona, taxa, total, dia, hora, local,
       local_por_confirmar, estado, motivo, pagamento, audio, creado_en, actualizado_en, entregador, itens, taxa_extra, pagamentos)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23::jsonb, $24, $25::jsonb)
     ON CONFLICT (id) DO UPDATE SET producto = EXCLUDED.producto, cantidad = EXCLUDED.cantidad, precio = EXCLUDED.precio, itens = EXCLUDED.itens,
       subtotal = EXCLUDED.subtotal, zona = EXCLUDED.zona, taxa = EXCLUDED.taxa, taxa_extra = EXCLUDED.taxa_extra,
       total = EXCLUDED.total, dia = EXCLUDED.dia,
       hora = EXCLUDED.hora, local = EXCLUDED.local, local_por_confirmar = EXCLUDED.local_por_confirmar, estado = EXCLUDED.estado,
       confirmado_em = CASE WHEN entregas_domicilio.dia <> EXCLUDED.dia OR entregas_domicilio.hora <> EXCLUDED.hora THEN NULL ELSE entregas_domicilio.confirmado_em END,
       motivo = EXCLUDED.motivo, pagamento = EXCLUDED.pagamento, pagamentos = EXCLUDED.pagamentos, audio = EXCLUDED.audio, actualizado_en = EXCLUDED.actualizado_en,
       entregador = COALESCE(EXCLUDED.entregador, entregas_domicilio.entregador)`,
    [e.id, e.leadId, e.nombre, e.telefono, e.producto, e.cantidad, e.precio, e.subtotal, e.zona, e.taxa, e.total, e.dia, e.hora, e.local,
      e.localPorConfirmar, e.estado, e.motivo, e.pagamento, e.audio, e.creadoEn, e.actualizadoEn, e.entregador ?? null, JSON.stringify(itensDaEntrega(e)), taxaExtraFinal, e.pagamentos ? JSON.stringify(e.pagamentos) : null],
  );
  if (!antes) {
    const total = formatoImporte(e.total, "AOA");
    const texto = `Entrega marcada · ${e.dia}${e.hora ? ` ${e.hora}` : ""} · ${resumoItens(e)} · ${total}${e.localPorConfirmar ? " · local por confirmar" : ""}`;
    await registrarActividad(c, e.leadId, `pedido-${e.id}`, texto, e.creadoEn);
  }
}

/** Las entregas, de un día o de un intervalo (AAAA-MM-DD, ambos incluidos). Sin filtro, las de los últimos 60 días en adelante. */
export async function leerEntregasDomicilio(f: { dia?: string; desde?: string; hasta?: string; leadId?: string } = {}): Promise<EntregaDomicilio[]> {
  const condiciones: string[] = [];
  const valores: unknown[] = [];
  if (f.dia) {
    valores.push(f.dia);
    condiciones.push(`dia = $${valores.length}`);
  }
  if (f.desde) {
    valores.push(f.desde);
    condiciones.push(`dia >= $${valores.length}`);
  }
  if (f.hasta) {
    valores.push(f.hasta);
    condiciones.push(`dia <= $${valores.length}`);
  }
  if (f.leadId) {
    valores.push(f.leadId);
    condiciones.push(`lead_id = $${valores.length}`);
  }
  const donde = condiciones.length ? `WHERE ${condiciones.join(" AND ")}` : "";
  const resultado = await filas<FilaEntregaDomicilio>(`SELECT * FROM entregas_domicilio ${donde} ORDER BY dia, hora, creado_en`, valores);
  return juntarEstadoLembrete(resultado.map(aEntregaDomicilio));
}

/** O estado do lembrete automático de cada entrega (o registo mais recente), para o selo no cartão. */
async function juntarEstadoLembrete(entregas: EntregaDomicilio[]): Promise<EntregaDomicilio[]> {
  if (entregas.length === 0) return entregas;
  const registos = await filas<{ entrega_id: string; estado: string; resposta: string | null }>(
    `SELECT entrega_id, estado, resposta FROM mensagens_automaticas
     WHERE tipo = 'lembrete' AND entrega_id = ANY($1::text[]) ORDER BY atualizado_em`,
    [entregas.map((e) => e.id)],
  );
  const porEntrega = new Map<string, { estado: string; resposta: string | null }>();
  for (const r of registos) porEntrega.set(r.entrega_id, r); // o último (mais recente) manda
  for (const e of entregas) {
    const r = porEntrega.get(e.id);
    e.lembreteEstado = !r
      ? null
      : r.estado === "enviado"
        ? r.resposta === "confirmada" || e.confirmadoEm
          ? "confirmado"
          : "enviado"
        : r.estado === "nao_enviado" || r.estado === "falhado"
          ? "nao_enviado"
          : null;
    if (e.confirmadoEm && e.lembreteEstado === "enviado") e.lembreteEstado = "confirmado";
  }
  return entregas;
}

export async function leerEntregaDomicilio(id: string): Promise<EntregaDomicilio | null> {
  const [f] = await filas<FilaEntregaDomicilio>("SELECT * FROM entregas_domicilio WHERE id = $1", [id]);
  return f ? (await juntarEstadoLembrete([aEntregaDomicilio(f)]))[0] : null;
}

/** El pedido «agendada» de un cliente, si lo tiene. */
export async function leerPedidoActivo(leadId: string): Promise<EntregaDomicilio | null> {
  const [f] = await filas<FilaEntregaDomicilio>(
    "SELECT * FROM entregas_domicilio WHERE lead_id = $1 AND estado = 'agendada' ORDER BY creado_en DESC LIMIT 1",
    [leadId],
  );
  return f ? (await juntarEstadoLembrete([aEntregaDomicilio(f)]))[0] : null;
}

/** Os estados de todas as entregas de um cliente, para decidir sem carregar as entregas inteiras. */
export async function estadosEntregasDoLead(leadId: string): Promise<string[]> {
  const filasEstados = await filas<{ estado: string }>("SELECT estado FROM entregas_domicilio WHERE lead_id = $1", [leadId]);
  return filasEstados.map((f) => f.estado);
}

/**
 * Reclama a única tentativa de responder já ao pendente ao devolver a conversa ao assistente:
 * a linha de atividade com esta chave só entra uma vez, por isso cliques repetidos ou duas
 * devoluções ao mesmo tempo não geram duas respostas ao mesmo pendente. A chave leva o momento
 * em que a conversa passou a pessoa: se voltar a passar e for devolvida outra vez, é outra
 * devolução e pode tentar de novo.
 */
export async function reclamarRespostaAoDevolver(leadId: string, chave: string, ts: number): Promise<boolean> {
  const [reclamada] = await filas<{ id: string }>(
    `INSERT INTO actividad (id, lead_id, texto, ts) VALUES ($1, $2, $3, $4)
     ON CONFLICT DO NOTHING RETURNING id`,
    [chave, leadId, "Devolvido ao assistente: a responder ao que ficou pendente", ts],
  );
  return !!reclamada;
}

/** A entrega fechada mais recente do cliente (entregue/cancelada/remarcada), para a análise da
 * conversa saber que esse acordo já acabou e não o voltar a agendar ao reler o histórico. */
export async function leerUltimaEntregaFechada(leadId: string): Promise<EntregaDomicilio | null> {
  const [f] = await filas<FilaEntregaDomicilio>(
    "SELECT * FROM entregas_domicilio WHERE lead_id = $1 AND estado IN ('entregue', 'cancelada', 'remarcada', 'imprevisto') ORDER BY actualizado_en DESC LIMIT 1",
    [leadId],
  );
  return f ? aEntregaDomicilio(f) : null;
}

// ---- Mensagens automáticas (follow-up e lembrete de entrega) ----

export type TipoAutomatica = "followup" | "lembrete";
export type EstadoAutomatica = "pendente" | "enviado" | "nao_enviado" | "falhado";

/**
 * Reclama a chave antes de enviar: só um ciclo envia, mesmo com restart/retry. Uma linha
 * «pendente» velha (restart a meio) ou «falhado» antiga pode ser reclamada outra vez, até ao
 * máximo de tentativas; «nao_enviado» (template por aprovar) nunca esgota tentativas — espera
 * a aprovação; «enviado» nunca se repete.
 */
export async function reclamarMensagemAutomatica(
  m: { chave: string; tipo: TipoAutomatica; leadId: string; entregaId?: string | null },
  agora: number,
  opcoes: { repetirAposMs?: number; maxTentativas?: number } = {},
): Promise<boolean> {
  const repetirApos = opcoes.repetirAposMs ?? 15 * 60_000;
  const maxTentativas = opcoes.maxTentativas ?? 3;
  const [reclamada] = await filas<{ chave: string }>(
    `INSERT INTO mensagens_automaticas (chave, tipo, lead_id, entrega_id, estado, tentativas, criado_em, atualizado_em)
     VALUES ($1, $2, $3, $4, 'pendente', 1, $5, $5)
     ON CONFLICT (chave) DO UPDATE SET estado = 'pendente', tentativas = mensagens_automaticas.tentativas + 1, atualizado_em = $5
     WHERE (mensagens_automaticas.estado = 'pendente' AND mensagens_automaticas.atualizado_em < $5::bigint - 600000)
        OR (mensagens_automaticas.estado = 'nao_enviado'
            AND mensagens_automaticas.atualizado_em < $5::bigint - $6::bigint)
        OR (mensagens_automaticas.estado = 'falhado'
            AND mensagens_automaticas.atualizado_em < $5::bigint - $6::bigint
            AND mensagens_automaticas.tentativas < $7)
     RETURNING chave`,
    [m.chave, m.tipo, m.leadId, m.entregaId ?? null, agora, repetirApos, maxTentativas],
  );
  return !!reclamada;
}

/** O resultado do envio reclamado: enviado, não enviado (ex.: template por aprovar) ou falhado. */
export async function registarResultadoAutomatica(
  chave: string,
  estado: Exclude<EstadoAutomatica, "pendente">,
  detalhe: string,
  agora: number,
): Promise<void> {
  await ejecutar(
    "UPDATE mensagens_automaticas SET estado = $1, detalhe = $2, atualizado_em = $3, enviado_em = CASE WHEN $1 = 'enviado' THEN $3 ELSE enviado_em END WHERE chave = $4",
    [estado, detalhe.slice(0, 500), agora, chave],
  );
  avisarCambio("leads");
}

/**
 * Liberta uma reclamação que afinal não vai enviar (o estado mudou entre reclamar e enviar:
 * cliente respondeu, cancelou, interruptor desligado…). Não queima a tentativa: a linha some
 * (primeira vez) ou volta a «nao_enviado» com uma tentativa a menos e sem espera.
 */
export async function libertarMensagemAutomatica(chave: string): Promise<void> {
  await ejecutar(
    `DELETE FROM mensagens_automaticas WHERE chave = $1 AND estado = 'pendente' AND tentativas <= 1`,
    [chave],
  );
  await ejecutar(
    `UPDATE mensagens_automaticas SET estado = 'nao_enviado', tentativas = tentativas - 1,
       detalhe = 'Não enviado: o estado mudou antes do envio', atualizado_em = 0
     WHERE chave = $1 AND estado = 'pendente'`,
    [chave],
  );
}

/** Prazo curto para responder ao lembrete: passado isto, um «sim» já não confirma esta entrega. */
export const PRAZO_RESPOSTA_LEMBRETE_MS = 6 * 3_600_000;

/** O lembrete enviado a este cliente ainda sem resposta e dentro do prazo, entrega agendada. */
export async function lembretePorResponder(
  leadId: string,
  agora = Date.now(),
): Promise<{ chave: string; entregaId: string } | null> {
  const [f] = await filas<{ chave: string; entrega_id: string }>(
    `SELECT m.chave, m.entrega_id FROM mensagens_automaticas m
     JOIN entregas_domicilio e ON e.id = m.entrega_id
     WHERE m.lead_id = $1 AND m.tipo = 'lembrete' AND m.estado = 'enviado' AND m.resposta IS NULL
       AND e.estado = 'agendada' AND m.enviado_em IS NOT NULL AND m.enviado_em >= $2::bigint - $3::bigint
     ORDER BY m.enviado_em DESC LIMIT 1`,
    [leadId, agora, PRAZO_RESPOSTA_LEMBRETE_MS],
  );
  return f ? { chave: f.chave, entregaId: f.entrega_id } : null;
}

/**
 * Regista a primeira resposta ao lembrete, uma só vez: confirmação marca a entrega como
 * confirmada pelo cliente; outra resposta fica registada para passar a pessoa. Devolve false se
 * já tinha resposta (outro lote tratou dela).
 */
export async function registarRespostaLembrete(
  chave: string,
  entregaId: string,
  leadId: string,
  resposta: "confirmada" | "outra",
  ts: number,
): Promise<boolean> {
  let registado = false;
  await transaccion(async (c) => {
    const n = await c.ejecutar(
      `UPDATE mensagens_automaticas SET resposta = $1, respondido_em = $2, atualizado_em = $2
       WHERE chave = $3 AND resposta IS NULL AND estado = 'enviado'
         AND enviado_em IS NOT NULL AND enviado_em >= $2::bigint - $4::bigint`,
      [resposta, ts, chave, PRAZO_RESPOSTA_LEMBRETE_MS],
    );
    if (n === 0) return;
    registado = true;
    if (resposta === "confirmada") {
      await c.ejecutar("UPDATE entregas_domicilio SET confirmado_em = $1, actualizado_en = $1 WHERE id = $2", [ts, entregaId]);
      await registrarActividad(c, leadId, `lembrete-confirmado-${entregaId}`, "Entrega confirmada pelo cliente (resposta ao lembrete)", ts);
    } else {
      await registrarActividad(c, leadId, `lembrete-resposta-${entregaId}-${ts}`, "Resposta ao lembrete de entrega: passou a pessoa", ts);
    }
  });
  if (registado) avisarCambio("leads");
  return registado;
}


// ---- Recepcionista telefónica IA (GPT-Live SIP) ----

export type EstadoChamadaRecepcionista = "recebida" | "recusada" | "em_curso" | "terminada" | "passou_a_pessoa" | "falhou";

export interface ChamadaRecepcionista {
  sessaoId: string;
  chamador: string | null;
  estado: EstadoChamadaRecepcionista;
  motivo: string | null;
  resumo: string | null;
  transcricao: string | null;
  entregaId: string | null;
  duracaoSeg: number;
  iniciadoEm: number;
  terminadoEm: number | null;
  atualizadoEm: number;
}

interface FilaChamada {
  sessao_id: string; chamador: string | null; estado: EstadoChamadaRecepcionista; motivo: string | null;
  resumo: string | null; transcricao: string | null; entrega_id: string | null; duracao_seg: number;
  iniciado_em: number; terminado_em: number | null; atualizado_em: number;
}

const aChamada = (f: FilaChamada): ChamadaRecepcionista => ({
  sessaoId: f.sessao_id, chamador: f.chamador, estado: f.estado, motivo: f.motivo, resumo: f.resumo,
  transcricao: f.transcricao, entregaId: f.entrega_id, duracaoSeg: Number(f.duracao_seg),
  iniciadoEm: Number(f.iniciado_em), terminadoEm: f.terminado_em === null ? null : Number(f.terminado_em),
  atualizadoEm: Number(f.atualizado_em),
});

/** Reclama a chamada pela sessão: webhook repetido devolve a linha existente sem duplicar. */
export async function reclamarChamadaRecepcionista(sessaoId: string, chamador: string | null, agora: number): Promise<{ chamada: ChamadaRecepcionista; nova: boolean }> {
  const inseridas = await filas<FilaChamada>(
    `INSERT INTO chamadas_recepcionista (sessao_id, chamador, estado, iniciado_em, atualizado_em)
     VALUES ($1, $2, 'recebida', $3, $3) ON CONFLICT (sessao_id) DO NOTHING RETURNING *`,
    [sessaoId, chamador, agora],
  );
  if (inseridas[0]) return { chamada: aChamada(inseridas[0]), nova: true };
  const [existente] = await filas<FilaChamada>("SELECT * FROM chamadas_recepcionista WHERE sessao_id = $1", [sessaoId]);
  return { chamada: aChamada(existente), nova: false };
}

export async function lerChamadaRecepcionista(sessaoId: string): Promise<ChamadaRecepcionista | null> {
  const [f] = await filas<FilaChamada>("SELECT * FROM chamadas_recepcionista WHERE sessao_id = $1", [sessaoId]);
  return f ? aChamada(f) : null;
}

export async function atualizarChamadaRecepcionista(
  sessaoId: string,
  cambios: Partial<Pick<ChamadaRecepcionista, "estado" | "motivo" | "resumo" | "transcricao" | "entregaId" | "duracaoSeg" | "terminadoEm">>,
  agora = Date.now(),
): Promise<ChamadaRecepcionista | null> {
  const columnas: Record<string, string> = {
    estado: "estado", motivo: "motivo", resumo: "resumo", transcricao: "transcricao",
    entregaId: "entrega_id", duracaoSeg: "duracao_seg", terminadoEm: "terminado_em",
  };
  const sets: string[] = [];
  const valores: unknown[] = [];
  for (const [clave, valor] of Object.entries(cambios)) {
    if (valor === undefined || !columnas[clave]) continue;
    valores.push(typeof valor === "string" ? valor.slice(0, clave === "transcricao" ? 8000 : 1000) : valor);
    sets.push(`${columnas[clave]} = $${valores.length}`);
  }
  valores.push(agora, sessaoId);
  const [f] = await filas<FilaChamada>(
    `UPDATE chamadas_recepcionista SET ${sets.length ? `${sets.join(", ")}, ` : ""}atualizado_em = $${valores.length - 1} WHERE sessao_id = $${valores.length} RETURNING *`,
    valores,
  );
  if (f) avisarCambio("leads");
  return f ? aChamada(f) : null;
}

export async function lerChamadasRecepcionista(limite = 50): Promise<ChamadaRecepcionista[]> {
  const r = await filas<FilaChamada>("SELECT * FROM chamadas_recepcionista ORDER BY iniciado_em DESC LIMIT $1", [Math.min(Math.max(limite, 1), 200)]);
  return r.map(aChamada);
}

/** Segundos de voz já usados desde `desde` (início do mês): a base do teto de minutos. */
export async function segundosRecepcionistaDesde(desde: number): Promise<number> {
  const [f] = await filas<{ total: number | string | null }>(
    "SELECT COALESCE(SUM(duracao_seg), 0) AS total FROM chamadas_recepcionista WHERE iniciado_em >= $1",
    [desde],
  );
  return Number(f?.total ?? 0);
}

/** true só na primeira vez (ex.: avisar do teto uma vez por mês). */
export async function reclamarAvisoRecepcionista(chave: string, agora = Date.now()): Promise<boolean> {
  const n = await ejecutar("INSERT INTO recepcionista_avisos (chave, criado_em) VALUES ($1, $2) ON CONFLICT (chave) DO NOTHING", [chave, agora]);
  return n > 0;
}

/** Cambios que hacen el equipo o el entregador. Devuelve la entrega como queda, o null si no existe. */
export async function editarEntregaDomicilio(
  id: string,
  cambios: Partial<Pick<EntregaDomicilio, "estado" | "motivo" | "pagamento" | "pagamentos" | "audio" | "dia" | "hora" | "local" | "zona" | "taxa" | "taxaExtra" | "total" | "localPorConfirmar" | "entregador">>,
  ts = Date.now(),
): Promise<EntregaDomicilio | null> {
  const columnas: Record<string, string> = {
    estado: "estado", motivo: "motivo", pagamento: "pagamento", pagamentos: "pagamentos", audio: "audio", dia: "dia", hora: "hora", local: "local",
    zona: "zona", taxa: "taxa", taxaExtra: "taxa_extra", total: "total", localPorConfirmar: "local_por_confirmar", entregador: "entregador",
  };
  const sets: string[] = [];
  const valores: unknown[] = [];
  // Sair de «entregue» (voltar a agendada, cancelar, imprevisto) limpa o pagamento e a
  // repartição: o dinheiro sai das contas e não fica preso num estado que já não vendeu.
  if (cambios.estado && cambios.estado !== "entregue") {
    cambios = { ...cambios, pagamento: null, pagamentos: null };
  }
  for (const [clave, valor] of Object.entries(cambios)) {
    if (valor === undefined || !columnas[clave]) continue;
    valores.push(clave === "pagamentos" && valor !== null ? JSON.stringify(valor) : valor);
    sets.push(`${columnas[clave]} = $${valores.length}${clave === "pagamentos" ? "::jsonb" : ""}`);
  }
  let resultado: EntregaDomicilio | null = null;
  let estadoAnterior: EstadoEntregaDomicilio | null = null;
  await transaccion(async (c) => {
    const [antes] = await c.filas<FilaEntregaDomicilio>(
      "SELECT * FROM entregas_domicilio WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (!antes) return;
    estadoAnterior = antes.estado;
    // Fechar por engano tem volta: guarda o estado anterior para o botão Desfazer. Só a última
    // ação vale; voltar a agendada/em rota (correção manual) limpa o snapshot anterior.
    if (cambios.estado && cambios.estado !== antes.estado) {
      if (ESTADOS_FECHADOS.includes(cambios.estado)) {
        const snapshot: DesfazerEntrega = {
          antes: {
            estado: antes.estado, dia: antes.dia, hora: antes.hora, motivo: antes.motivo,
            pagamento: antes.pagamento, pagamentos: antes.pagamentos ?? null, entregador: antes.entregador ?? null,
            confirmadoEm: antes.confirmado_em == null ? null : Number(antes.confirmado_em),
          },
          esperado: { estado: cambios.estado, dia: cambios.dia ?? antes.dia, hora: cambios.hora ?? antes.hora },
          novaId: null,
          ts,
        };
        valores.push(JSON.stringify(snapshot));
        sets.push(`desfazer = $${valores.length}::jsonb`);
      } else {
        sets.push("desfazer = NULL");
      }
    }
    valores.push(ts);
    const actualizado = `actualizado_en = $${valores.length}`;
    valores.push(id);
    const [f] = await c.filas<FilaEntregaDomicilio>(
      `UPDATE entregas_domicilio SET ${[...sets, actualizado].join(", ")} WHERE id = $${valores.length} RETURNING *`,
      valores,
    );
    if (!f) return;
    resultado = aEntregaDomicilio(f);
    if (cambios.estado) {
      const texto = `Entrega: ${cambios.estado}${cambios.motivo ? ` · ${cambios.motivo}` : ""}`;
      await registrarActividad(c, f.lead_id, `pedido-${id}-${ts}`, texto, ts);
    }
    if (cambios.local !== undefined) {
      const extraAntiga = Number(antes.taxa_extra ?? 0);
      const texto = `Local de entrega alterado para ${f.local} (${f.zona}) · total ${f.total} Kz${extraAntiga > 0 && Number(f.taxa_extra ?? 0) === 0 ? ` · taxa adicional de ${extraAntiga} Kz do local anterior retirada` : ""}`;
      await registrarActividad(c, f.lead_id, `local-${id}-${ts}`, texto, ts);
    }
  });
  if (resultado) avisarCambio("leads");
  // La compra se avisa a Meta solo al pasar a «entregue» (no al corregir una ya entregada) y
  // fuera de la transacción: si Meta falla, la entrega queda marcada igual y el fallo se guarda.
  if (resultado && cambios.estado === "entregue" && estadoAnterior !== "entregue") {
    await avisarCompraMeta(resultado, ts).catch((error) => log("ERROR al avisar la compra a Meta: " + String(error)));
  }
  return resultado;
}

/**
 * Envía a Meta la compra de una entrega recién entregada, una sola vez por entrega.
 * La fila en meta_eventos_compra es la llave: si ya se envió, no se repite aunque la entrega
 * se desmarque y se vuelva a marcar; si falló o se omitió (faltaba configuración), un nuevo
 * marcado a «entregue» o reintentarComprasMeta() lo vuelve a intentar con la misma hora del
 * evento. Nunca lanza.
 */
export async function avisarCompraMeta(entrega: EntregaDomicilio, eventoEn: number): Promise<void> {
  try {
    const ahora = Date.now();
    const [reclamada] = await filas<{ evento_en: string | number }>(
      `INSERT INTO meta_eventos_compra (entrega_id, event_id, estado, intentos, evento_en, creado_en, actualizado_en)
       VALUES ($1, $2, 'pendiente', 1, $3, $4, $4)
       ON CONFLICT (entrega_id) DO UPDATE SET estado = 'pendiente', intentos = meta_eventos_compra.intentos + 1, actualizado_en = $4
       WHERE meta_eventos_compra.estado IN ('fallido', 'omitido')
          OR (meta_eventos_compra.estado = 'pendiente' AND meta_eventos_compra.actualizado_en < $4 - 900000)
       RETURNING evento_en`,
      [entrega.id, `compra-${entrega.id}`, eventoEn, ahora],
    );
    if (!reclamada) return; // ya enviada, o otro envío en curso
    const [lead] = await filas<{ fuente: FuenteLead | null }>("SELECT fuente FROM leads WHERE id = $1", [entrega.leadId]);
    const resultado = await enviarCompraMeta(entrega, lead?.fuente, Number(reclamada.evento_en));
    await ejecutar(
      "UPDATE meta_eventos_compra SET estado = $1, respuesta = $2, actualizado_en = $3, enviado_en = $4 WHERE entrega_id = $5",
      [resultado.estado, resultado.detalle.slice(0, 500), Date.now(), resultado.estado === "enviado" ? Date.now() : null, entrega.id],
    );
  } catch (error) {
    log("ERROR al guardar el aviso de compra a Meta: " + String(error));
  }
}

/**
 * Reintenta las compras que fallaron o se omitieron (por ejemplo, tras poner el token) y las
 * que quedaron «pendiente» hace más de 15 minutos (un reinicio a mitad de envío). Las ya
 * enviadas no se tocan: avisarCompraMeta reclama la fila y el event_id fijo evita duplicados.
 */
export async function reintentarComprasMeta(limite = 50): Promise<number> {
  const pendientes = await filas<FilaEntregaDomicilio & { evento_en: string | number }>(
    `SELECT e.*, m.evento_en FROM meta_eventos_compra m
     JOIN entregas_domicilio e ON e.id = m.entrega_id
     WHERE e.estado = 'entregue'
       AND (m.estado IN ('fallido', 'omitido')
            OR (m.estado = 'pendiente' AND m.actualizado_en < $2::bigint - 900000))
     ORDER BY m.creado_en LIMIT $1`,
    [limite, Date.now()],
  );
  for (const f of pendientes) await avisarCompraMeta(aEntregaDomicilio(f), Number(f.evento_en));
  return pendientes.length;
}

const REINTENTO_META_CADA_MS = 30 * 60_000;
const grMeta = globalThis as unknown as {
  __crmReintentoMeta?: ReturnType<typeof setInterval>;
  __crmReintentoMetaACorrer?: boolean;
};

/**
 * Al arrancar (a los 2 minutos) y cada 30 minutos reintenta las compras a Meta que quedaron
 * fallidas, omitidas o pendientes viejas, para que un fallo de red o un reinicio no pierda la
 * venta en silencio. Sin configuración de Meta en el servidor no se corre: no hay nada que
 * enviar y así no se gastan intentos mientras falta el token. Un ciclo no se solapa con otro.
 */
export function programarReintentosMeta(): void {
  if (process.env.BD_LOCAL || grMeta.__crmReintentoMeta) return;
  const correr = () => {
    if (grMeta.__crmReintentoMetaACorrer) return;
    if (!process.env.META_DATASET_ID?.trim() || !process.env.META_CAPI_ACCESS_TOKEN?.trim()) return;
    grMeta.__crmReintentoMetaACorrer = true;
    void reintentarComprasMeta()
      .catch((error) => log("ERROR al reintentar las compras a Meta: " + String(error)))
      .finally(() => {
        grMeta.__crmReintentoMetaACorrer = false;
      });
  };
  setTimeout(correr, 2 * 60_000).unref?.();
  grMeta.__crmReintentoMeta = setInterval(correr, REINTENTO_META_CADA_MS);
  grMeta.__crmReintentoMeta.unref?.();
}

/** El catálogo si las entregas a domicilio están activas (hay uno guardado); si no, null y el asistente ofrece huecos. */
export async function leerCatalogoEntregasActivo(): Promise<CatalogoEntregas | null> {
  const [f] = await filas<{ catalogo: CatalogoEntregas }>("SELECT catalogo FROM catalogo_entregas WHERE id = 1");
  return f && revisarCatalogo(f.catalogo) === null ? f.catalogo : null;
}

/**
 * Remarcar: la entrega queda «remarcada» en su día (no se pierde la historia) y sale otra igual,
 * «agendada», en el día nuevo e à hora nova (sem hora nova mantém a atual; mesmo dia só com
 * hora diferente e futura). Devuelve la nueva, o null si la original no existe ou se o
 * dia/hora escolhidos são os atuais ou já passaram.
 */
export async function remarcarEntregaDomicilio(
  id: string,
  dia: string,
  motivo: string | null,
  ts = Date.now(),
  entregador: string | null = null,
  horaNova: string | null = null,
): Promise<EntregaDomicilio | null> {
  let nueva: EntregaDomicilio | null = null;
  await transaccion(async (c) => {
    const [antesRow] = await c.filas<FilaEntregaDomicilio>(
      "SELECT * FROM entregas_domicilio WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (!antesRow) return;
    if (horaNova !== null && (horaNova === "" || !horaValida(horaNova))) return;
    const hora = horaNova ?? antesRow.hora;
    // Mesmo dia e mesma hora não é remarcar: criava uma agendada gémea. Mesmo dia com hora
    // diferente e futura já vale; dia/hora passados recusam (fuso da loja, Luanda).
    if (erroRemarcar({ dia: antesRow.dia, hora: antesRow.hora }, dia, horaNova, fechaEn(new Date(ts), "Africa/Luanda"))) return;
    // Duplo clique/retry: já remarcada, devolve a nova que já existe em vez de criar outra.
    if (antesRow.estado === "remarcada") {
      const [existente] = await c.filas<FilaEntregaDomicilio>(
        "SELECT * FROM entregas_domicilio WHERE lead_id = $1 AND dia = $2 AND hora = $3 AND estado IN ('agendada', 'em_rota') ORDER BY creado_en DESC LIMIT 1",
        [antesRow.lead_id, dia, hora],
      );
      if (existente) nueva = aEntregaDomicilio(existente);
      return;
    }
    const snapshot: DesfazerEntrega = {
      antes: {
        estado: antesRow.estado, dia: antesRow.dia, hora: antesRow.hora, motivo: antesRow.motivo,
        pagamento: antesRow.pagamento, pagamentos: antesRow.pagamentos ?? null, entregador: antesRow.entregador ?? null,
        confirmadoEm: antesRow.confirmado_em == null ? null : Number(antesRow.confirmado_em),
      },
      esperado: { estado: "remarcada", dia: antesRow.dia, hora: antesRow.hora },
      novaId: `${antesRow.lead_id}:${ts}`,
      ts,
    };
    const [f] = await c.filas<FilaEntregaDomicilio>(
      "UPDATE entregas_domicilio SET estado = 'remarcada', pagamento = NULL, pagamentos = NULL, motivo = $1, actualizado_en = $2, entregador = COALESCE($4, entregador), desfazer = $5::jsonb WHERE id = $3 RETURNING *",
      [motivo ?? `Remarcada para ${dia}${hora ? ` às ${hora}` : ""}`, ts, id, entregador, JSON.stringify(snapshot)],
    );
    if (!f) return;
    const antes = aEntregaDomicilio(f);
    nueva = { ...antes, id: snapshot.novaId as string, dia, hora, estado: "agendada", motivo: null, pagamento: null, pagamentos: null, audio: null, entregador: null, confirmadoEm: null, lembreteEstado: null, desfazer: null, creadoEn: ts, actualizadoEn: ts };
    await c.ejecutar(
      `INSERT INTO entregas_domicilio (id, lead_id, nombre, telefono, producto, cantidad, precio, subtotal, zona, taxa, total, dia, hora, local,
         local_por_confirmar, estado, motivo, pagamento, audio, creado_en, actualizado_en, taxa_extra, itens)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'agendada', NULL, NULL, NULL, $16, $16, $17, $18::jsonb)`,
      [nueva.id, nueva.leadId, nueva.nombre, nueva.telefono, nueva.producto, nueva.cantidad, nueva.precio, nueva.subtotal, nueva.zona, nueva.taxa,
        nueva.total, nueva.dia, nueva.hora, nueva.local, nueva.localPorConfirmar, ts, nueva.taxaExtra ?? 0, JSON.stringify(itensDaEntrega(nueva))],
    );
    await registrarActividad(c, antes.leadId, `pedido-${id}-remarcada-${ts}`, `Entrega remarcada de ${antes.dia}${antes.hora ? ` às ${antes.hora}` : ""} para ${dia}${hora ? ` às ${hora}` : ""}${motivo ? ` · ${motivo}` : ""}`, ts);
  });
  if (nueva) avisarCambio("leads");
  return nueva;
}

/**
 * Botão Desfazer: volta exatamente ao estado anterior à última ação manual de fechar/remarcar
 * (estado, dia, hora, motivo, pagamento, entregador e confirmação do lembrete). As contas
 * acompanham porque calculam sobre o estado; a compra já enviada à Meta não se apaga, e voltar
 * a «entregue» não duplica (dedupe por entrega em avisarCompraMeta).
 * Só desfaz se a entrega ainda estiver como a ação a deixou — se outra pessoa mexeu entretanto
 * (ou a entrega nova da remarcação já fechou), devolve «conflito» em vez de pisar essa mudança.
 * Sem snapshot (já desfeito ou ação antiga), devolve «sem_desfazer»: clicar outra vez não faz nada.
 */
export async function desfazerEntregaDomicilio(
  id: string,
  ts = Date.now(),
): Promise<{ entrega: EntregaDomicilio; resultado: "desfeito" | "sem_desfazer" | "conflito" } | null> {
  let saida: { entrega: EntregaDomicilio; resultado: "desfeito" | "sem_desfazer" | "conflito" } | null = null;
  await transaccion(async (c) => {
    const [f] = await c.filas<FilaEntregaDomicilio>("SELECT * FROM entregas_domicilio WHERE id = $1 FOR UPDATE", [id]);
    if (!f) return;
    const atual = aEntregaDomicilio(f);
    const snap = f.desfazer;
    if (!snap?.antes || !snap.esperado) {
      saida = { entrega: atual, resultado: "sem_desfazer" };
      return;
    }
    if (f.estado !== snap.esperado.estado || f.dia !== snap.esperado.dia || f.hora !== snap.esperado.hora) {
      saida = { entrega: atual, resultado: "conflito" };
      return;
    }
    if (snap.novaId) {
      const [nova] = await c.filas<FilaEntregaDomicilio>("SELECT * FROM entregas_domicilio WHERE id = $1 FOR UPDATE", [snap.novaId]);
      // A nova foi eliminada à mão: desfazer a remarcação não ressuscita a original por cima
      // dessa decisão — a eliminação foi deliberada, o snapshot já não vale.
      if (!nova) {
        const [eliminada] = await c.filas<{ id: string }>("SELECT id FROM entregas_eliminadas WHERE id = $1", [snap.novaId]);
        if (eliminada) {
          saida = { entrega: atual, resultado: "conflito" };
          return;
        }
      }
      if (nova && nova.estado !== "agendada" && nova.estado !== "em_rota") {
        saida = { entrega: atual, resultado: "conflito" };
        return;
      }
      if (nova) await c.ejecutar("DELETE FROM entregas_domicilio WHERE id = $1", [snap.novaId]);
    }
    const [r] = await c.filas<FilaEntregaDomicilio>(
      `UPDATE entregas_domicilio SET estado = $1, dia = $2, hora = $3, motivo = $4, pagamento = $5, pagamentos = $6::jsonb,
         entregador = $7, confirmado_em = $8, desfazer = NULL, actualizado_en = $9 WHERE id = $10 RETURNING *`,
      [snap.antes.estado, snap.antes.dia, snap.antes.hora, snap.antes.motivo, snap.antes.pagamento,
        snap.antes.pagamentos ? JSON.stringify(snap.antes.pagamentos) : null,
        snap.antes.entregador, snap.antes.confirmadoEm, ts, id],
    );
    if (!r) return;
    saida = { entrega: aEntregaDomicilio(r), resultado: "desfeito" };
    await registrarActividad(c, r.lead_id, `pedido-${id}-desfazer-${ts}`, `Ação desfeita: entrega voltou a ${snap.antes.estado} (${snap.antes.dia}${snap.antes.hora ? ` ${snap.antes.hora}` : ""})`, ts);
  });
  const resultado = saida as { entrega: EntregaDomicilio; resultado: "desfeito" | "sem_desfazer" | "conflito" } | null;
  if (resultado?.resultado === "desfeito") {
    avisarCambio("leads");
    if (resultado.entrega.estado === "entregue") {
      await avisarCompraMeta(resultado.entrega, ts).catch((error) => log("ERROR al avisar la compra a Meta: " + String(error)));
    }
  }
  return resultado;
}

const ESTADOS_ELIMINAVEIS: EstadoEntregaDomicilio[] = ["agendada", "remarcada", "cancelada", "imprevisto"];

/**
 * Botão Eliminar (só painel): apaga por completo um agendamento inventado, enganado ou
 * duplicado. Só o registo escolhido — eliminar a remarcada não apaga a nova, nem o contrário;
 * o cliente e a conversa ficam. «Entregue» (e «em_rota») não se elimina direto, porque mexe
 * nas contas e na compra enviada à Meta: primeiro Desfazer/corrigir o estado, depois eliminar.
 * Fica um registo em entregas_eliminadas para a análise da conversa não a recriar. Duplo
 * clique/retry devolve «ja_eliminada» sem erro; id desconhecido devolve null.
 */
export async function eliminarEntregaDomicilio(
  id: string,
  ts = Date.now(),
): Promise<{ entrega: EntregaDomicilio | null; resultado: "eliminada" | "ja_eliminada" | "recusada" } | null> {
  let saida: { entrega: EntregaDomicilio | null; resultado: "eliminada" | "ja_eliminada" | "recusada" } | null = null;
  await transaccion(async (c) => {
    const [f] = await c.filas<FilaEntregaDomicilio>("SELECT * FROM entregas_domicilio WHERE id = $1 FOR UPDATE", [id]);
    if (!f) {
      const [eliminada] = await c.filas<{ id: string }>("SELECT id FROM entregas_eliminadas WHERE id = $1", [id]);
      if (eliminada) saida = { entrega: null, resultado: "ja_eliminada" };
      return;
    }
    const entrega = aEntregaDomicilio(f);
    if (!ESTADOS_ELIMINAVEIS.includes(f.estado)) {
      saida = { entrega, resultado: "recusada" };
      return;
    }
    await c.ejecutar(
      "INSERT INTO entregas_eliminadas (id, lead_id, dia, hora, producto, eliminado_en) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING",
      [f.id, f.lead_id, f.dia, f.hora, f.producto, ts],
    );
    // Áudio, lembretes automáticos e evento Meta pendente saem em cascada com a entrega.
    await c.ejecutar("DELETE FROM entregas_domicilio WHERE id = $1", [id]);
    await registrarActividad(
      c, f.lead_id, `pedido-${id}-eliminada-${ts}`,
      `Entrega eliminada no painel · ${f.dia}${f.hora ? ` ${f.hora}` : ""} · ${resumoItens(aEntregaDomicilio(f))} · ${formatoImporte(f.total, "AOA")}`,
      ts,
    );
    saida = { entrega, resultado: "eliminada" };
  });
  const resultado = saida as { entrega: EntregaDomicilio | null; resultado: "eliminada" | "ja_eliminada" | "recusada" } | null;
  if (resultado?.resultado === "eliminada") avisarCambio("leads");
  return resultado;
}

// ---- Entregadores y audios ----

export interface Entregador {
  id: string;
  nombre: string;
  hash: string;
  creadoEn: number;
}

export async function leerEntregadores(): Promise<Entregador[]> {
  const r = await filas<{ id: string; nombre: string; hash: string; creado_en: string | number }>("SELECT * FROM entregadores ORDER BY creado_en");
  return r.map((f) => ({ id: f.id, nombre: f.nombre, hash: f.hash, creadoEn: Number(f.creado_en) }));
}

export async function guardarEntregador(e: Entregador): Promise<void> {
  await ejecutar(
    "INSERT INTO entregadores (id, nombre, hash, creado_en) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO UPDATE SET nombre = EXCLUDED.nombre, hash = EXCLUDED.hash",
    [e.id, e.nombre, e.hash, e.creadoEn],
  );
}

export async function borrarEntregador(id: string): Promise<boolean> {
  return (await ejecutar("DELETE FROM entregadores WHERE id = $1", [id])) > 0;
}

export async function guardarAudioEntrega(entregaId: string, mime: string, datos: Uint8Array, ts = Date.now()): Promise<boolean> {
  let ok = false;
  await transaccion(async (c) => {
    const n = await c.ejecutar("UPDATE entregas_domicilio SET audio = $1, actualizado_en = $2 WHERE id = $3", [String(ts), ts, entregaId]);
    if (n === 0) return;
    await c.ejecutar(
      `INSERT INTO audios_entrega (entrega_id, mime, datos, creado_en) VALUES ($1, $2, $3, $4)
       ON CONFLICT (entrega_id) DO UPDATE SET mime = EXCLUDED.mime, datos = EXCLUDED.datos, creado_en = EXCLUDED.creado_en`,
      [entregaId, mime, datos, ts],
    );
    ok = true;
  });
  if (ok) avisarCambio("leads");
  return ok;
}

export async function leerAudioEntrega(entregaId: string): Promise<{ mime: string; datos: Uint8Array } | null> {
  const [f] = await filas<{ mime: string; datos: Uint8Array }>("SELECT mime, datos FROM audios_entrega WHERE entrega_id = $1", [entregaId]);
  return f ? { mime: f.mime, datos: new Uint8Array(f.datos) } : null;
}

export async function leerCatalogoEntregas(): Promise<CatalogoEntregas> {
  const [f] = await filas<{ catalogo: CatalogoEntregas }>("SELECT catalogo FROM catalogo_entregas WHERE id = 1");
  return f && revisarCatalogo(f.catalogo) === null ? f.catalogo : CATALOGO_POR_DEFECTO;
}

export async function guardarCatalogoEntregas(cat: CatalogoEntregas): Promise<void> {
  const error = revisarCatalogo(cat);
  if (error) throw new Error(error);
  await ejecutar(
    "INSERT INTO catalogo_entregas (id, catalogo) VALUES (1, $1::text::jsonb) ON CONFLICT (id) DO UPDATE SET catalogo = EXCLUDED.catalogo",
    [json(cat)],
  );
}

/** Aplica los cambios juntos o ninguno. Es idempotente: repetir un lote no duplica nada. */
export async function guardarMutaciones(mutaciones: Mutacion[]): Promise<void> {
  const lote: EstadoLote = { bloqueados: new Set(), borrados: new Set() };
  // Para los avisos en el móvil: qué clientes y qué entregas son nuevos (se mira antes de guardar).
  const gancho = (globalThis as unknown as { __crmAvisosPush?: GanchoPush }).__crmAvisosPush;
  let previos: { leads: Set<string>; entregas: Set<string> } | null = null;
  if (gancho) {
    const idsLeads = mutaciones.flatMap((m) => (m.t === "lead" ? [m.lead.id] : []));
    const idsEntregas = mutaciones.flatMap((m) => (m.t === "pedido" ? [m.entrega.id] : []));
    previos = { leads: new Set(), entregas: new Set() };
    if (idsLeads.length) {
      for (const f of await filas<{ id: string }>("SELECT id FROM leads WHERE id = ANY($1::text[])", [idsLeads])) previos.leads.add(f.id);
    }
    if (idsEntregas.length) {
      for (const f of await filas<{ id: string }>("SELECT id FROM entregas_domicilio WHERE id = ANY($1::text[])", [idsEntregas])) previos.entregas.add(f.id);
    }
  }
  await transaccion(async (c) => {
    for (const m of mutaciones) await aplicar(c, m, lote);
  });
  // Sin nombre ni teléfono: de ese cliente no queda nada, tampoco en el registro.
  for (let i = 0; i < lote.borrados.size; i++) log("Cliente borrado a petición");
  if (mutaciones.length) avisarCambio("leads");
  if (gancho && previos) void gancho(mutaciones, previos).catch(() => {});
}

/** Lo registra lib/push.ts al arrancar el servidor; en las pruebas no hay gancho y no se avisa a nadie. */
export type GanchoPush = (mutaciones: Mutacion[], previos: { leads: Set<string>; entregas: Set<string> }) => Promise<void>;

// ---- Avisos en el móvil (Web Push) ----

export interface SuscripcionPush {
  endpoint: string;
  destino: "equipo" | "entregador";
  entregadorId: string | null;
  datos: { endpoint: string; keys: { p256dh: string; auth: string } };
}

export async function leerClavesPush(): Promise<{ publica: string; privada: string; resumoDia: string | null } | null> {
  const [f] = await filas<{ publica: string; privada: string; resumo_dia: string | null }>("SELECT publica, privada, resumo_dia FROM push_claves WHERE id = 1");
  return f ? { publica: f.publica, privada: f.privada, resumoDia: f.resumo_dia } : null;
}

/** Guarda las claves si aún no hay; si otro proceso se adelantó, ganan las suyas. Devuelve las que quedan. */
export async function guardarClavesPush(publica: string, privada: string): Promise<{ publica: string; privada: string }> {
  await ejecutar("INSERT INTO push_claves (id, publica, privada) VALUES (1, $1, $2) ON CONFLICT (id) DO NOTHING", [publica, privada]);
  const c = await leerClavesPush();
  return c ?? { publica, privada };
}

/** Marca el día del resumen de la mañana. Devuelve false si ya estaba marcado (otro proceso lo envió). */
export async function marcarResumoDiaPush(dia: string): Promise<boolean> {
  const n = await ejecutar("UPDATE push_claves SET resumo_dia = $1 WHERE id = 1 AND (resumo_dia IS NULL OR resumo_dia <> $1)", [dia]);
  return n > 0;
}

export async function guardarSuscripcionPush(s: SuscripcionPush, ts = Date.now()): Promise<void> {
  await ejecutar(
    `INSERT INTO push_suscripciones (endpoint, destino, entregador_id, datos, creado_en) VALUES ($1, $2, $3, $4::text::jsonb, $5)
     ON CONFLICT (endpoint) DO UPDATE SET destino = EXCLUDED.destino, entregador_id = EXCLUDED.entregador_id, datos = EXCLUDED.datos`,
    [s.endpoint, s.destino, s.entregadorId, json(s.datos), ts],
  );
}

export async function borrarSuscripcionPush(endpoint: string): Promise<void> {
  await ejecutar("DELETE FROM push_suscripciones WHERE endpoint = $1", [endpoint]);
}

export async function leerSuscripcionesPush(destino?: "equipo" | "entregador"): Promise<SuscripcionPush[]> {
  const r = await filas<{ endpoint: string; destino: "equipo" | "entregador"; entregador_id: string | null; datos: SuscripcionPush["datos"] | string }>(
    destino ? "SELECT * FROM push_suscripciones WHERE destino = $1" : "SELECT * FROM push_suscripciones",
    destino ? [destino] : [],
  );
  return r.map((f) => ({
    endpoint: f.endpoint,
    destino: f.destino,
    entregadorId: f.entregador_id,
    datos: typeof f.datos === "string" ? JSON.parse(f.datos) : f.datos,
  }));
}

/** Lo que Meta dice de cada mensaje enviado. Solo avanza: un «entregado» que llega tras «leído» no cuenta. */
const RANGO_ENTREGA: Record<EstadoEntrega, number> = { enviado: 1, entregado: 2, leido: 3, fallido: 4 };
const rangoSql = (columna: string) =>
  `CASE ${columna} WHEN 'enviado' THEN 1 WHEN 'entregado' THEN 2 WHEN 'leido' THEN 3 WHEN 'fallido' THEN 4 ELSE 0 END`;

/** Devuelve cuántos mensajes han cambiado. Un id que no es de un mensaje nuestro no hace nada. */
export async function actualizarEntregas(cambios: CambioEntrega[]): Promise<number> {
  // Del mismo mensaje en un lote, solo el estado más avanzado: un UPDATE … FROM aplica uno cualquiera.
  const porMensaje = new Map<string, CambioEntrega>();
  for (const cambio of cambios) {
    if (typeof cambio.wamid !== "string" || !Object.hasOwn(RANGO_ENTREGA, cambio.estado)) continue;
    const antes = porMensaje.get(cambio.wamid);
    if (!antes || RANGO_ENTREGA[cambio.estado] >= RANGO_ENTREGA[antes.estado]) porMensaje.set(cambio.wamid, cambio);
  }
  if (!porMensaje.size) return 0;
  const cambiados = await ejecutar(
    `UPDATE mensajes m SET entrega = x.estado, fallo = x.fallo
     FROM jsonb_to_recordset($1::text::jsonb) AS x(wamid text, estado text, fallo text)
     WHERE m.id = x.wamid AND m.de = 'agente' AND (m.entrega IS NULL OR ${rangoSql("m.entrega")} < ${rangoSql("x.estado")})`,
    [
      json(
        [...porMensaje.values()].map((c) => ({
          wamid: c.wamid,
          estado: c.estado,
          fallo: c.estado === "fallido" ? (c.fallo ?? null) : null,
        })),
      ),
    ],
  );
  if (cambiados > 0) avisarCambio("leads");
  return cambiados;
}

/** Devuelve false si ese mensaje de Meta ya se había recibido antes. */
export async function registrarMensaje(wamid: string): Promise<boolean> {
  return (await ejecutar("INSERT INTO mensajes_procesados (wamid) VALUES ($1) ON CONFLICT DO NOTHING", [wamid])) > 0;
}

export async function guardarAjustes(ajustes: Ajustes): Promise<void> {
  await ejecutar("UPDATE ajustes SET leads_prueba = $1", [ajustes.leadsPrueba]);
  avisarCambio("leads");
}

/** Lo que son ejemplos: los marcados así y los de prueba de versiones anteriores. Sus hijos van en cascada. */
const BORRAR_EJEMPLOS = "DELETE FROM leads WHERE ejemplo OR origen = 'prueba'";

/**
 * El reinicio (`/api/reset` con `{}`): borra todo y vuelve a cargar los ejemplos si el ajuste está activo. Con
 * `{ ejemplos: false }` lo borra todo, también los clientes reales, y no carga ejemplos. La
 * configuración, los logos y las copias de las instrucciones se quedan.
 */
export async function reiniciarBd(o: OpcionesSemilla = opcionesPorDefecto(), opciones?: { ejemplos?: boolean }): Promise<void> {
  await transaccion(async (c) => {
    // Las entregas se van con los clientes (en cascada): el dinero entregado de esas entregas, también.
    for (const tabla of ["visitas", "mensajes", "notas", "tareas", "actividad", "proyectos", "leads", "mensajes_procesados", "acertos_entregador", "depositos_banco", "fechos_tpa", "fecho_pendente", "midias_mensajes", "fixados", "fotos_produtos", "meta_eventos_compra", "mensagens_automaticas", "chamadas_recepcionista", "recepcionista_avisos", "entregas_eliminadas"]) {
      await c.ejecutar(`DELETE FROM ${tabla}`);
    }
    if (opciones?.ejemplos === false) {
      await c.ejecutar("UPDATE ajustes SET leads_prueba = false, ejemplos_de = NULL WHERE id = 1");
      return;
    }
    const [ajustes] = await c.filas<{ leads_prueba: boolean }>("SELECT leads_prueba FROM ajustes WHERE id = 1");
    const conEjemplos = ajustes?.leads_prueba === true;
    if (conEjemplos) await insertarSemilla(c, crearSemilla(o.negocio, new Date(), o));
    await c.ejecutar("UPDATE ajustes SET ejemplos_de = $1 WHERE id = 1", [conEjemplos ? o.sector : null]);
  });
  avisarCambio("leads");
}

/**
 * Cambia los ejemplos por los de este negocio. Los clientes reales, sus mensajes y sus visitas no se
 * tocan, y los ejemplos no cogen ningún hueco que ya tenga una visita real.
 */
export async function sustituirEjemplos(o: OpcionesSemilla): Promise<{ leads: number }> {
  let leads = 0;
  await transaccion(async (c) => {
    await c.ejecutar(BORRAR_EJEMPLOS);
    const reales = await c.filas<{ hueco_id: string }>("SELECT hueco_id FROM visitas");
    const ocupados = [...(o.ocupados ?? []), ...reales.map((f) => f.hueco_id)];
    leads = await insertarSemilla(c, crearSemilla(o.negocio, new Date(), { ...o, ocupados }));
    await c.ejecutar("UPDATE ajustes SET leads_prueba = true, ejemplos_de = $1 WHERE id = 1", [o.sector]);
  });
  avisarCambio("leads");
  return { leads };
}

/** Quita los ejemplos y deja solo los clientes reales. */
export async function borrarEjemplos(): Promise<void> {
  await transaccion(async (c) => {
    await c.ejecutar(BORRAR_EJEMPLOS);
    await c.ejecutar("UPDATE ajustes SET leads_prueba = false, ejemplos_de = NULL WHERE id = 1");
  });
  avisarCambio("leads");
}

// ---- Coexistencia ----

export interface EstadoCoexistencia {
  ignorarContactos: boolean;
  numeroNegocio: string | null;
  contactos: number;
}

export async function leerCoexistencia(): Promise<EstadoCoexistencia> {
  const [f] = await filas<{ ignorar_contactos: boolean; numero_negocio: string | null }>("SELECT ignorar_contactos, numero_negocio FROM coexistencia WHERE id = 1");
  const [n] = await filas<{ n: string | number }>("SELECT count(*) AS n FROM contactos_telemovel");
  return { ignorarContactos: f ? f.ignorar_contactos : true, numeroNegocio: f?.numero_negocio ?? null, contactos: Number(n?.n ?? 0) };
}

export async function guardarIgnorarContactos(ignorar: boolean, ts = Date.now()): Promise<void> {
  await ejecutar(
    "INSERT INTO coexistencia (id, ignorar_contactos, actualizado_en) VALUES (1, $1, $2) ON CONFLICT (id) DO UPDATE SET ignorar_contactos = $1, actualizado_en = $2",
    [ignorar, ts],
  );
}

/** El número del negocio tal como lo manda Meta en cada aviso (solo dígitos). */
export async function guardarNumeroNegocio(numero: string, ts = Date.now()): Promise<void> {
  await ejecutar(
    `INSERT INTO coexistencia (id, numero_negocio, actualizado_en) VALUES (1, $1, $2)
     ON CONFLICT (id) DO UPDATE SET numero_negocio = $1, actualizado_en = $2 WHERE coexistencia.numero_negocio IS DISTINCT FROM $1`,
    [numero, ts],
  );
}

/** Altas y bajas de los contactos del móvil (smb_app_state_sync). */
export async function aplicarContactosTelemovel(cambios: { telefono: string; nombre: string | null; quitar: boolean }[], ts = Date.now()): Promise<void> {
  if (!cambios.length) return;
  await transaccion(async (c) => {
    for (const x of cambios) {
      if (x.quitar) await c.ejecutar("DELETE FROM contactos_telemovel WHERE telefono = $1", [x.telefono]);
      else
        await c.ejecutar(
          "INSERT INTO contactos_telemovel (telefono, nombre, actualizado_en) VALUES ($1, $2, $3) ON CONFLICT (telefono) DO UPDATE SET nombre = $2, actualizado_en = $3",
          [x.telefono, x.nombre, ts],
        );
    }
  });
}

export async function esContactoTelemovel(telefono: string): Promise<boolean> {
  const [f] = await filas<{ telefono: string }>("SELECT telefono FROM contactos_telemovel WHERE telefono = $1", [telefono]);
  return !!f;
}

/** El secreto de /webhook/<secreto> (coexistencia con un socio de Meta). Se crea la primera vez. */
export async function secretoWebhook(nuevo: () => string, ts = Date.now()): Promise<string> {
  const [f] = await filas<{ webhook_secreto: string | null }>("SELECT webhook_secreto FROM coexistencia WHERE id = 1");
  if (f?.webhook_secreto) return f.webhook_secreto;
  const valor = nuevo();
  await ejecutar(
    `INSERT INTO coexistencia (id, webhook_secreto, actualizado_en) VALUES (1, $1, $2)
     ON CONFLICT (id) DO UPDATE SET webhook_secreto = COALESCE(coexistencia.webhook_secreto, $1)`,
    [valor, ts],
  );
  const [g] = await filas<{ webhook_secreto: string }>("SELECT webhook_secreto FROM coexistencia WHERE id = 1");
  return g?.webhook_secreto ?? valor;
}

/** Cambia el secreto (si se ha filtrado): la dirección vieja deja de valer al momento. */
export async function renovarSecretoWebhook(valor: string, ts = Date.now()): Promise<void> {
  await ejecutar(
    `INSERT INTO coexistencia (id, webhook_secreto, actualizado_en) VALUES (1, $1, $2)
     ON CONFLICT (id) DO UPDATE SET webhook_secreto = $1, actualizado_en = $2`,
    [valor, ts],
  );
}

// Quanto de uma entrega entregue entrou por um método: a parte da repartição dividida,
// ou o total inteiro nas antigas de método único. É esta expressão que faz o físico do
// entregador/empresa e o fecho pendente do TPA contarem só a sua parte do dividido.
const sqlPartePagamento = (metodo: Pagamento) =>
  `(CASE WHEN pagamentos IS NOT NULL THEN COALESCE((pagamentos->>'${metodo}')::integer, 0) WHEN pagamento = '${metodo}' THEN total ELSE 0 END)`;

// ---- Dinero en mano de los entregadores ----

export interface DinheiroEntregador {
  entregador: string;
  /** Todo lo cobrado en dinero por él, desde siempre. */
  cobrado: number;
  /** Lo que ya ha entregado al dueño. */
  entregue: number;
  /** Lo que trae en mano ahora. */
  emMao: number;
  ultimoAcerto: { valor: number; ts: number } | null;
}

/** Para cada entregador (los dados de alta y los que han cerrado entregas en dinero), lo que trae en mano. */
export async function dinheiroDosEntregadores(): Promise<DinheiroEntregador[]> {
  const cobrado = await filas<{ entregador: string; v: string | number }>(
    `SELECT entregador, COALESCE(SUM(${sqlPartePagamento("dinheiro")}), 0) AS v FROM entregas_domicilio WHERE estado = 'entregue' AND entregador IS NOT NULL GROUP BY entregador`,
  );
  const acertos = await filas<{ entregador: string; v: string | number }>("SELECT entregador, COALESCE(SUM(valor), 0) AS v FROM acertos_entregador GROUP BY entregador");
  const ultimos = await filas<{ entregador: string; valor: string | number; criado_em: string | number }>(
    "SELECT DISTINCT ON (entregador) entregador, valor, criado_em FROM acertos_entregador ORDER BY entregador, criado_em DESC",
  );
  const nomes = new Set<string>([...(await leerEntregadores()).map((e) => e.nombre), ...cobrado.map((f) => f.entregador)]);
  return [...nomes]
    .map((n) => {
      const c = Number(cobrado.find((f) => f.entregador === n)?.v ?? 0);
      const e = Number(acertos.find((f) => f.entregador === n)?.v ?? 0);
      const u = ultimos.find((f) => f.entregador === n);
      return { entregador: n, cobrado: c, entregue: e, emMao: c - e, ultimoAcerto: u ? { valor: Number(u.valor), ts: Number(u.criado_em) } : null };
    })
    .sort((a, b) => b.emMao - a.emMao || a.entregador.localeCompare(b.entregador));
}

export async function dinheiroDoEntregador(nome: string): Promise<DinheiroEntregador> {
  return (await dinheiroDosEntregadores()).find((d) => d.entregador === nome) ?? { entregador: nome, cobrado: 0, entregue: 0, emMao: 0, ultimoAcerto: null };
}

/**
 * El dueño ha recibido todo lo que traía el entregador: queda a cero. El valor se calcula en la misma
 * sentencia, para que una entrega cobrada a la vez no se pierda. Devuelve lo recibido (0 si no traía nada).
 */
/** Chave de idempotência limpa (duplo clique/retry do mesmo formulário regista uma só vez). */
function limparChave(chaveIdempotencia?: string): string {
  return (chaveIdempotencia ?? "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 80);
}

export async function zerarDinheiroEntregador(
  nome: string,
  ts = Date.now(),
  esperado?: number,
  chaveIdempotencia?: string,
): Promise<number | null> {
  // Com valor real inserido no ecrã (total ou parcial), regista exatamente esse: se o em mão
  // baixou entretanto, recusa (null) em vez de registar outro valor; se subiu, o resto fica.
  if (esperado !== undefined && (!Number.isFinite(esperado) || esperado <= 0)) return null;
  const chave = limparChave(chaveIdempotencia);
  const id = chave ? `acerto-${chave}` : `acerto-${ts}-${Math.random().toString(36).slice(2, 8)}`;
  const jaRegistado = async (): Promise<number | null | undefined> => {
    if (!chave) return undefined;
    const [e] = await filas<{ entregador: string; valor: string | number }>(
      "SELECT entregador, valor FROM acertos_entregador WHERE id = $1", [id]);
    if (!e) return undefined;
    return e.entregador === nome && (esperado === undefined || Number(e.valor) === Math.round(esperado))
      ? Number(e.valor) : null;
  };
  const antes = await jaRegistado();
  if (antes !== undefined) return antes;
  const r = await filas<{ valor: string | number }>(
    `INSERT INTO acertos_entregador (id, entregador, valor, criado_em)
     SELECT $1, $2, COALESCE($4::integer, s.v), $3 FROM (
       SELECT COALESCE((SELECT SUM(${sqlPartePagamento("dinheiro")}) FROM entregas_domicilio WHERE estado = 'entregue' AND entregador = $2), 0)
            - COALESCE((SELECT SUM(valor) FROM acertos_entregador WHERE entregador = $2), 0) AS v
     ) s WHERE s.v > 0 AND ($4::integer IS NULL OR $4::integer <= s.v)
     ON CONFLICT (id) DO NOTHING
     RETURNING valor`,
    [id, nome, ts, esperado === undefined ? null : Math.round(esperado)],
  );
  if (r.length) return Number(r[0].valor);
  const depois = await jaRegistado();
  if (depois !== undefined) return depois;
  return esperado === undefined ? 0 : null;
}

/**
 * O entregador entregou parte do que traía (ex.: tinha 20.000, deu 12.000, fica com 8.000).
 * Só regista se o valor for positivo e não passar do em mão calculado na mesma sentença;
 * devolve o registado, ou null se o valor não serve. O resto segue para «Com a empresa»
 * porque o em mão da empresa soma os acertos.
 */
export async function registarAcertoParcial(nome: string, valor: number, ts = Date.now(), chaveIdempotencia?: string): Promise<number | null> {
  if (!Number.isFinite(valor) || valor <= 0) return null;
  const chave = limparChave(chaveIdempotencia);
  const id = chave ? `acerto-${chave}` : `acerto-${ts}-${Math.random().toString(36).slice(2, 8)}`;
  const jaRegistado = async (): Promise<number | null | undefined> => {
    if (!chave) return undefined;
    const [e] = await filas<{ entregador: string; valor: string | number }>(
      "SELECT entregador, valor FROM acertos_entregador WHERE id = $1", [id]);
    if (!e) return undefined;
    return e.entregador === nome && Number(e.valor) === Math.round(valor) ? Number(e.valor) : null;
  };
  const antes = await jaRegistado();
  if (antes !== undefined) return antes;
  const r = await filas<{ valor: string | number }>(
    `INSERT INTO acertos_entregador (id, entregador, valor, criado_em)
     SELECT $1, $2, $4, $3 FROM (
       SELECT COALESCE((SELECT SUM(${sqlPartePagamento("dinheiro")}) FROM entregas_domicilio WHERE estado = 'entregue' AND entregador = $2), 0)
            - COALESCE((SELECT SUM(valor) FROM acertos_entregador WHERE entregador = $2), 0) AS v
     ) s WHERE $4 > 0 AND $4 <= s.v
     ON CONFLICT (id) DO NOTHING
     RETURNING valor`,
    [id, nome, ts, Math.round(valor)],
  );
  if (r.length) return Number(r[0].valor);
  const depois = await jaRegistado();
  return depois !== undefined ? depois : null;
}

// ---- Dinheiro em mão da empresa e depósitos no banco ----

/** O dinheiro físico com a empresa: acertos dos entregadores + dinheiro sem entregador − depósitos. */
const SQL_EM_MAO_EMPRESA = `
  COALESCE((SELECT SUM(valor) FROM acertos_entregador), 0)
  + COALESCE((SELECT SUM(${sqlPartePagamento("dinheiro")}) FROM entregas_domicilio
              WHERE estado = 'entregue'
                AND (entregador IS NULL OR btrim(entregador) = '')), 0)
  - COALESCE((SELECT SUM(valor) FROM depositos_banco), 0)`;

export interface DinheiroEmpresa {
  /** O que os entregadores já entregaram ao dono, desde sempre. */
  recebidoDosEntregadores: number;
  /** Cobrado em dinheiro em entregas entregues sem entregador: está com a empresa. */
  dinheiroSemEntregador: number;
  /** Total já depositado no banco. */
  depositos: number;
  /** Em mão com a empresa agora. */
  emMao: number;
  ultimosDepositos: { valor: number; ts: number }[];
  /** Todos os depósitos, por ordem: a repartição do saldo segue os movimentos por data. */
  movimentosDepositos: { valor: number; ts: number }[];
}

export async function dinheiroDaEmpresa(): Promise<DinheiroEmpresa> {
  const [totais] = await filas<{ acertos: string | number; sem_entregador: string | number; depositos: string | number }>(
    `SELECT COALESCE((SELECT SUM(valor) FROM acertos_entregador), 0) AS acertos,
            COALESCE((SELECT SUM(${sqlPartePagamento("dinheiro")}) FROM entregas_domicilio
                      WHERE estado = 'entregue'
                        AND (entregador IS NULL OR btrim(entregador) = '')), 0) AS sem_entregador,
            COALESCE((SELECT SUM(valor) FROM depositos_banco), 0) AS depositos`,
  );
  const ultimos = await filas<{ valor: string | number; criado_em: string | number }>(
    "SELECT valor, criado_em FROM depositos_banco ORDER BY criado_em DESC LIMIT 5",
  );
  const movimentos = await filas<{ valor: string | number; criado_em: string | number }>(
    "SELECT valor, criado_em FROM depositos_banco ORDER BY criado_em",
  );
  const recebidoDosEntregadores = Number(totais?.acertos ?? 0);
  const dinheiroSemEntregador = Number(totais?.sem_entregador ?? 0);
  const depositos = Number(totais?.depositos ?? 0);
  return {
    recebidoDosEntregadores,
    dinheiroSemEntregador,
    depositos,
    emMao: recebidoDosEntregadores + dinheiroSemEntregador - depositos,
    ultimosDepositos: ultimos.map((d) => ({ valor: Number(d.valor), ts: Number(d.criado_em) })),
    movimentosDepositos: movimentos.map((d) => ({ valor: Number(d.valor), ts: Number(d.criado_em) })),
  };
}

/**
 * O dono depositou na conta todo o dinheiro em mão: fica a zero e o valor passa para «na conta».
 * Calculado na mesma sentença, como o acerto do entregador: um segundo clique com em mão já a
 * zero não regista nada. Devolve o depositado (0 se não havia nada em mão).
 */
export async function registarDeposito(ts = Date.now(), esperado?: number, chaveIdempotencia?: string): Promise<number | null> {
  // Com valor real inserido no ecrã (total ou parcial), deposita exatamente esse: se o em mão
  // baixou entretanto, recusa (null) em vez de depositar outro valor; se subiu, o resto fica
  // «Com a empresa». Idempotente com a mesma chave (duplo clique/retry não deposita duas vezes).
  if (esperado !== undefined && (!Number.isFinite(esperado) || esperado <= 0)) return null;
  const chave = limparChave(chaveIdempotencia);
  const id = chave ? `deposito-${chave}` : `deposito-${ts}-${Math.random().toString(36).slice(2, 8)}`;
  const jaRegistado = async (): Promise<number | null | undefined> => {
    if (!chave) return undefined;
    const [e] = await filas<{ valor: string | number }>("SELECT valor FROM depositos_banco WHERE id = $1", [id]);
    if (!e) return undefined;
    return esperado === undefined || Number(e.valor) === Math.round(esperado) ? Number(e.valor) : null;
  };
  const antes = await jaRegistado();
  if (antes !== undefined) return antes;
  const r = await filas<{ valor: string | number }>(
    `INSERT INTO depositos_banco (id, valor, criado_em)
     SELECT $1, COALESCE($3::integer, s.v), $2 FROM (SELECT (${SQL_EM_MAO_EMPRESA}) AS v) s
     WHERE s.v > 0 AND ($3::integer IS NULL OR $3::integer <= s.v)
     ON CONFLICT (id) DO NOTHING
     RETURNING valor`,
    [id, ts, esperado === undefined ? null : Math.round(esperado)],
  );
  if (r.length) return Number(r[0].valor);
  const depois = await jaRegistado();
  if (depois !== undefined) return depois;
  return esperado === undefined ? 0 : null;
}

// ---- Fecho pendente do TPA ----

/**
 * O pendente do TPA: TPA entregue depois do arranque da função (total TPA entregue menos a
 * base registada no arranque, para o TPA antigo — que pode já ter caído na conta — não entrar),
 * mais o ajuste manual do dono, menos os fechos já realizados. Corrigir uma entrega TPA
 * (sair de entregue, mudar pagamento/valor) mexe no total e o pendente acompanha; se o fecho
 * já tinha sido feito, o pendente pode ficar negativo — mostra-se a vermelho, não se esconde,
 * e o ajuste manual acerta-o.
 */
const SQL_TPA_ENTREGUE = `COALESCE((SELECT SUM(${sqlPartePagamento("tpa")}) FROM entregas_domicilio
              WHERE estado = 'entregue'), 0)`;
const SQL_FECHO_PENDENTE = `(${SQL_TPA_ENTREGUE}
  - COALESCE((SELECT base_tpa FROM fecho_pendente WHERE id = 1), 0)
  + COALESCE((SELECT ajuste FROM fecho_pendente WHERE id = 1), 0)
  - COALESCE((SELECT SUM(valor) FROM fechos_tpa), 0))`;

/**
 * Arranque da função: se a linha da base ainda não existe, regista o TPA entregue até aqui
 * como base (esse dinheiro antigo não entra no pendente). O esquema faz isto ao arrancar,
 * antes de qualquer entrega nova; exportada para o teste do cenário de arranque.
 */
export async function semearBaseFechoPendente(): Promise<void> {
  await ejecutar(
    `INSERT INTO fecho_pendente (id, base_tpa, ajuste) SELECT 1, ${SQL_TPA_ENTREGUE}, 0
     ON CONFLICT (id) DO NOTHING`,
  );
}

/** Linha da base com base zero, só para o ajuste/fecho terem onde escrever se ela faltar. */
async function garantirLinhaFechoPendente(): Promise<void> {
  await ejecutar("INSERT INTO fecho_pendente (id, base_tpa, ajuste) VALUES (1, 0, 0) ON CONFLICT (id) DO NOTHING");
}

export interface FechoPendenteTpa {
  /** Quanto está pendente de fecho do TPA agora (pode ser negativo após correção pós-fecho). */
  pendente: number;
  /** Total já fechado (caiu na conta) desde sempre. */
  fechos: number;
  ultimosFechos: { valor: number; ts: number }[];
}

export async function fechoPendenteTpa(): Promise<FechoPendenteTpa> {
  const [totais] = await filas<{ pendente: string | number; fechos: string | number }>(
    `SELECT ${SQL_FECHO_PENDENTE} AS pendente,
            COALESCE((SELECT SUM(valor) FROM fechos_tpa), 0) AS fechos`,
  );
  const ultimos = await filas<{ valor: string | number; criado_em: string | number }>(
    "SELECT valor, criado_em FROM fechos_tpa ORDER BY criado_em DESC LIMIT 5",
  );
  return {
    pendente: Number(totais?.pendente ?? 0),
    fechos: Number(totais?.fechos ?? 0),
    ultimosFechos: ultimos.map((f) => ({ valor: Number(f.valor), ts: Number(f.criado_em) })),
  };
}

/**
 * «Fecho realizado»: o dono fez o fecho do TPA e este valor caiu na conta. Sai do pendente e
 * entra em «Na conta bancária» (a repartição trata disso). Só regista se for positivo e não
 * passar do pendente calculado na mesma sentença; devolve o registado, ou null se não serve.
 */
export async function registarFechoTpa(
  valorBruto: number,
  ts = Date.now(),
  chaveIdempotencia?: string,
): Promise<number | null> {
  const valor = Math.round(valorBruto);
  if (!Number.isFinite(valor) || valor <= 0) return null;
  await garantirLinhaFechoPendente();
  // Idempotente em duplo clique/retry: a mesma chave regista uma só vez; repetir com o mesmo
  // valor devolve o já registado, com valor diferente recusa.
  const chave = limparChave(chaveIdempotencia);
  const id = chave ? `fecho-tpa-${chave}` : `fecho-tpa-${ts}-${Math.random().toString(36).slice(2, 8)}`;
  if (chave) {
    const [existente] = await filas<{ valor: string | number }>("SELECT valor FROM fechos_tpa WHERE id = $1", [id]);
    if (existente) return Number(existente.valor) === valor ? valor : null;
  }
  const r = await filas<{ valor: string | number }>(
    `INSERT INTO fechos_tpa (id, valor, criado_em)
     SELECT $1, $3::integer, $2 FROM (SELECT ${SQL_FECHO_PENDENTE} AS v) s
     WHERE $3::integer > 0 AND $3::integer <= s.v
     ON CONFLICT (id) DO NOTHING
     RETURNING valor`,
    [id, ts, valor],
  );
  if (r.length) return Number(r[0].valor);
  if (chave) {
    const [existente] = await filas<{ valor: string | number }>("SELECT valor FROM fechos_tpa WHERE id = $1", [id]);
    if (existente) return Number(existente.valor) === valor ? valor : null;
  }
  return null;
}

/**
 * Ajuste manual: o dono diz quanto do caixa está pendente de fecho agora (ex.: o TPA de antes
 * desta função que ainda não caiu). Não inventa dinheiro: só reclassifica entre «Na conta» e
 * «Fecho pendente», por isso o valor não pode passar do máximo que a rota calcula
 * (pendente atual + o que está na conta). Devolve o pendente que ficou, ou null se não serve.
 */
export async function ajustarFechoPendente(valorBruto: number, maximo: number, ts = Date.now()): Promise<number | null> {
  const valor = Math.round(valorBruto);
  // Pendente negativo (correção pós-fecho) com a conta a zero: ajustar para 0 tem de funcionar,
  // por isso o teto nunca é negativo.
  if (!Number.isFinite(valor) || valor < 0 || !Number.isFinite(maximo) || valor > Math.max(0, maximo)) return null;
  await garantirLinhaFechoPendente();
  const r = await filas<{ pendente: string | number }>(
    `UPDATE fecho_pendente SET ajuste = ajuste + ($1::integer - ${SQL_FECHO_PENDENTE})
     WHERE id = 1
     RETURNING $1::integer AS pendente`,
    [valor],
  );
  void ts;
  return r.length ? Number(r[0].pendente) : null;
}

/** El dueño contesta él a un contacto del móvil: sigue en «persona», con un motivo que ya no pregunta. */
export async function contactoRespondesTu(leadId: string, de: string, para: string, ts = Date.now()): Promise<boolean> {
  let cambio = 0;
  await transaccion(async (c) => {
    cambio = await c.ejecutar("UPDATE leads SET motivo_persona = $1, actualizado_en = $2 WHERE id = $3 AND estado = 'persona' AND motivo_persona = $4", [para, ts, leadId, de]);
    if (cambio > 0) await registrarActividad(c, leadId, `contacto-${leadId}-${ts}`, para, ts);
  });
  if (cambio > 0) avisarCambio("leads");
  return cambio > 0;
}

// ---- Análisis de las conversaciones (entregas acordadas fuera del asistente) ----

export async function ultimaAnalise(leadId: string): Promise<number> {
  const [f] = await filas<{ ultimo_ts: string | number }>("SELECT ultimo_ts FROM analise_entregas WHERE lead_id = $1", [leadId]);
  return f ? Number(f.ultimo_ts) : 0;
}

export async function marcarAnalise(leadId: string, ultimoTs: number, ts = Date.now()): Promise<void> {
  await ejecutar(
    `INSERT INTO analise_entregas (lead_id, ultimo_ts, analisado_em) SELECT $1, $2, $3 WHERE EXISTS (SELECT 1 FROM leads WHERE id = $1)
     ON CONFLICT (lead_id) DO UPDATE SET ultimo_ts = $2, analisado_em = $3`,
    [leadId, ultimoTs, ts],
  );
}

/** Los clientes (no de ejemplo) con algún mensaje desde `desde`. */
export async function leadsComMensagensDesde(desde: number): Promise<string[]> {
  const r = await filas<{ lead_id: string }>(
    "SELECT DISTINCT m.lead_id FROM mensajes m JOIN leads l ON l.id = m.lead_id WHERE m.ts >= $1 AND NOT l.ejemplo AND l.origen <> 'prueba'",
    [desde],
  );
  return r.map((f) => f.lead_id);
}

/** Conversaciones con mensajes desde `desde` que lleva una persona: en estado «persona» o con algún mensaje escrito a mano. */
export async function leadsAtendidosPorPessoaDesde(desde: number): Promise<string[]> {
  const r = await filas<{ lead_id: string }>(
    `SELECT DISTINCT m.lead_id FROM mensajes m JOIN leads l ON l.id = m.lead_id
     WHERE m.ts >= $1 AND NOT l.ejemplo AND l.origen <> 'prueba' AND l.estado <> 'spam'
       AND (l.estado = 'persona' OR EXISTS (SELECT 1 FROM mensajes h WHERE h.lead_id = l.id AND h.manual))`,
    [desde],
  );
  return r.map((f) => f.lead_id);
}

// ---- Tasa adicional del entregador ----

/**
 * El entregador pone una tasa adicional (cliente en otro sitio, muy lejos): se suma al total a cobrar.
 * `valor` sustituye a la anterior (0 la quita). Solo en entregas por hacer. Devuelve la entrega como queda.
 */
export async function definirTaxaExtra(id: string, valor: number, autor: string, motivo: string | null, ts = Date.now()): Promise<EntregaDomicilio | null> {
  let resultado: EntregaDomicilio | null = null;
  await transaccion(async (c) => {
    const [f] = await c.filas<FilaEntregaDomicilio>(
      `UPDATE entregas_domicilio SET total = total - taxa_extra + $1, taxa_extra = $1, actualizado_en = $2
       WHERE id = $3 AND estado IN ('agendada', 'em_rota') RETURNING *`,
      [valor, ts, id],
    );
    if (!f) return;
    resultado = aEntregaDomicilio(f);
    const texto = valor > 0 ? `Taxa adicional de ${formatoImporte(valor, "AOA")} (${autor})${motivo ? ` · ${motivo}` : ""}` : `Taxa adicional retirada (${autor})`;
    await registrarActividad(c, f.lead_id, `taxa-extra-${id}-${ts}`, texto, ts);
  });
  if (resultado) avisarCambio("leads");
  return resultado;
}

// ---- Mensajes entre el equipo y el entregador ----

export interface MensagemEntrega {
  id: string;
  de: "entregador" | "equipa";
  autor: string;
  texto: string;
  temAudio: boolean;
  criadoEm: number;
  editada?: boolean;
  reacoes?: { equipa?: string; entregador?: string };
}

/**
 * Lo que se hace con un mensaje de la conversación de una entrega: editar o apagar uno propio, o
 * reaccionar (emoji vacío lo quita). Devuelve el error, o null si se hizo.
 */
export async function acaoMensagemEntrega(
  entregaId: string,
  id: string,
  quem: "entregador" | "equipa",
  a: { acao: "editar"; texto: string } | { acao: "apagar" } | { acao: "reagir"; emoji: string },
): Promise<string | null> {
  const [f] = await filas<{ de: string; tem: boolean }>("SELECT de, audio IS NOT NULL AS tem FROM mensagens_entrega WHERE entrega_id = $1 AND id = $2", [entregaId, id]);
  if (!f) return "Essa mensagem já não existe";
  if (a.acao === "reagir") {
    await ejecutar(`UPDATE mensagens_entrega SET ${quem === "equipa" ? "reacao_equipa" : "reacao_entregador"} = $1 WHERE entrega_id = $2 AND id = $3`, [a.emoji || null, entregaId, id]);
  } else if (f.de !== quem) {
    return "Só podes mudar as tuas mensagens";
  } else if (a.acao === "apagar") {
    await ejecutar("DELETE FROM mensagens_entrega WHERE entrega_id = $1 AND id = $2", [entregaId, id]);
  } else {
    const texto = a.texto.trim().slice(0, 2000);
    if (!texto && !f.tem) return "Escreve a mensagem";
    await ejecutar("UPDATE mensagens_entrega SET texto = $1, editada = true WHERE entrega_id = $2 AND id = $3", [texto, entregaId, id]);
  }
  avisarCambio("leads");
  return null;
}

/** Guarda un mensaje (texto, audio o los dos). Devuelve su id, o null si la entrega no existe. */
export async function guardarMensagemEntrega(
  m: { entregaId: string; de: "entregador" | "equipa"; autor: string; texto: string; audio?: { mime: string; datos: Uint8Array } | null },
  ts = Date.now(),
): Promise<string | null> {
  const id = `msg-${ts}-${Math.random().toString(36).slice(2, 8)}`;
  const n = await ejecutar(
    `INSERT INTO mensagens_entrega (id, entrega_id, de, autor, texto, mime, audio, criado_em)
     SELECT $1, $2, $3, $4, $5, $6, $7, $8 WHERE EXISTS (SELECT 1 FROM entregas_domicilio WHERE id = $2)`,
    [id, m.entregaId, m.de, m.autor, m.texto, m.audio?.mime ?? null, m.audio?.datos ?? null, ts],
  );
  if (n === 0) return null;
  avisarCambio("leads");
  return id;
}

/** La conversación de una entrega, de la más antigua a la más nueva (con el audio antiguo del entregador, si lo hay). */
export async function leerMensagensEntrega(entregaId: string): Promise<MensagemEntrega[]> {
  const r = await filas<{
    id: string;
    de: "entregador" | "equipa";
    autor: string;
    texto: string;
    tem: boolean;
    criado_em: string | number;
    editada: boolean | null;
    reacao_equipa: string | null;
    reacao_entregador: string | null;
  }>(
    "SELECT id, de, autor, texto, audio IS NOT NULL AS tem, criado_em, editada, reacao_equipa, reacao_entregador FROM mensagens_entrega WHERE entrega_id = $1 ORDER BY criado_em",
    [entregaId],
  );
  const lista: MensagemEntrega[] = r.map((f) => ({
    id: f.id,
    de: f.de,
    autor: f.autor,
    texto: f.texto,
    temAudio: f.tem,
    criadoEm: Number(f.criado_em),
    ...(f.editada ? { editada: true } : {}),
    ...(f.reacao_equipa || f.reacao_entregador
      ? { reacoes: { ...(f.reacao_equipa ? { equipa: f.reacao_equipa } : {}), ...(f.reacao_entregador ? { entregador: f.reacao_entregador } : {}) } }
      : {}),
  }));
  const [antigo] = await filas<{ creado_en: string | number }>("SELECT creado_en FROM audios_entrega WHERE entrega_id = $1", [entregaId]);
  if (antigo) lista.unshift({ id: "antigo", de: "entregador", autor: "Entregador", texto: "", temAudio: true, criadoEm: Number(antigo.creado_en) });
  return lista;
}

export async function leerAudioMensagemEntrega(entregaId: string, id: string): Promise<{ mime: string; datos: Uint8Array } | null> {
  if (id === "antigo") return leerAudioEntrega(entregaId);
  const [f] = await filas<{ mime: string | null; audio: Uint8Array | null }>("SELECT mime, audio FROM mensagens_entrega WHERE entrega_id = $1 AND id = $2", [entregaId, id]);
  return f?.audio && f.mime ? { mime: f.mime, datos: new Uint8Array(f.audio) } : null;
}

// ---- Limpieza: los audios viejos de las entregas ----

/** Borra los audios de antes de `antesDe` (ms). Los mensajes quedan, con una nota. Devuelve cuántos audios. */
/** Una venta ya entregada que viene de una hoja: se apunta tal cual, sin tocar las marcaciones del cliente. */
export async function importarEntregaFeita(e: EntregaDomicilio, nota: string): Promise<boolean> {
  let nova = false;
  await transaccion(async (c) => {
    const n = await c.ejecutar(
      `INSERT INTO entregas_domicilio (id, lead_id, nombre, telefono, producto, cantidad, precio, subtotal, zona, taxa, total, dia, hora, local,
         local_por_confirmar, estado, motivo, pagamento, audio, creado_en, actualizado_en, taxa_extra, itens)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, false, 'entregue', NULL, $15, NULL, $16, $16, 0, $17::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [e.id, e.leadId, e.nombre, e.telefono, e.producto, e.cantidad, e.precio, e.subtotal, e.zona, e.taxa, e.total, e.dia, e.hora, e.local, e.pagamento, e.creadoEn, JSON.stringify(itensDaEntrega(e))],
    );
    nova = n > 0;
    if (nova) await registrarActividad(c, e.leadId, `import-${e.id}`, nota, e.creadoEn);
  });
  if (nova) avisarCambio("leads");
  return nova;
}

// ---- Fotos, áudios y documentos de las conversaciones ----

/** Los clientes con conversación, del último mensaje al más antiguo: para reencaminhar un mensaje. */
export async function contatosParaReencaminhar(limite = 300): Promise<{ id: string; nombre: string; telefono: string; ultimo: number }[]> {
  const r = await filas<{ id: string; nombre: string; telefono: string; ultimo: string | number }>(
    `SELECT l.id, l.nombre, l.telefono, MAX(m.ts) AS ultimo FROM leads l JOIN mensajes m ON m.lead_id = l.id
     WHERE NOT l.ejemplo AND l.estado <> 'spam' AND l.silenciado_en IS NULL
     GROUP BY l.id, l.nombre, l.telefono ORDER BY ultimo DESC LIMIT $1`,
    [limite],
  );
  return r.map((f) => ({ id: f.id, nombre: f.nombre, telefono: f.telefono, ultimo: Number(f.ultimo) }));
}

export async function guardarMidia(mensajeId: string, m: { tipo: TipoMidia; mime: string; nome?: string | null; datos: Uint8Array }): Promise<void> {
  await filas(
    `INSERT INTO midias_mensajes (mensaje_id, tipo, mime, nome, datos, creado_en) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (mensaje_id) DO NOTHING`,
    [mensajeId, m.tipo, m.mime, m.nome ?? null, m.datos, Date.now()],
  );
  // El mensaje puede haberse guardado antes sin el tipo (llega en lote): se le pone.
  const n = await filas<{ lead_id: string }>("UPDATE mensajes SET midia = $1 WHERE id = $2 AND midia IS NULL RETURNING lead_id", [m.tipo, mensajeId]);
  if (n.length) avisarCambio("leads");
}

export async function leerMidia(mensajeId: string): Promise<{ tipo: TipoMidia; mime: string; nome: string | null; datos: Uint8Array } | null> {
  const [f] = await filas<{ tipo: TipoMidia; mime: string; nome: string | null; datos: Uint8Array }>("SELECT tipo, mime, nome, datos FROM midias_mensajes WHERE mensaje_id = $1", [mensajeId]);
  return f ? { ...f, datos: new Uint8Array(f.datos) } : null;
}

/** Los archivos de más de `antesDe` se borran; el mensaje se queda con su texto. */
export async function apagarMidiasAntigas(antesDe: number): Promise<number> {
  const r = await filas<{ mensaje_id: string }>("DELETE FROM midias_mensajes WHERE creado_en < $1 RETURNING mensaje_id", [antesDe]);
  return r.length;
}

/** La reacción (emoji) de la loja o del cliente a un mensaje; null la quita. Devuelve si existía el mensaje. */
export async function definirReacao(mensajeId: string, emoji: string | null, de: "loja" | "cliente", leadId?: string): Promise<boolean> {
  const columna = de === "loja" ? "reacao" : "reacao_cliente";
  const r = leadId
    ? await filas<{ id: string }>(`UPDATE mensajes SET ${columna} = $1 WHERE id = $2 AND lead_id = $3 RETURNING id`, [emoji, mensajeId, leadId])
    : await filas<{ id: string }>(`UPDATE mensajes SET ${columna} = $1 WHERE id = $2 RETURNING id`, [emoji, mensajeId]);
  if (r.length) avisarCambio("leads");
  return r.length > 0;
}

// ---- Fotos de los productos del catálogo ----

export async function guardarFotoProduto(chave: string, mime: string, datos: Uint8Array): Promise<void> {
  await ejecutar(
    `INSERT INTO fotos_produtos (chave, mime, datos, atualizado_em) VALUES ($1, $2, $3, $4)
     ON CONFLICT (chave) DO UPDATE SET mime = EXCLUDED.mime, datos = EXCLUDED.datos, atualizado_em = EXCLUDED.atualizado_em`,
    [chave, mime, datos, Date.now()],
  );
}

export async function leerFotoProduto(chave: string): Promise<{ mime: string; datos: Uint8Array; atualizadoEm: number } | null> {
  const [f] = await filas<{ mime: string; datos: Uint8Array; atualizado_em: string | number }>("SELECT mime, datos, atualizado_em FROM fotos_produtos WHERE chave = $1", [chave]);
  return f ? { mime: f.mime, datos: new Uint8Array(f.datos), atualizadoEm: Number(f.atualizado_em) } : null;
}

export async function apagarFotoProduto(chave: string): Promise<void> {
  await ejecutar("DELETE FROM fotos_produtos WHERE chave = $1", [chave]);
}

/** Las claves de los productos con foto y cuándo cambió (para no mostrar una vieja de caché). */
export async function fotosDosProdutos(): Promise<Record<string, number>> {
  const r = await filas<{ chave: string; atualizado_em: string | number }>("SELECT chave, atualizado_em FROM fotos_produtos");
  return Object.fromEntries(r.map((f) => [f.chave, Number(f.atualizado_em)]));
}

/** El texto nuevo de un mensaje que su autor editó en el WhatsApp. Devuelve si existía. */
export async function editarTextoMensagem(mensajeId: string, texto: string): Promise<boolean> {
  const r = await filas<{ id: string }>("UPDATE mensajes SET texto = $1, editada = true WHERE id = $2 RETURNING id", [texto.slice(0, 4096), mensajeId]);
  if (r.length) avisarCambio("leads");
  return r.length > 0;
}

/** Las conversaciones fijadas (cuándo) y el mensaje fijado de cada conversación. */
export async function leerFixados(): Promise<{ conversas: Record<string, number>; mensagens: Record<string, string> }> {
  const r = await filas<{ lead_id: string; conversa_em: string | number | null; mensagem_id: string | null }>("SELECT lead_id, conversa_em, mensagem_id FROM fixados");
  const conversas: Record<string, number> = {};
  const mensagens: Record<string, string> = {};
  for (const f of r) {
    if (f.conversa_em != null) conversas[f.lead_id] = Number(f.conversa_em);
    if (f.mensagem_id) mensagens[f.lead_id] = f.mensagem_id;
  }
  return { conversas, mensagens };
}

/** Fija o suelta una conversación (sale arriba en la lista) o un mensaje (sale arriba en la conversación). */
export async function fixar(leadId: string, o: { conversa?: boolean; mensagemId?: string | null }): Promise<void> {
  await transaccion(async (c) => {
    await c.ejecutar("INSERT INTO fixados (lead_id) VALUES ($1) ON CONFLICT (lead_id) DO NOTHING", [leadId]);
    if (o.conversa !== undefined) await c.ejecutar("UPDATE fixados SET conversa_em = $1 WHERE lead_id = $2", [o.conversa ? Date.now() : null, leadId]);
    if (o.mensagemId !== undefined) await c.ejecutar("UPDATE fixados SET mensagem_id = $1 WHERE lead_id = $2", [o.mensagemId, leadId]);
    await c.ejecutar("DELETE FROM fixados WHERE lead_id = $1 AND conversa_em IS NULL AND mensagem_id IS NULL", [leadId]);
  });
  avisarCambio("leads");
}

/** Quita un mensaje de la conversación en el CRM (en el WhatsApp del cliente no se puede borrar). */
export async function apagarMensagem(leadId: string, mensajeId: string): Promise<boolean> {
  let ok = false;
  await transaccion(async (c) => {
    ok = (await c.ejecutar("DELETE FROM mensajes WHERE lead_id = $1 AND id = $2", [leadId, mensajeId])) > 0;
    if (ok) await c.ejecutar("DELETE FROM midias_mensajes WHERE mensaje_id = $1", [mensajeId]);
  });
  if (ok) avisarCambio("leads");
  return ok;
}

export async function apagarAudiosAntigos(antesDe: number): Promise<number> {
  let n = 0;
  await transaccion(async (c) => {
    n += await c.ejecutar(
      `UPDATE mensagens_entrega SET audio = NULL, mime = NULL,
         texto = CASE WHEN texto = '' THEN '(áudio apagado: tinha mais de 3 meses)' ELSE texto END
       WHERE audio IS NOT NULL AND criado_em < $1`,
      [antesDe],
    );
    n += await c.ejecutar("DELETE FROM audios_entrega WHERE creado_en < $1", [antesDe]);
    await c.ejecutar("UPDATE entregas_domicilio SET audio = NULL WHERE audio IS NOT NULL AND id NOT IN (SELECT entrega_id FROM audios_entrega)");
  });
  if (n > 0) avisarCambio("leads");
  return n;
}

// ---- Finanzas ----

interface FilaLancamento {
  id: string;
  tipo: Lancamento["tipo"];
  data: string;
  descricao: string;
  categoria: string;
  fornecedor: string;
  produto: string;
  quantidade: number;
  valor: number;
  criado_em: string | number;
}

function aLancamento(f: FilaLancamento): Lancamento {
  return { id: f.id, tipo: f.tipo, data: f.data, descricao: f.descricao, categoria: f.categoria, fornecedor: f.fornecedor, produto: f.produto, quantidade: f.quantidade, valor: f.valor, criadoEm: Number(f.criado_em) };
}

export async function guardarLancamento(l: Lancamento): Promise<void> {
  await ejecutar(
    `INSERT INTO lancamentos (id, tipo, data, descricao, categoria, fornecedor, produto, quantidade, valor, criado_em)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (id) DO UPDATE SET tipo = EXCLUDED.tipo, data = EXCLUDED.data, descricao = EXCLUDED.descricao, categoria = EXCLUDED.categoria,
       fornecedor = EXCLUDED.fornecedor, produto = EXCLUDED.produto, quantidade = EXCLUDED.quantidade, valor = EXCLUDED.valor`,
    [l.id, l.tipo, l.data, l.descricao, l.categoria, l.fornecedor, l.produto, l.quantidade, l.valor, l.criadoEm],
  );
  avisarCambio("leads");
}

export async function apagarLancamento(id: string): Promise<boolean> {
  // A despesa do «Paguei» não se apaga sozinha: o pagamento ao entregador continuaria registado.
  const n = await ejecutar("DELETE FROM lancamentos WHERE id = $1 AND categoria <> $2", [id, CATEGORIA_PAGAMENTO_ENTREGADOR]);
  if (n > 0) avisarCambio("leads");
  return n > 0;
}

/** Los lanzamientos, de un intervalo de días (AAAA-MM-DD, ambos incluidos) o todos. */
export async function leerLancamentos(f: { desde?: string; hasta?: string } = {}): Promise<Lancamento[]> {
  const cond: string[] = [];
  const valores: unknown[] = [];
  if (f.desde) {
    valores.push(f.desde);
    cond.push(`data >= $${valores.length}`);
  }
  if (f.hasta) {
    valores.push(f.hasta);
    cond.push(`data <= $${valores.length}`);
  }
  const r = await filas<FilaLancamento>(`SELECT * FROM lancamentos ${cond.length ? `WHERE ${cond.join(" AND ")}` : ""} ORDER BY data DESC, criado_em DESC`, valores);
  return r.map(aLancamento);
}

// ---- Ajustes de las finanzas ----

export async function leerConfigFinancas(): Promise<ConfigFinancas> {
  const [f] = await filas<{ dados: Partial<ConfigFinancas> }>("SELECT dados FROM financas_config WHERE id = 1");
  return { ...CONFIG_FINANCAS, ...(f?.dados ?? {}) };
}

export async function guardarConfigFinancas(cambios: Partial<ConfigFinancas>): Promise<ConfigFinancas> {
  const nova = { ...(await leerConfigFinancas()), ...cambios };
  await ejecutar("INSERT INTO financas_config (id, dados) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET dados = EXCLUDED.dados", [json(nova)]);
  avisarCambio("leads");
  return nova;
}

export interface ResultadoPagamentoDespesaFixa {
  estado: "pago" | "ja_registado" | "nao_pendente" | "conflito";
  valorKz?: number;
  proximaData?: string;
}

/**
 * «Paguei» de uma despesa fixa, numa só transação: nasce o lançamento de despesa paga do mês
 * confirmado (só aí sai da caixa e entra no lucro), guarda-se o pagamento (USD/câmbio quando
 * houve) e o ciclo seguinte só volta a ficar a pagar 25 dias depois. Idempotente duas vezes:
 * a mesma chave devolve o já registado sem duplicar, e o mesmo ciclo com outra chave também
 * não paga outra vez (o lançamento tem id fixo por ciclo). Cancelar no ecrã não chama isto.
 */
export async function pagarDespesaFixa(
  entrada: {
    id: string;
    ciclo: string;
    /** AAAA-MM confirmado. */
    mes: string;
    /** AAAA-MM-DD do pagamento escolhido pelo dono; sem ele, hoje. É dele que contam os 25 dias. */
    diaPagamento?: string;
    valorKz: number;
    usdCentimos?: number;
    cambio?: number;
    chaveIdempotencia?: string;
  },
  hoy: string,
  ts = Date.now(),
): Promise<ResultadoPagamentoDespesaFixa> {
  const valorKz = Math.round(entrada.valorKz);
  const diaPagamento = entrada.diaPagamento ?? hoy;
  if (!entrada.id || !ehDataCompleta(entrada.ciclo) || !/^\d{4}-\d{2}$/.test(entrada.mes) || !ehDataCompleta(diaPagamento) || !(valorKz > 0)) return { estado: "conflito" };
  const chave = limparChave(entrada.chaveIdempotencia);
  let resultado: ResultadoPagamentoDespesaFixa = { estado: "nao_pendente" };
  await transaccion(async (c) => {
    // Linha da config bloqueada: dois cliques ao mesmo tempo esperam um pelo outro.
    await c.ejecutar("INSERT INTO financas_config (id, dados) VALUES (1, $1) ON CONFLICT (id) DO NOTHING", [json(CONFIG_FINANCAS)]);
    const [f] = await c.filas<{ dados: Partial<ConfigFinancas> }>("SELECT dados FROM financas_config WHERE id = 1 FOR UPDATE");
    const config: ConfigFinancas = { ...CONFIG_FINANCAS, ...(f?.dados ?? {}) };
    const fixa = config.despesasFixas.find((x) => x.id === entrada.id);
    if (!fixa) return;
    const pagamentos = fixa.pagamentos ?? [];
    if (chave) {
      const ja = pagamentos.find((p) => p.chaveIdempotencia === chave);
      if (ja) {
        resultado =
          ja.ciclo === entrada.ciclo && ja.valorKz === valorKz
            ? { estado: "ja_registado", valorKz: ja.valorKz, proximaData: fixa.proximaData }
            : { estado: "conflito" };
        return;
      }
    }
    if (pagamentos.some((p) => p.ciclo === entrada.ciclo)) {
      resultado = { estado: "ja_registado", proximaData: fixa.proximaData };
      return;
    }
    const lancamentos = (await c.filas<FilaLancamento>("SELECT * FROM lancamentos WHERE id LIKE $1", [`fixa-${fixa.id}-%`])).map(aLancamento);
    const pendente = despesasFixasPendentes([fixa], lancamentos, hoy, 0, new Set(config.fixasApagadas)).find((p) => p.ciclo === entrada.ciclo);
    if (!pendente) return;
    // A data escolhida manda: «Pago em» é ela e o regresso conta 25 dias a partir dela.
    const proximaData = somarDias(diaPagamento, 25);
    const pagamento: PagamentoDespesaFixa = {
      id: `fixa-pag-${fixa.id}-${entrada.ciclo}`,
      ciclo: entrada.ciclo,
      mes: entrada.mes,
      dia: diaPagamento,
      valorKz,
      ...(entrada.usdCentimos && entrada.usdCentimos > 0 ? { usdCentimos: Math.round(entrada.usdCentimos) } : {}),
      ...(entrada.cambio && entrada.cambio > 0 ? { cambio: Math.round(entrada.cambio * 100) / 100 } : {}),
      ...(chave ? { chaveIdempotencia: chave } : {}),
    };
    // O lançamento entra no mês confirmado, com a data completa do pagamento quando ela
    // cai nesse mês; se o mês confirmado é outro, entra no dia 1 dele (como antes).
    const dataLancamento = entrada.mes === diaPagamento.slice(0, 7) ? diaPagamento : `${entrada.mes}-01`;
    await c.ejecutar(
      `INSERT INTO lancamentos (id, tipo, data, descricao, categoria, fornecedor, produto, quantidade, valor, criado_em)
       VALUES ($1, 'despesa', $2, $3, $4, '', '', 0, $5, $6) ON CONFLICT (id) DO NOTHING`,
      [`fixa-${fixa.id}-${entrada.ciclo}`, dataLancamento, fixa.descricao, fixa.categoria || "Outras", valorKz, ts],
    );
    const nova: ConfigFinancas = {
      ...config,
      despesasFixas: config.despesasFixas.map((x) =>
        x.id === fixa.id ? { ...x, proximaData, pagamentos: [...pagamentos, pagamento].slice(-500) } : x,
      ),
    };
    await c.ejecutar("UPDATE financas_config SET dados = $1::text::jsonb WHERE id = 1", [json(nova)]);
    resultado = { estado: "pago", valorKz, proximaData };
  });
  if (resultado.estado === "pago") avisarCambio("leads");
  return resultado;
}


/**
 * Apagar o último pagamento lançado de uma despesa fixa (o dono lançou-o por engano, ex.:
 * como se não tivesse pago): sai o lançamento «fixa-…» e o registo do pagamento, os totais
 * recalculam por derivarem dos lançamentos, e o ciclo volta a ficar a pagar para ele o lançar
 * outra vez já com a data completa — sem ficar bloqueado em fixasApagadas. Só o último
 * pagamento se apaga por aqui; os anteriores são histórico.
 */
export async function apagarPagamentoDespesaFixa(id: string, lancamentoId: string): Promise<boolean> {
  if (!id || !lancamentoId.startsWith(`fixa-${id}-`)) return false;
  let apagou = false;
  await transaccion(async (c) => {
    await c.ejecutar("INSERT INTO financas_config (id, dados) VALUES (1, $1) ON CONFLICT (id) DO NOTHING", [json(CONFIG_FINANCAS)]);
    const [f] = await c.filas<{ dados: Partial<ConfigFinancas> }>("SELECT dados FROM financas_config WHERE id = 1 FOR UPDATE");
    const config: ConfigFinancas = { ...CONFIG_FINANCAS, ...(f?.dados ?? {}) };
    const fixa = config.despesasFixas.find((x) => x.id === id);
    if (!fixa) return;
    const pagamentos = [...(fixa.pagamentos ?? [])].sort((a, b) => a.dia.localeCompare(b.dia));
    const ultimo = pagamentos.at(-1) ?? null;
    const lancamentos = (await c.filas<FilaLancamento>("SELECT * FROM lancamentos WHERE id LIKE $1", [`fixa-${id}-%`])).map(aLancamento);
    const alvo = lancamentos.find((l) => l.id === lancamentoId) ?? null;
    const cicloAlvo = ultimo && lancamentoId === `fixa-${id}-${ultimo.ciclo}` ? ultimo.ciclo : null;
    if (!alvo && !cicloAlvo) return;
    // Só o último: um lançamento antigo com pagamento mais recente depois dele não se apaga aqui.
    if (!cicloAlvo && ultimo) return;
    if (!cicloAlvo && alvo && lancamentos.some((l) => l.data > alvo.data)) return;
    const sufixo = lancamentoId.slice(`fixa-${id}-`.length);
    const ciclo = cicloAlvo ?? (ehDataCompleta(sufixo) ? sufixo : /^\d{4}-\d{2}$/.test(sufixo) ? `${sufixo}-${String(Math.min(Math.max(1, fixa.dia || 1), 28)).padStart(2, "0")}` : null);
    if (!ciclo) return;
    if (alvo) await c.ejecutar("DELETE FROM lancamentos WHERE id = $1", [lancamentoId]);
    const nova: ConfigFinancas = {
      ...config,
      // O ciclo apagado volta a ficar a pagar (não fica em fixasApagadas a bloquear).
      fixasApagadas: config.fixasApagadas.filter((x) => x !== lancamentoId && x !== `fixa-${id}-${ciclo}` && x !== `fixa-${id}-${ciclo.slice(0, 7)}`),
      despesasFixas: config.despesasFixas.map((x) =>
        x.id === id
          ? { ...x, proximaData: ciclo, pagamentos: pagamentos.filter((p) => p.ciclo !== ciclo) }
          : x,
      ),
    };
    await c.ejecutar("UPDATE financas_config SET dados = $1::text::jsonb WHERE id = 1", [json(nova)]);
    apagou = true;
  });
  if (apagou) avisarCambio("leads");
  return apagou;
}

// ---- Pagos a los entregadores ----

export async function leerPagamentosEntregador(): Promise<{ entregador: string; valor: number; ts: number }[]> {
  const r = await filas<{ entregador: string; valor: number; criado_em: string | number }>("SELECT entregador, valor, criado_em FROM pagamentos_entregador ORDER BY criado_em");
  return r.map((f) => ({ entregador: f.entregador, valor: Number(f.valor), ts: Number(f.criado_em) }));
}

export async function registrarPagamentoEntregador(entregador: string, valor: number, ts = Date.now()): Promise<void> {
  await ejecutar("INSERT INTO pagamentos_entregador (id, entregador, valor, criado_em) VALUES ($1, $2, $3, $4)", [`pag-${ts}-${Math.random().toString(36).slice(2, 8)}`, entregador, valor, ts]);
  avisarCambio("leads");
}

/**
 * Botão «Paguei»: paga tudo o que se deve ao entregador E lança a despesa do mês, numa só
 * sentença. O devido calcula-se aqui dentro (ganho das entregues − já pago, como
 * ganhosDosEntregadores), por isso um duplo clique não regista duas vezes: o segundo encontra
 * devido zero e não insere nada. A despesa fica ligada ao pagamento pelo id («desp-pag-…») e na
 * categoria própria, para aparecer nas despesas sem baixar outra vez o lucro nem a caixa
 * (ver CATEGORIA_PAGAMENTO_ENTREGADOR). Devolve o pago, ou null se não havia nada a pagar.
 */
export async function registrarPagamentoEntregadorComDespesa(
  entregador: string,
  base: number,
  data: string,
  ts = Date.now(),
  esperado?: number,
  chaveIdempotencia?: string,
): Promise<number | null> {
  // Com valor real inserido no ecrã (total ou parcial), paga exatamente esse e a despesa nasce
  // só com esse valor: se o devido baixou entretanto, recusa (null) em vez de pagar outro
  // valor; se subiu, o resto fica a dever. Idempotente com a mesma chave: duplo clique/retry
  // de um parcial não paga nem lança a despesa duas vezes.
  if (esperado !== undefined && (!Number.isFinite(esperado) || esperado <= 0)) return null;
  const chave = limparChave(chaveIdempotencia);
  const sufixo = chave || `${ts}-${Math.random().toString(36).slice(2, 8)}`;
  const jaRegistado = async (): Promise<number | null | undefined> => {
    if (!chave) return undefined;
    const [e] = await filas<{ entregador: string; valor: string | number }>(
      "SELECT entregador, valor FROM pagamentos_entregador WHERE id = $1", [`pag-${sufixo}`]);
    if (!e) return undefined;
    return e.entregador === entregador && (esperado === undefined || Number(e.valor) === Math.round(esperado))
      ? Number(e.valor) : null;
  };
  const antes = await jaRegistado();
  if (antes !== undefined) return antes;
  const r = await filas<{ valor: string | number }>(
    `WITH devido AS (
       SELECT COALESCE((SELECT SUM($5 * GREATEST(1, cantidad) + taxa + taxa_extra)
                          FROM entregas_domicilio
                         WHERE estado = 'entregue' AND btrim(COALESCE(entregador, '')) = $2), 0)
            - COALESCE((SELECT SUM(valor) FROM pagamentos_entregador WHERE entregador = $2), 0) AS v
     ), pag AS (
       INSERT INTO pagamentos_entregador (id, entregador, valor, criado_em)
       SELECT $1, $2, COALESCE($9::integer, v), $3 FROM devido
       WHERE v > 0 AND ($9::integer IS NULL OR $9::integer <= v)
       ON CONFLICT (id) DO NOTHING
       RETURNING valor
     ), desp AS (
       INSERT INTO lancamentos (id, tipo, data, descricao, categoria, fornecedor, produto, quantidade, valor, criado_em)
       SELECT $6, 'despesa', $4, $7, $8, $2, '', 0, valor, $3 FROM pag
       RETURNING valor
     )
     SELECT valor FROM pag`,
    [
      `pag-${sufixo}`,
      entregador,
      ts,
      data,
      base,
      `desp-pag-${sufixo}`,
      `Pagamento ao entregador ${entregador}`,
      CATEGORIA_PAGAMENTO_ENTREGADOR,
      esperado === undefined ? null : Math.round(esperado),
    ],
  );
  if (!r.length) {
    const depois = await jaRegistado();
    return depois !== undefined ? depois : null;
  }
  avisarCambio("leads");
  return Number(r[0].valor);
}

// ---- Gasto en anuncios ----

export async function guardarGastoAnuncios(dias: { dia: string; centimos: number; moeda: string }[], ts = Date.now()): Promise<void> {
  if (!dias.length) return;
  await transaccion(async (c) => {
    for (const d of dias) {
      await c.ejecutar(
        "INSERT INTO gasto_anuncios (dia, centimos, moeda, atualizado_em) VALUES ($1, $2, $3, $4) ON CONFLICT (dia) DO UPDATE SET centimos = EXCLUDED.centimos, moeda = EXCLUDED.moeda, atualizado_em = EXCLUDED.atualizado_em",
        [d.dia, d.centimos, d.moeda, ts],
      );
    }
  });
}

export async function leerGastoAnuncios(): Promise<{ dia: string; centimos: number; moeda: string; atualizadoEm: number }[]> {
  const r = await filas<{ dia: string; centimos: string | number; moeda: string; atualizado_em: string | number }>("SELECT * FROM gasto_anuncios ORDER BY dia");
  return r.map((f) => ({ dia: f.dia, centimos: Number(f.centimos), moeda: f.moeda, atualizadoEm: Number(f.atualizado_em) }));
}

/** Los clientes que llegaron por un anuncio de Meta (con su id): para saber qué anuncio vende. */
export async function leadsDeAnuncios(): Promise<{ leadId: string; anuncioId: string; criadoEm: number }[]> {
  const r = await filas<{ id: string; anuncio: string; creado_en: string | number }>(
    "SELECT id, fuente->>'anuncioId' AS anuncio, creado_en FROM leads WHERE fuente->>'anuncioId' IS NOT NULL AND NOT ejemplo",
  );
  return r.map((f) => ({ leadId: f.id, anuncioId: f.anuncio, criadoEm: Number(f.creado_en) }));
}

// ---- Cambio de producto de una entrega ----

/**
 * Editar os produtos de uma entrega ainda aberta (agendada/em rota), no painel e na app do
 * entregador: trocar, mudar quantidades, adicionar adicionais e eliminar linhas erradas.
 * Pelo menos 1 produto. O total volta a somar subtotal + taxa da zona + taxa adicional.
 * Entregue/cancelada/remarcada recusa (null): corrige-se primeiro o estado.
 */
export async function editarProdutosEntrega(
  id: string,
  itens: ItemEntrega[],
  autor: string,
  ts = Date.now(),
): Promise<EntregaDomicilio | null> {
  if (!Array.isArray(itens) || itens.length < 1 || itens.length > 20) return null;
  if (itens.some((i) => !i.producto?.trim() || !Number.isInteger(i.cantidad) || i.cantidad < 1 || i.cantidad > 50 || !Number.isInteger(i.precio) || i.precio < 0)) return null;
  let resultado: EntregaDomicilio | null = null;
  await transaccion(async (c) => {
    const subtotal = subtotalItens(itens);
    const unidades = itens.reduce((s, i) => s + i.cantidad, 0);
    const [f] = await c.filas<FilaEntregaDomicilio>(
      `UPDATE entregas_domicilio SET producto = $1, cantidad = $2, precio = $3, itens = $4::jsonb, subtotal = $5,
         total = $5 + taxa + taxa_extra, actualizado_en = $6
       WHERE id = $7 AND estado IN ('agendada', 'em_rota') RETURNING *`,
      [itens[0].producto, unidades, itens[0].precio, JSON.stringify(itens), subtotal, ts, id],
    );
    if (!f) return;
    resultado = aEntregaDomicilio(f);
    await registrarActividad(c, f.lead_id, `produtos-${id}-${ts}`, `Produtos editados para ${resumoItens(resultado)} · total ${resultado.total} Kz (${autor})`, ts);
  });
  if (resultado) avisarCambio("leads");
  return resultado;
}
