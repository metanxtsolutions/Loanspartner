import "server-only";
import { cache } from "react";
import type { Payment, User } from "@prisma/client";
import { prisma } from "@/server/db";
import { logAudit } from "@/server/dashboard/audit";
import { notify } from "@/server/dashboard/notifications";
import {
  RazorpayError,
  capturePayment,
  createOrder,
  fetchPayment,
  razorpayKeys,
  verifyCheckoutSignature,
  type RazorpayPayment,
} from "@/server/payments/razorpay";

/**
 * One-time partner registration fee. A partner whose fee is PENDING can sign
 * in but is held at /partners/activate until it is PAID (or an admin waives
 * it): requirePartner() and assertPartner() in src/server/dashboard/access.ts
 * enforce that for every partner page, route handler and server action.
 *
 * A payment counts as paid only once Razorpay reports it captured, checked
 * server side (signature, then a fetch of the payment, amount and currency
 * matched against our own record). Two paths reach that check and either one
 * is enough: the browser's success callback (confirmRegistrationPayment) and
 * the Razorpay webhook (settleRazorpayPayment from the webhook route), which
 * covers a partner who closes the tab right after paying.
 *
 * Off unless PARTNER_REGISTRATION_FEE_ENABLED=true. Switching it off again is
 * a kill switch: nobody is held at the payment page while it is off.
 */

export const REGISTRATION_FEE_PAISE = 100_000; // ₹1,000
export const REGISTRATION_FEE_CURRENCY = "INR";
export const REGISTRATION_FEE_LABEL = "₹1,000";

/** An unpaid order this recent is reused for a retry instead of opening a new one. */
const ORDER_REUSE_MS = 12 * 60 * 60 * 1000;

export function isRegistrationFeeEnabled() {
  return process.env.PARTNER_REGISTRATION_FEE_ENABLED === "true";
}

export function isOnlinePaymentConfigured() {
  return razorpayKeys() !== null;
}

/** True when this partner must pay before using the dashboard. Cached per request (layout and page both ask). */
export const partnerOwesRegistrationFee = cache(async (userId: string) => {
  if (!isRegistrationFeeEnabled()) return false;
  const profile = await prisma.partnerProfile.findUnique({ where: { userId }, select: { registrationFeeStatus: true } });
  return profile?.registrationFeeStatus === "PENDING";
});

export class PaymentsUnavailableError extends Error {
  constructor() {
    super("Online payment is not available right now.");
    this.name = "PaymentsUnavailableError";
  }
}

export type CheckoutSession = {
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
  prefill: { name: string; email: string; contact: string };
};

/** Opens (or reuses) a Razorpay order for this partner's fee and returns what checkout.js needs. */
export async function startRegistrationPayment(user: Pick<User, "id" | "name" | "email" | "phone">): Promise<CheckoutSession> {
  const keys = razorpayKeys();
  if (!keys) throw new PaymentsUnavailableError();
  // Test-mode and live orders live in separate Razorpay worlds; tag each record so one is never reused under the other's keys.
  const provider = keys.keyId.startsWith("rzp_test_") ? "razorpay_test" : "razorpay";

  const reusable = await prisma.payment.findFirst({
    where: {
      userId: user.id,
      purpose: "PARTNER_REGISTRATION",
      provider,
      status: { in: ["CREATED", "FAILED"] },
      amountPaise: REGISTRATION_FEE_PAISE,
      createdAt: { gt: new Date(Date.now() - ORDER_REUSE_MS) },
    },
    orderBy: { createdAt: "desc" },
  });

  let orderId = reusable?.providerOrderId;
  if (!orderId) {
    // Receipt must be unique per order and at most 40 characters.
    const receipt = `lp_reg_${user.id.slice(-10)}_${Date.now().toString(36)}`;
    const order = await createOrder({
      amount: REGISTRATION_FEE_PAISE,
      currency: REGISTRATION_FEE_CURRENCY,
      receipt,
      notes: { purpose: "partner_registration", user_id: user.id },
    });
    await prisma.payment.create({
      data: {
        userId: user.id,
        purpose: "PARTNER_REGISTRATION",
        provider,
        amountPaise: REGISTRATION_FEE_PAISE,
        currency: REGISTRATION_FEE_CURRENCY,
        providerOrderId: order.id,
      },
    });
    await logAudit({ actorUserId: user.id, actorRole: "PARTNER", action: "partner.registration_fee_order_created", entityType: "Payment", entityId: order.id });
    orderId = order.id;
  }

  return {
    keyId: keys.keyId,
    orderId,
    amount: REGISTRATION_FEE_PAISE,
    currency: REGISTRATION_FEE_CURRENCY,
    prefill: { name: user.name, email: user.email, contact: user.phone ?? "" },
  };
}

