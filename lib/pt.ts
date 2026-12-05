// El panel en portugués (E.I Store, Angola). Lo que el servidor guarda y calcula sigue en español
// (historial, códigos, textos de las pruebas); aquí se traduce solo al pintarlo. Puro: lo usa el navegador.

import type { DatosLineaMes, Frases, Sustantivo, Tono, Vocabulario } from "./vocabulario";
import type { EstadoLead } from "./tipos";

// ---- Las palabras del negocio ----

/** Los sustantivos del sector, en portugués. En la E.I Store, la «cita» es la entrega. */
const SUSTANTIVOS: Record<string, Sustantivo> = {
  cita: { singular: "entrega", plural: "entregas", genero: "f" },
  visita: { singular: "entrega", plural: "entregas", genero: "f" },
  entrega: { singular: "entrega", plural: "entregas", genero: "f" },
  cliente: { singular: "cliente", plural: "clientes", genero: "m" },
  paciente: { singular: "paciente", plural: "pacientes", genero: "m" },
  presupuesto: { singular: "orçamento", plural: "orçamentos", genero: "m" },
};

export function sustantivoPt(s: Sustantivo): Sustantivo {
  return SUSTANTIVOS[s.singular.toLowerCase()] ?? s;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const art = (s: Sustantivo, plural = false) => (s.genero === "f" ? (plural ? "as" : "a") : plural ? "os" : "o");
const um = (s: Sustantivo) => (s.genero === "f" ? "uma" : "um");
const adj = (s: Sustantivo, raiz: string, plural = false) => raiz + (s.genero === "f" ? "a" : "o") + (plural ? "s" : "");

/** Las frases del panel (las mismas claves que `frases()` de vocabulario.ts), en portugués. */
export function frasesPt(v: Vocabulario, moneda: { simbolo: string; nombre: string }): Frases {
  const cita = sustantivoPt(v.cita);
  const cliente = sustantivoPt(v.cliente);
  const Cita = cap(cita.singular);
  const Citas = cap(cita.plural);
  const conversion = (c: number) => `${Math.round(c)} % ${art(cita, true) === "as" ? "das" : "dos"} ${cita.plural} acabam em sim`;
  return {
    seccionClientes: cap(cliente.plural),
    buscarPlaceholder: `Procurar ${cliente.singular} ou telefone`,
    nuevoCliente: `+ ${cap(cliente.singular)}`,
    tituloNuevoCliente: `${cap(adj(cliente, "nov"))} ${cliente.singular}`,
    conTuAsistente: "Com o teu assistente",
    conCita: `Com ${cita.singular}`,
    teToca: "É a tua vez",
    teTocaATi: "É a tua vez",
    publicidad: "Publicidade",
    cerrados: "Fechados",
    cita: Cita,
    citaPasada: `${Cita} ${adj(cita, "passad")}`,
    citasHoyYManana: `${Citas} de hoje e amanhã`,
    sinCitasHoy: `Hoje não tens ${cita.plural}.`,
    citasAparecenAqui: `Aqui aparecem ${art(cita, true)} ${cita.plural} que o teu assistente marcar`,
    comoFue: `Como correu ${art(cita)} ${cita.singular}?`,
    comoFueCorto: "Como correu?",
    haDichoQueSi: "Disse que sim",
    noSigue: "Não continua",
    reabrir: "Reabrir",
    conversion,
    lineaMes(d: DatosLineaMes): string {
      const partes = [
        `${d.nuevos} ${d.nuevos === 1 ? cliente.singular : cliente.plural} ${adj(cliente, "nov", d.nuevos !== 1)}`,
        `${d.conCita} com ${cita.singular}`,
        `${d.si} ${d.si === 1 ? "disse" : "disseram"} que sim${d.si > 0 && d.importeSi ? ` (${d.importeSi})` : ""}`,
      ];
      if (d.conversion !== null) partes.push(conversion(d.conversion));
      if (d.medianaSegundos !== null) partes.push(`primeiro WhatsApp em ${d.medianaSegundos} s (mediana)`);
      return `Este mês: ${partes.join(" · ")}`;
    },
    nadieTeEspera: "Ninguém está à tua espera. O teu assistente trata de tudo.",
    cliente: cap(cliente.singular),
    contactoEjemplo: "Contacto de exemplo",
    pendientes: (n: number) => (n === 1 ? "1 pendente" : `${n} pendentes`),
    notasAyuda: `Só tu as vês; ${art(cliente)} ${cliente.singular}, nunca.`,
    notaPlaceholder: `Algo que queiras lembrar sobre ${cliente.genero === "f" ? "esta" : "este"} ${cliente.singular}`,
    etiquetasPlaceholder: "Separadas por vírgulas, ex.: Lobito, revendedor",
    datoPlaceholder: "Nome, como «produto»",
    importeConSimbolo: `Valor (${moneda.simbolo})`,
    cobradoConSimbolo: `Cobrado (${moneda.simbolo})`,
    zona: v.zona ? traducirServidor(v.zona) : null,
  };
}

export function nombresEtapaPt(v: Vocabulario): Record<EstadoLead, { nombre: string; tono: Tono }> {
  const cita = sustantivoPt(v.cita);
  return {
    nuevo: { nombre: "Com o teu assistente", tono: "gris" },
    conversacion: { nombre: "Com o teu assistente", tono: "gris" },
    visita: { nombre: `Com ${cita.singular}`, tono: "ok" },
    persona: { nombre: "É a tua vez", tono: "atencion" },
    spam: { nombre: "Publicidade", tono: "gris" },
  };
}

// ---- Textos que llegan del servidor ----

/** Frases enteras, tal como las escribe el servidor. */
const EXACTAS: Record<string, string> = {
  // Historial y avisos
  Llegó: "Chegou",
  "Ha contestado": "Respondeu",
  Reabierto: "Reaberto",
  "Ha vuelto a escribir": "Voltou a escrever",
  "Ha pedido que no le escribamos": "Pediu para não lhe escrevermos",
  "Devuelto a tu asistente": "Devolvido ao teu assistente",
  "Es publicidad": "É publicidade",
  "No es publicidad": "Não é publicidade",
  "Lo añadiste tú": "Adicionaste-o tu",
  "Te toca": "É a tua vez",
  Nota: "Nota",
  Pendiente: "Pendente",
  "Pendiente hecho": "Pendente feito",
  "Pendiente reabierto": "Pendente reaberto",
  "Pendiente borrado": "Pendente apagado",
  "Te ha pedido hablar contigo": "Pediu para falar contigo",
  "Lo llevas tú desde el panel": "Ficas tu com ele",
  "Asistente apagado · espera respuesta": "Assistente desligado · à espera de resposta",
  "No queda claro qué necesita": "Não se percebe o que precisa",
  "Tu asistente ya no le contesta. Contéstale desde el panel del ordenador o llámale.": "O teu assistente já não lhe responde. Responde-lhe a partir do painel ou liga-lhe.",
  "Te escribió desde tu web": "Escreveu-te a partir do teu site",
  "Escribió por WhatsApp": "Escreveu pelo WhatsApp",
  "Pidió información": "Pediu informação",
  "Ha dicho que sí": "Disse que sim",
  "No sigue": "Não continua",
  "Se le puede volver a escribir": "Pode-se voltar a escrever-lhe",
  // Quién habla en el hilo y separadores
  "Tu asistente": "O teu assistente",
  Tú: "Tu",
  "Mensaje de bienvenida": "Mensagem de boas-vindas",
  "Mensaje aprobado": "Mensagem aprovada",
  Hoy: "Hoje",
  Ayer: "Ontem",
  Mañana: "Amanhã",
  // Ajustes
  "Tu negocio": "O teu negócio",
  "Tu web": "O teu site",
  "Horario de citas": "Horário das marcações",
  Conexiones: "Ligações",
  Clásico: "Clássico",
  Azul: "Azul",
  Teja: "Telha",
  Violeta: "Violeta",
  Frambuesa: "Framboesa",
  Grafito: "Grafite",
  Otro: "Outro",
  España: "Espanha",
  México: "México",
  Zona: "Zona",
  // Ajustes → tipo de negocio
  Reformas: "Obras",
  "Visitas para presupuestar obras": "Visitas para orçamentar obras",
  Inmobiliaria: "Imobiliária",
  "Pisos, visitas y comisiones": "Casas, visitas e comissões",
  Clínica: "Clínica",
  "Citas para pacientes": "Consultas para pacientes",
  "Tu negocio, desde cero": "O teu negócio, de raiz",
  // Ajustes → Ligações
  "OpenAI (tu asistente)": "OpenAI (o teu assistente)",
  "Claude (tu asistente)": "Claude (o teu assistente)",
  "Falta la clave de OpenAI": "Falta a chave da OpenAI",
  "Falta la clave de Claude": "Falta a chave do Claude",
  "Sin conectar": "Sem ligação",
  Conectado: "Ligado",
  "Mensajes que llegan a tu servidor": "Mensagens que chegam ao teu servidor",
  "Mensajes que llegan a este ordenador": "Mensagens que chegam a este computador",
  "Primero conecta tu WhatsApp": "Liga primeiro o teu WhatsApp",
  "Primero vincula el móvil de pruebas": "Vincula primeiro o telemóvel de teste",
  "Modo prueba · sin vincular: escanea el QR": "Modo de teste · sem vincular: lê o QR",
  "Modo prueba · falta la lista de números permitidos": "Modo de teste · falta a lista de números permitidos",
  "Llegan del móvil de pruebas, solo de los números permitidos": "Chegam do telemóvel de teste, só dos números permitidos",
  "WhatsApp no recibe mensajes: el túnel está cerrado": "O WhatsApp não recebe mensagens: o túnel está fechado",
  "Tu app de Meta no escucha esta cuenta: no llegarían los mensajes": "A tua app da Meta não ouve esta conta: as mensagens não chegariam",
  "Meta avisa a otra dirección": "A Meta avisa outro endereço",
  "Aún no ha llegado nada de Meta desde que se abrió": "Ainda não chegou nada da Meta desde que abriu",
  "Tus datos": "Os teus dados",
  "Va lento: cada respuesta tarda más": "Está lento: cada resposta demora mais",
  "Tus datos se guardan en tu servidor y se copian cada día": "Os teus dados ficam guardados no teu servidor e são copiados todos os dias",
  "Tus datos se guardan en este ordenador, en la carpeta datos/. Haz copia de esa carpeta.": "Os teus dados ficam guardados neste computador. Faz cópia da pasta de dados.",
  Acceso: "Acesso",
  "El panel se puede abrir desde internet: cierra el CRM": "O painel pode abrir-se a partir da internet: fecha o CRM",
  "No se ha podido comprobar ahora mismo": "Não foi possível verificar agora",
  "No se ha podido comprobar el token de Meta": "Não foi possível verificar o token da Meta",
  "El token de Meta no caduca": "O token da Meta não caduca",
  "El token de Meta es válido": "O token da Meta é válido",
  "No se ha podido comprobar si el token de Meta caduca": "Não foi possível verificar se o token da Meta caduca",
  "Usa el permanente del usuario del sistema": "Usa o permanente do utilizador do sistema",
  "Hola, quiero más información.": "Olá, quero mais informações.",
  // Estado del sistema
  "Todo funciona": "Tudo funciona",
  Arreglar: "Corrigir",
  Cambiar: "Mudar",
  "Tu app escucha esta cuenta": "A tua app ouve esta conta",
  "Meta avisa a tu servidor": "A Meta avisa o teu servidor",
  "Meta avisa a este ordenador": "A Meta avisa este computador",
  "hace un momento": "há um momento",
  "hace 1 día": "há 1 dia",
  Utilidad: "Utilidade",
  Autenticación: "Autenticação",
  "Nombre del cliente": "Nome do cliente",
  "Nombre del negocio": "Nome do negócio",
  "el nombre del cliente": "o nome do cliente",
  "el nombre del negocio": "o nome do negócio",
  // Errores frecuentes de las rutas
  "Tienes que entrar con tu contraseña": "Tens de entrar com a tua palavra-passe",
  "Escribe el importe": "Escreve o valor",
  "Lo cobrado no puede pasar del importe": "O valor cobrado não pode ser maior do que o valor total",
  "Elige un motivo": "Escolhe um motivo",
  "No hay cambios que guardar": "Não há alterações para guardar",
  "No hemos podido enviarte el WhatsApp. Inténtalo de nuevo en un momento.": "Não conseguimos enviar-te o WhatsApp. Tenta outra vez daqui a pouco.",
  Prohibido: "Proibido",
  "No existe": "Não existe",
  "Falta el cuerpo": "Faltam os dados",
  "Día no válido": "Dia inválido",
  "Hora no válida": "Hora inválida",
  "Estado no válido": "Estado inválido",
};

/** Frases que empiezan igual y siguen con un dato: «Ficha editada: …», «Visita reservada: …». */
const PREFIJOS: [RegExp, string][] = [
  [/^Ficha editada: /, "Ficha editada: "],
  [/^(Entrega|Visita|Cita) reservad[ao]/, "Entrega marcada"],
  [/^(Entrega|Visita|Cita) cambiad[ao]/, "Entrega alterada"],
  [/^(Entrega|Visita|Cita) anulad[ao]/, "Entrega anulada"],
  [/^Entrega marcada para /, "Entrega marcada para "],
  [/^Entrega remarcada de /, "Entrega remarcada de "],
  [/^Pasado a persona/, "É a tua vez"],
  [/^Contesta con /, "Responde com "],
  [/^Si alguien pidiera cita ahora, le ofrecería: /, "Se alguém pedisse uma marcação agora, ofereceria: "],
  [/^Modo prueba · /, "Modo de teste · "],
  [/^Llegan del móvil de pruebas · último /, "Chegam do telemóvel de teste · último "],
  [/^Meta avisa a /, "A Meta avisa "],
  [/^WhatsApp no recibe mensajes\. /, "O WhatsApp não recebe mensagens. "],
  [/^Tus datos se guardan en Supabase/, "Os teus dados ficam guardados no Supabase"],
  [/^El token de Meta caduca el /, "O token da Meta caduca a "],
  [/^El token caduca el /, "O token caduca a "],
  [/^Faltan claves: /, "Faltam chaves: "],
  [/^Sin contestar · /, "Sem resposta · "],
  [/^Ha vuelto a escribir · hace /, "Voltou a escrever · há "],
  [/^Marcado como spam/, "É publicidade"],
  [/^Tarea añadida/, "Pendente"],
  [/^Ha dicho que sí/, "Disse que sim"],
  [/^No sigue/, "Não continua"],
  [/^Faltan (\d+) pasos para recibir WhatsApp/, "Faltam $1 passos para receber WhatsApp"],
  [/^Falta 1 paso para recibir WhatsApp/, "Falta 1 passo para receber WhatsApp"],
];

/** Palabras sueltas de fechas: «martes 3 nov a las 10:00» → «terça 3 nov às 10:00». */
const palabra = (p: string) => new RegExp(`(?<!\\p{L})${p}(?!\\p{L})`, "gu");
const PALABRAS_FECHA: [RegExp, string][] = [
  [palabra("lunes"), "segunda"],
  [palabra("martes"), "terça"],
  [palabra("miércoles"), "quarta"],
  [palabra("jueves"), "quinta"],
  [palabra("viernes"), "sexta"],
  [palabra("lun"), "seg"],
  [/^mar(?= \d)/u, "ter"],
  [palabra("mié"), "qua"],
  [palabra("jue"), "qui"],
  [palabra("vie"), "sex"],
  [palabra("ene"), "jan"],
  [palabra("may"), "mai"],
  [palabra("sep"), "set"],
  [palabra("dic"), "dez"],
  [palabra("a las"), "às"],
  [/ o (?=(lunes|martes|miércoles|jueves|viernes|sábado|domingo|segunda|terça|quarta|quinta|sexta)(?!\p{L}))/gu, " ou "],
  [/^Hoy(?!\p{L})/u, "Hoje"],
  [/^Ayer(?!\p{L})/u, "Ontem"],
  [/^Mañana(?!\p{L})/u, "Amanhã"],
  [/(?<!\p{L})hace (\d+) (min|h)(?!\p{L})/gu, "há $1 $2"],
  [/(?<!\p{L})hace (\d+) días(?!\p{L})/gu, "há $1 dias"],
];

/** Un texto del servidor en portugués. Lo que no se conoce sale tal cual. */
export function traducirServidor(texto: string): string {
  if (!texto) return texto;
  const exacta = EXACTAS[texto];
  if (exacta !== undefined) return exacta;
  for (const [re, nuevo] of PREFIJOS) {
    if (re.test(texto)) return fechaPt(texto.replace(re, nuevo).replace(/ · (.*)$/, (_, resto: string) => ` · ${EXACTAS[resto] ?? resto}`));
  }
  // «Texto: detalle»: se traduce la primera parte si se conoce.
  const dos = texto.indexOf(": ");
  if (dos > 0 && EXACTAS[texto.slice(0, dos)]) return `${EXACTAS[texto.slice(0, dos)]}${fechaPt(texto.slice(dos))}`;
  return fechaPt(texto);
}

/** Solo las palabras de fechas. */
export function fechaPt(texto: string): string {
  let r = texto;
  for (const [re, nuevo] of PALABRAS_FECHA) r = r.replace(re, nuevo);
  return r;
}

/** El vocabulario con los sustantivos en portugués, para lo que pinta el panel. */
export function vocabularioPt(v: Vocabulario): Vocabulario {
  return { ...v, cita: sustantivoPt(v.cita), cliente: sustantivoPt(v.cliente), importe: sustantivoPt(v.importe), zona: v.zona ? traducirServidor(v.zona) : v.zona };
}

/** Como `formas()` de vocabulario.ts, con los artículos portugueses. */
export function formasPt(s: Sustantivo): { el: string; los: string; un: string; uno: string; ningun: string; otro: string; lo: string; ese: string; adj(raiz: string, plural?: boolean): string } {
  const f = s.genero === "f";
  return {
    el: f ? "a" : "o",
    los: f ? "as" : "os",
    un: um(s),
    uno: um(s),
    ningun: f ? "nenhuma" : "nenhum",
    otro: f ? "outra" : "outro",
    lo: f ? "a" : "o",
    ese: f ? "essa" : "esse",
    adj: (raiz: string, plural?: boolean) => adj(s, raiz, plural),
  };
}

/** Como `concordar()`: «marcad» → «marcada», «marcados»… */
export function concordarPt(s: Sustantivo, raiz: string, plural = false): string {
  return adj(s, raiz, plural);
}
