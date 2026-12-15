import { processarWebhookRecepcionista } from "@/lib/recepcionista";

// Webhook da OpenAI (live.transport.incoming): a rota lê o corpo em texto para
// verificar a assinatura Standard Webhooks antes de qualquer decisão.
export async function POST(request: Request) {
  const corpo = await request.text();
  const r = await processarWebhookRecepcionista(corpo, {
    id: request.headers.get("webhook-id"),
    timestamp: request.headers.get("webhook-timestamp"),
    assinatura: request.headers.get("webhook-signature"),
  });
  return Response.json({ ok: r.status === 200, decisao: r.decisao }, { status: r.status });
}