export type SettleOutcome = "paid" | "failed" | "pending" | "ignored";

/**
 * Applies Razorpay's view of one payment to our records. Idempotent and safe
 * to call from the checkout callback and the webhook at the same time.
 * Returns "ignored" for payments that are not ours or do not match.
 */
export async function settleRazorpayPayment(entity: RazorpayPayment): Promise<SettleOutcome> {
  if (!entity.order_id) return "ignored";
  const record = await prisma.payment.findUnique({ where: { providerOrderId: entity.order_id } });
  if (!record) return "ignored"; // an order made by something else on the same Razorpay account

  if (entity.amount !== record.amountPaise || entity.currency !== record.currency) {
    console.error("[payments] amount mismatch, not activating", { orderId: record.providerOrderId, paymentId: entity.id, amount: entity.amount, currency: entity.currency });
    return "ignored";
  }

  let payment = entity;
  if (payment.status === "authorized") payment = await captureOnce(payment, record);

  if (payment.status === "captured") {
    await markRegistrationPaid(record, payment);
    return "paid";
  }
  if (payment.status === "failed") {
    await recordFailure(record, payment);
    return "failed";
  }
  return "pending";
}

/** Captures an authorized payment, tolerating the race where Razorpay (auto-capture) or a parallel call got there first. */
async function captureOnce(payment: RazorpayPayment, record: Payment) {
  try {
    return await capturePayment(payment.id, record.amountPaise, record.currency);
  } catch (error) {
    if (!(error instanceof RazorpayError)) throw error;
    return fetchPayment(payment.id);
  }
}

async function markRegistrationPaid(record: Payment, payment: RazorpayPayment) {
  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const updated = await tx.payment.updateMany({
      where: { id: record.id, status: { not: "PAID" } },
      data: { status: "PAID", providerPaymentId: payment.id, method: payment.method ?? null, failureReason: null, paidAt: now },
    });
    if (updated.count === 0) return { firstTime: false, alreadyPaid: false };
    const profile = await tx.partnerProfile.updateMany({
      where: { userId: record.userId, registrationFeeStatus: { not: "PAID" } },
      data: { registrationFeeStatus: "PAID", registrationFeePaidAt: now },
    });
    // count 0 here means a second order was paid after the fee was already settled: a refund case for the team.
    return { firstTime: true, alreadyPaid: profile.count === 0 };
  });
  if (!result.firstTime) return;

  await logAudit({
    actorUserId: record.userId,
    actorRole: "PARTNER",
    action: result.alreadyPaid ? "partner.registration_fee_duplicate_payment" : "partner.registration_fee_paid",
    entityType: "Payment",
    entityId: record.providerOrderId,
    meta: { paymentId: payment.id, amountPaise: record.amountPaise, method: payment.method ?? null },
  });
  if (result.alreadyPaid) {
    console.error("[payments] DUPLICATE registration fee payment, refund it from the Razorpay dashboard", { userId: record.userId, paymentId: payment.id });
    return;
  }

  const user = await prisma.user.findUnique({ where: { id: record.userId }, select: { email: true } });
  await notify({
    userId: record.userId,
    type: "ACCOUNT",
    title: "Payment received: your partner account is active",
    body: `We received your ${REGISTRATION_FEE_LABEL} registration fee (Razorpay reference ${payment.id}). Your partner dashboard is open. Complete your KYC next so you can start submitting leads.`,
    link: "/partners/onboarding",
    email: user?.email,
  });
}

