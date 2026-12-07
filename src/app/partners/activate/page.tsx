import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePartnerSession } from "@/server/dashboard/access";
import {
  REGISTRATION_FEE_LABEL,
  isOnlinePaymentConfigured,
  latestRegistrationPayment,
  partnerOwesRegistrationFee,
} from "@/server/payments/registration-fee";
import { logoutPartnerAction } from "@/actions/auth/partner";
import { RegistrationFeeCheckout } from "@/components/partner/registration-fee-checkout";
import { siteConfig } from "@/data/site-config";

export const metadata: Metadata = { title: "Activate your partner account", robots: { index: false, follow: false } };

/**
 * Where a partner with an unpaid registration fee lands (requirePartner()
 * sends them here from every dashboard page). Outside the (app) route group
 * on purpose: that layout is fee-gated, this page must not be. The CSP for
 * this one path also allows Razorpay's checkout, see next.config.ts.
 */
export default async function PartnerActivatePage() {
  const user = await requirePartnerSession();
  if (!(await partnerOwesRegistrationFee(user.id))) redirect("/partners");

  const lastPayment = await latestRegistrationPayment(user.id);
  const lastFailed = lastPayment?.status === "FAILED";
  const onlinePayment = isOnlinePaymentConfigured();
  const { partnerEmail, phone, phoneDisplay } = siteConfig.contact;

  return (
    <div className="bg-paper flex min-h-dvh items-center justify-center px-4 py-16">
      <div className="border-line bg-cream w-full max-w-md border p-8">
        <Link href="/" className="text-ink-950 text-sm font-bold">
          LoansPartner <span className="text-mute font-medium">/ Partner</span>
        </Link>

        <p className="text-brass-600 mt-6 text-xs font-semibold tracking-wide uppercase">Account pending payment</p>
        <h1 className="text-ink-950 mt-1 text-xl font-bold">Activate your partner account</h1>
        <p className="text-mute mt-2 text-sm">
          Hi {user.name.split(" ")[0]}, your account is created. Pay the one-time registration fee to verify it and open your partner dashboard.
        </p>

        <div className="border-line mt-6 flex items-baseline justify-between border-y py-4">
          <span className="text-ink-900 text-sm font-semibold">One-time registration fee</span>
          <span className="text-ink-950 text-2xl font-bold">{REGISTRATION_FEE_LABEL}</span>
        </div>

        <ol className="text-mute mt-4 flex flex-col gap-1.5 text-sm">
          <li>1. Pay the fee online. Your dashboard opens as soon as the payment is confirmed.</li>
          <li>2. Complete KYC with your PAN and bank details.</li>
          <li>3. Once KYC is approved, start submitting leads and earning commission.</li>
        </ol>

        {lastFailed ? (
          <div className="border-danger-50 bg-danger-50 text-danger mt-6 border px-4 py-3 text-sm" role="status">
            <p className="font-semibold">Your last payment did not go through</p>
            <p className="mt-0.5 opacity-90">
              {lastPayment?.failureReason ? `${lastPayment.failureReason.replace(/\.$/, "")}. ` : ""}Your account stays pending until the fee is paid. If your bank shows a debit for a failed payment, it is reversed automatically.
            </p>
          </div>
        ) : null}

        <div className="mt-6">
          {onlinePayment ? (
            <RegistrationFeeCheckout amountLabel={REGISTRATION_FEE_LABEL} />
          ) : (
            <p className="border-brass-300 bg-brass-50 text-ink-900 border px-4 py-3 text-sm" role="status">
              Online payment is not available right now. Email{" "}
              <a href={`mailto:${partnerEmail}`} className="font-semibold underline underline-offset-2">
                {partnerEmail}
              </a>{" "}
              and we will help you activate your account.
            </p>
          )}
        </div>

        <p className="text-mute mt-6 text-sm">
          Questions about the fee? Call{" "}
          <a href={`tel:${phone}`} className="text-ink-900 font-semibold underline underline-offset-2">
            {phoneDisplay}
          </a>{" "}
          or email{" "}
          <a href={`mailto:${partnerEmail}`} className="text-ink-900 font-semibold underline underline-offset-2">
            {partnerEmail}
          </a>
          .
        </p>

        <form action={logoutPartnerAction} className="border-line mt-6 flex items-center justify-between gap-3 border-t pt-4 text-sm">
          <span className="text-mute truncate">Signed in as {user.email}</span>
          <button type="submit" className="text-ink-900 shrink-0 font-semibold underline underline-offset-2">
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}
