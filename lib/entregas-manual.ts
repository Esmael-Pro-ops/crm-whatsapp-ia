// «+ Nova entrega» en el panel: el equipo marca a mano una entrega (un pedido por teléfono o en
// persona). Si el cliente no existe, se crea sin escribirle por WhatsApp. El total lo calcula el
// código con el catálogo, igual que cuando la marca el asistente.

import { guardarMutaciones, leerCatalogoEntregas, leerLead } from "./bd";
import { configuracionActiva } from "./configuracion-servidor";
import { calcularEntrega, diaFechado, type Entrega, horaValida, revisarDia } from "./entregas";
import { fechaEn } from "./agenda";
import { crearLead, idDeLead, LARGO_FICHA } from "./negocio";
import { normalizarTelefono } from "./regional";
import type { Mutacion } from "./tipos";

export interface PeticionEntregaManual {
  nombre?: unknown;
  telefono?: unknown;
  producto?: unknown;
  cantidad?: unknown;
  dia?: unknown;
  hora?: unknown;
  local?: unknown;
}

export type ResultadoEntregaManual = { ok: true; entrega: Entrega } | { ok: false; status: number; error: string; campo?: string };

const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function crearEntregaManual(
  p: PeticionEntregaManual,
  ahora = new Date(),
  /** Quem a marca na app do entregador: a entrega fica atribuída a ele. */
  entregador: string | null = null,
): Promise<ResultadoEntregaManual> {
  const { perfil, config } = await configuracionActiva();
  const nombre = texto(p.nombre, LARGO_FICHA.nombre);
  if (!nombre) return { ok: false, status: 400, error: "Escreve o nome do cliente", campo: "nombre" };
  const telefono = normalizarTelefono(texto(p.telefono, 30), config.regional.prefijo);
  if (!telefono) return { ok: false, status: 400, error: "Revê o telefone", campo: "telefono" };
  const dia = texto(p.dia, 10);
  const hoy = fechaEn(ahora, config.calendario.zona).fecha;
  const errorDia = revisarDia(dia, hoy);
  if (errorDia) return { ok: false, status: 400, error: errorDia === "Ese día ya ha pasado." ? "Esse dia já passou" : "Escolhe o dia", campo: "dia" };
  if (diaFechado(dia)) return { ok: false, status: 400, error: "A loja fecha dia 25 e 26 pelo Natal. Escolhe segunda, dia 28, ou outro dia aberto.", campo: "dia" };
  const hora = texto(p.hora, 5);
  if (!horaValida(hora)) return { ok: false, status: 400, error: "A hora tem de ser HH:MM", campo: "hora" };
  const local = texto(p.local, 300);
  const cantidad = Number(p.cantidad);

  const r = calcularEntrega({ producto: texto(p.producto, 80), cantidad, local }, await leerCatalogoEntregas());
  if (!r.ok) {
    const error =
      r.motivo === "sin_entrega"
        ? `Não entregamos em ${r.zona}`
        : r.motivo === "zona_desconocida"
          ? "Esse local não está na tabela de zonas: escreve a zona (por exemplo Lobito) ou deixa o local vazio"
          : r.motivo === "producto_desconocido"
            ? "Esse produto não existe"
            : "Revê a quantidade";
    return { ok: false, status: 400, error, campo: r.motivo === "producto_desconocido" ? "producto" : r.motivo === "cantidad_invalida" ? "cantidad" : "local" };
  }

  const ts = ahora.getTime();
  const leadId = idDeLead(telefono, perfil.id);
  const mutaciones: Mutacion[] = [];
  const existente = await leerLead(leadId).catch(() => undefined);
  if (!existente) {
    const lead = crearLead({ telefono, perfilId: perfil.id, perfilNombre: config.negocio.nombre, nombre, origen: "manual", estado: "visita", creadoEn: ts });
    mutaciones.push({ t: "lead", lead }, { t: "actividad", leadId, id: `alta-${leadId}-${ts}`, texto: entregador ? `Entrega marcada pelo entregador (${entregador})` : "Lo añadiste tú (entrega a mano)", ts });
  } else {
    mutaciones.push({ t: "estado", leadId, estado: "visita", ts });
  }
  const entrega: Entrega = {
    id: `${leadId}:${ts}`,
    leadId,
    nombre: existente?.nombre ?? nombre,
    telefono,
    producto: r.producto,
    cantidad: r.cantidad,
    precio: r.precio,
    subtotal: r.subtotal,
    zona: r.zona,
    taxa: r.taxa,
    total: r.total,
    dia,
    hora,
    local,
    localPorConfirmar: r.localPorConfirmar,
    estado: "agendada",
    entregador,
    motivo: null,
    pagamento: null,
    audio: null,
    creadoEn: ts,
    actualizadoEn: ts,
  };
  mutaciones.push({ t: "pedido", entrega, origem: "manual" });
  await guardarMutaciones(mutaciones);
  return { ok: true, entrega };
}
