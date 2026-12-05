import type { Metadata } from "next";
import { connection } from "next/server";
import { Panel } from "@/cliente/panel";
import { configuracionParaPintar, leerBdConConfiguracion } from "@/lib/configuracion-servidor";

export async function generateMetadata(): Promise<Metadata> {
  // En ejecución, no al compilar: el nombre del negocio se cambia en Ajustes sin volver a compilar.
  await connection();
  const c = await configuracionParaPintar();
  return {
    title: c.negocio.nombre,
    manifest: "/panel.webmanifest",
    appleWebApp: { capable: true, title: c.negocio.nombre, statusBarStyle: "default" },
    description: "Responde aos teus clientes no WhatsApp em segundos, marca-lhes a entrega e avisa-te quando é a tua vez.",
  };
}

export default async function PaginaPanel() {
  await connection();
  return <Panel inicial={await leerBdConConfiguracion()} />;
}
