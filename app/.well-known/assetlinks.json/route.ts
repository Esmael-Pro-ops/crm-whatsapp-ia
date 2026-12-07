import { assetLinks } from "@/lib/app-android";

// Android comprueba aquí que la app es de este sitio: así la abre sin barra del navegador.
export function GET() {
  return Response.json(assetLinks(), { headers: { "Cache-Control": "public, max-age=3600" } });
}
