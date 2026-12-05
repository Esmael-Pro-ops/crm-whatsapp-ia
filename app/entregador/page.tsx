import type { Metadata } from "next";
import { AppEntregador } from "@/cliente/entregador";
import { configuracionParaPintar } from "@/lib/configuracion-servidor";

// La página del entregador: entra con su código y ve las entregas del día. No abre nada más del CRM.

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Entregas", robots: { index: false, follow: false } };

export default async function Entregador() {
  const c = await configuracionParaPintar();
  const logoUrl = c.negocio.logoUrl?.startsWith("/api/logo?") ? c.negocio.logoUrl : null;
  return <AppEntregador negocio={c.negocio.nombre} logoUrl={logoUrl} />;
}