async function recordFailure(record: Payment, payment: RazorpayPayment) {
  // Never downgrade a paid order: UPI can report failed and then captured for the same payment.
  const updated = await prisma.payment.updateMany({
    where: { id: record.id, status: { not: "PAID" } },
    data: { status: "FAILED", providerPaymentId: payment.id, method: payment.method ?? null, failureReason: (payment.error_description || "Payment failed").slice(0, 300) },
  });
  if (updated.count > 0) {
    await logAudit({
      actorUserId: record.userId,
      actorRole: "PARTNER",
      action: "partner.registration_fee_failed",
      entityType: "Payment",
      entityId: record.providerOrderId,
      meta: { paymentId: payment.id, code: payment.error_code ?? null, reason: payment.error_reason ?? null },
    });
  }
}

export type ConfirmResult = { ok: true } | { ok: false; pending?: boolean; message: string };

/** Checkout success callback. Everything the browser sends is re-checked against our record and Razorpay. */
export async function confirmRegistrationPayment(
  userId: string,
  params: { orderId: string; paymentId: string; signature: string },
): Promise<ConfirmResult> {
  const keys = razorpayKeys();
  if (!keys) throw new PaymentsUnavailableError();

  const record = await prisma.payment.findFirst({ where: { providerOrderId: params.orderId, userId, purpose: "PARTNER_REGISTRATION" } });
  if (!record) return { ok: false, message: "We could not match this payment to your account. If money left your account, contact us with the payment reference." };

  if (!verifyCheckoutSignature({ orderId: record.providerOrderId, paymentId: params.paymentId, signature: params.signature, keySecret: keys.keySecret })) {
    return { ok: false, message: "We could not verify this payment. If money left your account, contact us with the payment reference." };
  }

  const payment = await fetchPayment(params.paymentId);
  if (payment.order_id !== record.providerOrderId) return { ok: false, message: "We could not verify this payment." };

  const outcome = await settleRazorpayPayment(payment);
  if (outcome === "paid") return { ok: true };
  if (outcome === "failed") return { ok: false, message: payment.error_description || "The payment did not go through. Please try again." };
  if (outcome === "ignored") return { ok: false, message: "We could not verify this payment. If money left your account, contact us with the payment reference." };
  return {
    ok: false,
    pending: true,
    message: "Your bank has not confirmed the payment yet. This usually takes a minute or two. Check again shortly; there is no need to pay twice.",
  };
}

/**
 * Checkout's payment.failed event. The browser's own error text is shown to
 * the partner straight away; what we store comes from Razorpay, never from
 * the browser, so a forged report cannot write anything.
 */
export async function recordRegistrationPaymentFailure(userId: string, params: { orderId: string; paymentId?: string }) {
  if (!params.paymentId || !razorpayKeys()) return;
  const record = await prisma.payment.findFirst({ where: { providerOrderId: params.orderId, userId }, select: { providerOrderId: true } });
  if (!record) return;
  const payment = await fetchPayment(params.paymentId).catch(() => null);
  if (payment && payment.order_id === record.providerOrderId) await settleRazorpayPayment(payment);
}

/** Latest attempt, for the activation page (to show a failure reason) and settings (to show the receipt reference). */
export function latestRegistrationPayment(userId: string) {
  return prisma.payment.findFirst({ where: { userId, purpose: "PARTNER_REGISTRATION" }, orderBy: [{ paidAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }] });
}

/** Admin override for a partner who paid offline or is being onboarded free of charge. */
export async function waiveRegistrationFee(params: { partnerId: string; note?: string; actor: { id: string } }) {
  const updated = await prisma.partnerProfile.updateMany({
    where: { userId: params.partnerId, registrationFeeStatus: "PENDING" },
    data: { registrationFeeStatus: "WAIVED" },
  });
  if (updated.count === 0) throw new Error("This partner has no pending registration fee.");

  await logAudit({
    actorUserId: params.actor.id,
    actorRole: "ADMIN",
    action: "partner.registration_fee_waived",
    entityType: "User",
    entityId: params.partnerId,
    meta: { note: params.note ?? null },
  });
  const user = await prisma.user.findUnique({ where: { id: params.partnerId }, select: { email: true } });
  await notify({
    userId: params.partnerId,
    type: "ACCOUNT",
    title: "Your partner account is active",
    body: "Our team has activated your partner account, so no registration fee is due. Complete your KYC next so you can start submitting leads.",
    link: "/partners/onboarding",
    email: user?.email,
  });
}
