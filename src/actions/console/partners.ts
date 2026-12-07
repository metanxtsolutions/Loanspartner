"use server";

import { revalidatePath } from "next/cache";
import { assertAdmin } from "@/server/dashboard/access";
import { reviewPartnerKyc } from "@/server/dashboard/partners";
import { waiveRegistrationFee } from "@/server/payments/registration-fee";
import { kycReviewSchema } from "@/lib/dashboard/schemas";
import { z } from "zod";

export type ActionResult = { ok: boolean; message?: string };

export async function reviewPartnerKycAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const actor = await assertAdmin("partners.review_kyc");
  const parsed = kycReviewSchema.safeParse({
    partnerId: form.get("partnerId"),
    decision: form.get("decision"),
    note: form.get("note") ?? "",
  });
  if (!parsed.success) return { ok: false, message: "Invalid request." };

  try {
    await reviewPartnerKyc({
      partnerId: parsed.data.partnerId,
      decision: parsed.data.decision,
      note: parsed.data.note || undefined,
      actor: { id: actor.id, role: "ADMIN" },
    });
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Could not review this partner." };
  }

  revalidatePath("/console/partners");
  return { ok: true, message: parsed.data.decision === "APPROVED" ? "Partner KYC approved." : "Partner KYC rejected." };
}

const waiveSchema = z.object({ partnerId: z.string().min(1), note: z.string().trim().max(300).optional() });

export async function waiveRegistrationFeeAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const actor = await assertAdmin("partners.waive_fee");
  const parsed = waiveSchema.safeParse({ partnerId: form.get("partnerId"), note: form.get("note") ?? "" });
  if (!parsed.success) return { ok: false, message: "Invalid request." };

  try {
    await waiveRegistrationFee({ partnerId: parsed.data.partnerId, note: parsed.data.note || undefined, actor: { id: actor.id } });
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Could not waive the fee." };
  }

  revalidatePath("/console/partners");
  return { ok: true, message: "Fee waived. The partner can use the dashboard now." };
}
