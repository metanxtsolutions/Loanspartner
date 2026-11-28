import { after, type NextRequest } from "next/server";
import { prisma } from "@/server/db";
import { verifyMetaSignature, verifyWebhookToken } from "@/lib/whatsapp/signature";
import { fromWhatsAppNumber } from "@/lib/whatsapp/templates";
import { handleInbound } from "@/server/whatsapp/inbound";
import { applyStatus, dispatchDue, pruneEvents } from "@/server/whatsapp/outbox";

/*
 * WhatsApp Cloud API webhook (the "messages" field). GET answers Meta's verification check; POST receives delivery
 * statuses and replies. A POST is accepted with a valid X-Hub-Signature-256 from our own Meta app, or, when a
 * provider such as Omnisutra forwards the events, with its shared WHATSAPP_WEBHOOK_TOKEN.
 */

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  // Providers check that the address answers before saving it; only Meta's subscribe check needs the verify token.
  if (!sp.has("hub.mode")) return new Response("OK", { headers: { "Content-Type": "text/plain" } });
  const token = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  if (token && sp.get("hub.mode") === "subscribe" && sp.get("hub.verify_token") === token) {
    return new Response(sp.get("hub.challenge") ?? "", { headers: { "Content-Type": "text/plain" } });
  }
  return new Response("Forbidden", { status: 403 });
}

type WebhookStatus = {
  id: string;
  status: string;
  timestamp?: string;
  recipient_id?: string;
  biz_opaque_callback_data?: string;
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
};

type WebhookMessage = {
  from: string;
  id: string;
  type: string;
  text?: { body?: string };
  button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
};

type WebhookBody = {
  object?: string;
  entry?: { changes?: { field?: string; value?: { metadata?: { phone_number_id?: string }; statuses?: WebhookStatus[]; messages?: WebhookMessage[] } }[] }[];
};

function messageText(m: WebhookMessage) {
  return m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? `[${m.type}]`;
}

export async function POST(request: NextRequest) {
  const raw = await request.text();
  const signed = verifyMetaSignature(raw, request.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_SECRET ?? "");
  const tokenOk = verifyWebhookToken(
    { authorization: request.headers.get("authorization"), apiKey: request.headers.get("x-api-key") },
    process.env.WHATSAPP_WEBHOOK_TOKEN ?? "",
  );
  if (!signed && !tokenOk) return new Response("Unauthorized", { status: 401 });

  let body: WebhookBody;
  try {
    body = JSON.parse(raw) as WebhookBody;
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  // A provider format we don't parse yet: keep it (90 days) so it can be mapped, and acknowledge it.
  if (!Array.isArray(body.entry)) {
    console.warn("[whatsapp] webhook in an unrecognised format; keys:", Object.keys(body ?? {}).join(", "));
    await prisma.whatsAppEvent.create({ data: { kind: "status", status: "unrecognised", payload: body as object } });
    return new Response("OK");
  }

  const ownNumber = process.env.WHATSAPP_PHONE_NUMBER_ID;
  try {
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        if (change.field !== "messages" || !value) continue;
        if (ownNumber && value.metadata?.phone_number_id && value.metadata.phone_number_id !== ownNumber) continue;

        for (const s of value.statuses ?? []) {
          const error = s.errors?.[0];
          await prisma.whatsAppEvent.create({
            data: { kind: "status", messageId: s.id, phone: s.recipient_id ? fromWhatsAppNumber(s.recipient_id) : null, status: s.status, payload: error ? { error } : undefined },
          });
          await applyStatus({
            messageId: s.id,
            status: s.status,
            timestamp: s.timestamp,
            ref: s.biz_opaque_callback_data,
            error: error && { code: error.code, title: error.title, message: error.message, details: error.error_data?.details },
          });
        }
        for (const m of value.messages ?? []) {
          await handleInbound({ from: m.from, id: m.id, text: messageText(m) });
        }
      }
    }
  } catch (e) {
    // A 500 makes the sender deliver the webhook again later; every step above is safe to repeat.
    console.error("[whatsapp] webhook processing failed", e);
    return new Response("Error", { status: 500 });
  }

  // Webhooks arrive while messages are being delivered, which makes them a good moment to retry anything waiting.
  // The Hobby plan allows only a daily cron, so this and new leads are what drive retries.
  after(async () => {
    try {
      await dispatchDue(5);
      if (Math.random() < 0.02) await pruneEvents(90);
    } catch (e) {
      console.error("[whatsapp] retry dispatch failed", e);
    }
  });
  return new Response("OK");
}
