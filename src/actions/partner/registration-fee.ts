"use server";

import { z } from "zod";
import { assertPartnerSession } from "@/server/dashboard/access";
import {
  PaymentsUnavailableError,
  confirmRegistrationPayment,
  partnerOwesRegistrationFee,
  recordRegistrationPaymentFailure,
  startRegistrationPayment,
  type CheckoutSession,
} from "@/server/payments/registration-fee";
import { RazorpayError } from "@/server/payments/razorpay";

export type StartPaymentResult = { ok: true; checkout: CheckoutSession } | { ok: false; alreadyActive?: boolean; message: string };

export async function startRegistrationPaymentAction(): Promise<StartPaymentResult> {
  const partner = await assertPartnerSession();
  if (!(await partnerOwesRegistrationFee(partner.id))) return { ok: false, alreadyActive: true, message: "Your account is already active." };

  try {
    return { ok: true, checkout: await startRegistrationPayment(partner) };
  } catch (error) {
    if (error instanceof PaymentsUnavailableError) return { ok: false, message: error.message };
    if (error instanceof RazorpayError) {
      console.error("[payments] could not create order", { userId: partner.id, status: error.httpStatus, code: error.code, message: error.message });
      return { ok: false, message: "We could not start the payment just now. Please try again in a minute." };
    }
    throw error;
  }
}

const confirmSchema = z.object({
  orderId: z.string().min(1).max(64),
  paymentId: z.string().min(1).max(64),
  signature: z.string().min(1).max(256),
});

export type ConfirmPaymentResult = { ok: boolean; pending?: boolean; message?: string };

export async function confirmRegistrationPaymentAction(input: z.input<typeof confirmSchema>): Promise<ConfirmPaymentResult> {
  const partner = await assertPartnerSession();
  const parsed = confirmSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "We could not verify this payment." };

  try {
    return await confirmRegistrationPayment(partner.id, parsed.data);
  } catch (error) {
    if (error instanceof RazorpayError || error instanceof PaymentsUnavailableError) {
      console.error("[payments] could not confirm payment", { userId: partner.id, orderId: parsed.data.orderId, paymentId: parsed.data.paymentId, message: error.message });
      // The webhook will still settle it, so tell the partner to wait rather than pay again.
      return { ok: false, pending: true, message: "We are still confirming your payment. Check again in a minute; there is no need to pay twice." };
    }
    throw error;
  }
}

const failureSchema = z.object({ orderId: z.string().min(1).max(64), paymentId: z.string().max(64).optional() });

export async function reportRegistrationPaymentFailureAction(input: z.input<typeof failureSchema>) {
  const partner = await assertPartnerSession();
  const parsed = failureSchema.safeParse(input);
  if (!parsed.success) return;
  try {
    await recordRegistrationPaymentFailure(partner.id, parsed.data);
  } catch (error) {
    // Best effort only: the partner already sees the failure, and the webhook records it too.
    console.error("[payments] could not record failure", { userId: partner.id, message: error instanceof Error ? error.message : String(error) });
  }
}
