import { NextResponse } from "next/server";
import { verifyWebhookSignature, type RazorpayPayment } from "@/server/payments/razorpay";
import { settleRazorpayPayment } from "@/server/payments/registration-fee";

/**
 * Razorpay webhook. Configure in the Razorpay dashboard (Account & Settings,
 * Webhooks) with URL https://loanspartner.in/api/payments/razorpay/webhook,
 * a secret matching RAZORPAY_WEBHOOK_SECRET, and the events payment.captured,
 * payment.failed and order.paid (payment.authorized is optional; only needed
 * if the account is ever switched to manual capture).
 *
 * This is the path that activates a partner who paid and then closed the
 * tab before the browser callback ran. Handlers are idempotent, so Razorpay
 * retries and duplicate deliveries are harmless. A 5xx asks Razorpay to retry.
 */

export const dynamic = "force-dynamic";

const HANDLED_EVENTS = new Set(["payment.captured", "payment.authorized", "payment.failed", "order.paid"]);

export async function POST(request: Request) {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!webhookSecret) return NextResponse.json({ error: "Webhook not configured" }, { status: 503 });

  // Signature is over the exact raw bytes, so read text before any parsing.
  const rawBody = await request.text();
  const signature = request.headers.get("x-razorpay-signature");
  if (!signature || !verifyWebhookSignature({ rawBody, signature, webhookSecret })) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  let event: { event?: string; payload?: { payment?: { entity?: RazorpayPayment } } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const entity = event.payload?.payment?.entity;
  if (!event.event || !HANDLED_EVENTS.has(event.event) || !entity) {
    return NextResponse.json({ received: true, outcome: "ignored" });
  }

  try {
    const outcome = await settleRazorpayPayment(entity);
    return NextResponse.json({ received: true, outcome });
  } catch (error) {
    console.error("[payments] webhook handling failed", {
      event: event.event,
      eventId: request.headers.get("x-razorpay-event-id"),
      paymentId: entity.id,
      orderId: entity.order_id,
      message: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: "Temporary failure" }, { status: 500 });
  }
}
