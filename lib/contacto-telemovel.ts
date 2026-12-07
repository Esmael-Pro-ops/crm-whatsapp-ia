// Un contacto guardado en el móvil del dueño que escribe por primera vez: el asistente no le contesta
// hasta que el dueño lo decide desde el panel (o desde el aviso en el móvil). Sin imports: lo usan el
// servidor y el panel.

/** Motivo con el que queda en «persona» mientras el dueño no decide. */
export const MOTIVO_CONTACTO = "Contacto do teu telemóvel: deixas o assistente responder?";
/** Motivo cuando el dueño dice que contesta él. */
export const MOTIVO_CONTACTO_TU = "Contacto do teu telemóvel: respondes tu";

export function esperaDecisaoContacto(lead: { estado: string; motivoPersona?: string | null }): boolean {
  return lead.estado === "persona" && lead.motivoPersona === MOTIVO_CONTACTO;
}
