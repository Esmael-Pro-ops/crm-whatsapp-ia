import { apagarAudiosAntigos, apagarMidiasAntigas } from "./bd";
import { GUARDAR_MIDIAS_DIAS } from "./midias";
import { log, logError } from "./log";

// Los audios de las entregas son lo que más ocupa: los de más de 3 meses se borran solos, una vez al
// día. Los mensajes y las entregas se quedan.

const UN_DIA_MS = 24 * 60 * 60 * 1000;
export const GUARDAR_AUDIOS_DIAS = 90;

const g = globalThis as unknown as { __crmLimpeza?: ReturnType<typeof setInterval> };

export async function limparAudiosAntigos(agora = Date.now()): Promise<number> {
  const n = await apagarAudiosAntigos(agora - GUARDAR_AUDIOS_DIAS * UN_DIA_MS);
  if (n > 0) log(`Apagados ${n} áudios das entregas com mais de ${GUARDAR_AUDIOS_DIAS} dias`);
  return n;
}

/** Las fotos, áudios y documentos de las conversaciones con más de 6 meses: el mensaje se queda. */
export async function limparMidiasAntigas(agora = Date.now()): Promise<number> {
  const n = await apagarMidiasAntigas(agora - GUARDAR_MIDIAS_DIAS * UN_DIA_MS);
  if (n > 0) log(`Apagados ${n} ficheiros das conversas com mais de ${GUARDAR_MIDIAS_DIAS} dias`);
  return n;
}

export function programarLimpeza(): void {
  if (g.__crmLimpeza) return;
  const correr = () => {
    void limparAudiosAntigos().catch((e) => logError("ao apagar os áudios antigos", e));
    void limparMidiasAntigas().catch((e) => logError("ao apagar as fotos e áudios antigos das conversas", e));
  };
  setTimeout(correr, 5 * 60_000).unref?.();
  g.__crmLimpeza = setInterval(correr, UN_DIA_MS);
  g.__crmLimpeza.unref?.();
}
