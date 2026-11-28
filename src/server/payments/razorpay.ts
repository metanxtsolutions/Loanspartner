import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Minimal Razorpay client over plain fetch (no SDK dependency): the three
 * REST calls the registration fee needs, plus the two signature checks.
 * Docs: razorpay.com/docs/api/orders, /api/payments, /webhooks/validate-test.
 *
 * Amounts are always integers in paise. Keys come from the Razorpay
 * dashboard (Account & Settings, API Keys); test-mode keys start rzp_test_.
 */

const API_BASE = "https://api.razorpay.com/v1";

export type RazorpayOrder = {
  id: string;
  amount: number;
  currency: string;
  receipt: string | null;
  status: "created" | "attempted" | "paid";
};

export type RazorpayPayment = {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: "created" | "authorized" | "captured" | "refunded" | "failed";
  method?: string | null;
  error_code?: string | null;
  error_description?: string | null;
  error_reason?: string | null;
};

export class RazorpayError extends Error {
  constructor(
    message: string,
    readonly httpStatus?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "RazorpayError";
  }
}

/** Null when the API keys are not set, so callers can show "payments unavailable" instead of crashing. */
export function razorpayKeys() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) return null;
  return { keyId, keySecret };
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const keys = razorpayKeys();
  if (!keys) throw new RazorpayError("Razorpay API keys are not configured.");
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString("base64")}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json().catch(() => null)) as { error?: { code?: string; description?: string } } | null;
  if (!res.ok) {
    throw new RazorpayError(data?.error?.description ?? `Razorpay request failed (${res.status}).`, res.status, data?.error?.code);
  }
  return data as T;
}

export function createOrder(params: { amount: number; currency: string; receipt: string; notes?: Record<string, string> }) {
  return call<RazorpayOrder>("POST", "/orders", params);
}

export function fetchPayment(paymentId: string) {
  return call<RazorpayPayment>("GET", `/payments/${encodeURIComponent(paymentId)}`);
}

/** Only needed when the Razorpay account is set to manual capture; the default is automatic. */
export function capturePayment(paymentId: string, amount: number, currency: string) {
  return call<RazorpayPayment>("POST", `/payments/${encodeURIComponent(paymentId)}/capture`, { amount, currency });
}

function hmacHex(secret: string, input: string) {
  return createHmac("sha256", secret).update(input).digest("hex");
}

function constantTimeEqual(expected: string, received: string) {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(received, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Checkout success callback signature: HMAC-SHA256 of "order_id|payment_id"
 * keyed with the API key secret. `orderId` must be the one stored on our
 * side, never the one the browser sent back.
 */
export function verifyCheckoutSignature(params: { orderId: string; paymentId: string; signature: string; keySecret: string }) {
  return constantTimeEqual(hmacHex(params.keySecret, `${params.orderId}|${params.paymentId}`), params.signature);
}

/** Webhook signature (X-Razorpay-Signature): HMAC-SHA256 of the raw, unparsed body, keyed with the webhook secret. */
export function verifyWebhookSignature(params: { rawBody: string; signature: string; webhookSecret: string }) {
  return constantTimeEqual(hmacHex(params.webhookSecret, params.rawBody), params.signature);
}
