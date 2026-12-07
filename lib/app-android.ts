// La app Android (android/, construida en GitHub Actions): dónde se descarga y la huella de su firma,
// que el CRM publica en /.well-known/assetlinks.json para que Android la abra en pantalla completa.

const RELEASE = "https://github.com/Esmael-Pro-ops/crm-whatsapp-ia/releases/download/app-android";

export const APK_PAINEL = `${RELEASE}/EI-Store-CRM.apk`;
export const APK_ENTREGAS = `${RELEASE}/EI-Store-Entregas.apk`;

export const PACOTES_ANDROID = ["ao.eistore.crm", "ao.eistore.entregas"] as const;

/** SHA-256 del certificado con el que se firman las dos apps. */
export const HUELLA_ANDROID = "E4:8A:5B:85:D7:64:0B:FF:A2:27:E1:92:16:7C:D8:58:15:C0:3B:09:88:32:DF:82:AD:1F:E8:88:16:DB:21:F5";

export function assetLinks() {
  return PACOTES_ANDROID.map((p) => ({
    relation: ["delegate_permission/common.handle_all_urls"],
    target: { namespace: "android_app", package_name: p, sha256_cert_fingerprints: [HUELLA_ANDROID] },
  }));
}
