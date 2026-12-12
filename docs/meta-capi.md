# Compras a Meta (Conversions API)

Cuando una entrega se marca **entregue** en el panel o en la vista del entregador, el CRM
avisa a Meta de la compra: importe total en kwanzas (`AOA`), producto, cantidad, teléfono
del cliente hasheado con SHA-256 y, si el cliente llegó por un anuncio de clic a WhatsApp,
el `ctwa_clid` de ese clic (sin hashear) con la cuenta de WhatsApp Business. Así los
anuncios pueden optimizar por compras de verdad y no solo por conversaciones iniciadas.

Cada entrega se avisa **una sola vez**: el resultado queda guardado en la tabla
`meta_eventos_compra`. Si Meta rechaza el aviso o falta configuración, la entrega queda
marcada igual y el fallo queda registrado para reintentarlo (al volver a marcarla
«entregue» o con `reintentarComprasMeta()` en `lib/bd.ts`). El `event_id` es fijo por
entrega (`compra-<id>`), así que un reintento no duplica la compra en Meta.

## Qué hay que poner en el servidor

En el entorno del servidor (el `.env` del servidor, nunca en el repositorio ni en un chat):

| Variable | Qué es |
|---|---|
| `META_DATASET_ID` | El id del dataset que recibe las compras. Para la E.I Store: `1730681771949453` («E.I Store – Vendas WhatsApp»). |
| `META_CAPI_ACCESS_TOKEN` | Token de la Conversions API generado en el Gestor de Eventos (dataset → Ajustes → Conversions API → Generar token de acceso). Es un secreto: solo vive en el servidor. |
| `META_PAGE_ID` | Opcional. Id de la página de Facebook (E.I Store: `994215407113135`). Sirve para atribuir compras de clientes sin `ctwa_clid` guardado, junto con el teléfono hasheado. |
| `META_CAPI_TEST_EVENT_CODE` | Opcional, solo para probar: el código de «Probar eventos» del Gestor de Eventos. Quítalo al terminar la prueba. |

La cuenta de WhatsApp Business sale de `WHATSAPP_BUSINESS_ACCOUNT_ID`, que el CRM ya usa.
Sin `META_DATASET_ID` o sin token no se envía nada y el registro del servidor lo avisa.

## Probarlo antes de fiarse

1. En el Gestor de Eventos de Meta, abre el dataset y copia el código de **Probar eventos**.
2. Ponlo en el servidor como `META_CAPI_TEST_EVENT_CODE` y reinicia el CRM.
3. Marca una entrega de prueba como entregada y mira en «Probar eventos» que llega un
   `Purchase` con el importe y la moneda `AOA`.
4. Quita `META_CAPI_TEST_EVENT_CODE` y reinicia: a partir de ahí las compras son de verdad.

Ojo: los clientes que llegaron por anuncio **antes** de esta versión no tienen
`ctwa_clid` guardado (se detectaba pero se descartaba); sus compras se atribuyen por la
vía de página + teléfono si `META_PAGE_ID` está puesto. Los clics nuevos ya lo guardan,
también si el cliente ya existía y vuelve por otro anuncio.
