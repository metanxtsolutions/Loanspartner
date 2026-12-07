"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  confirmRegistrationPaymentAction,
  reportRegistrationPaymentFailureAction,
  startRegistrationPaymentAction,
} from "@/actions/partner/registration-fee";

/** Just the slice of checkout.js this component uses. */
type RazorpaySuccess = { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string };
type RazorpayFailure = { error: { description?: string; reason?: string; metadata?: { order_id?: string; payment_id?: string } } };
type RazorpayInstance = { open: () => void; on: (event: "payment.failed", cb: (response: RazorpayFailure) => void) => void };
type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

const CHECKOUT_SRC = "https://checkout.razorpay.com/v1/checkout.js";
let checkoutScript: Promise<RazorpayConstructor> | null = null;

function loadCheckout() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  checkoutScript ??= new Promise<RazorpayConstructor>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = CHECKOUT_SRC;
    script.async = true;
    script.onload = () => (window.Razorpay ? resolve(window.Razorpay) : reject(new Error("Razorpay did not load")));
    script.onerror = () => {
      checkoutScript = null; // allow a retry after a network blip
      reject(new Error("Razorpay did not load"));
    };
    document.head.appendChild(script);
  });
  return checkoutScript;
}

type Phase = "idle" | "starting" | "open" | "confirming" | "waiting";

export function RegistrationFeeCheckout({ amountLabel }: { amountLabel: string }) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Warm the script so the modal opens without a delay on click; failure here is retried on click.
  useEffect(() => {
    loadCheckout().catch(() => undefined);
  }, []);

  async function pay() {
    setError(null);
    setNotice(null);
    setPhase("starting");

    const started = await startRegistrationPaymentAction().catch(() => null);
    if (!started) {
      setPhase("idle");
      setError("We could not start the payment just now. Please try again in a minute.");
      return;
    }
    if (!started.ok) {
      if (started.alreadyActive) {
        router.replace("/partners");
        router.refresh();
        return;
      }
      setPhase("idle");
      setError(started.message);
      return;
    }

    let Razorpay: RazorpayConstructor;
    try {
      Razorpay = await loadCheckout();
    } catch {
      setPhase("idle");
      setError("The payment window could not load. Check your connection, turn off any ad blocker for this page, and try again.");
      return;
    }

    const { checkout } = started;
    const rzp = new Razorpay({
      key: checkout.keyId,
      order_id: checkout.orderId,
      amount: checkout.amount,
      currency: checkout.currency,
      name: "LoansPartner",
      description: "Partner registration fee",
      prefill: checkout.prefill,
      theme: { color: "#0b1b33" },
      modal: { ondismiss: () => setPhase((p) => (p === "open" ? "idle" : p)) },
      handler: async (response: RazorpaySuccess) => {
        setPhase("confirming");
        const result = await confirmRegistrationPaymentAction({
          orderId: response.razorpay_order_id,
          paymentId: response.razorpay_payment_id,
          signature: response.razorpay_signature,
        }).catch(() => ({ ok: false, pending: true, message: "We are still confirming your payment. Check again in a minute; there is no need to pay twice." }));

        if (result.ok) {
          router.replace("/partners/onboarding");
          router.refresh();
          return;
        }
        if (result.pending) {
          setPhase("waiting");
          setNotice(result.message ?? null);
          return;
        }
        setPhase("idle");
        setError(result.message ?? "The payment did not go through. Please try again.");
      },
    });

    rzp.on("payment.failed", (response) => {
      // Checkout keeps its own window open for a retry; this only records the attempt and sets the message shown after it closes.
      setError(response.error.description || "The payment did not go through. Please try again.");
      void reportRegistrationPaymentFailureAction({
        orderId: response.error.metadata?.order_id || checkout.orderId,
        paymentId: response.error.metadata?.payment_id || undefined,
      });
    });

    setPhase("open");
    rzp.open();
  }

  if (phase === "waiting") {
    return (
      <div className="flex flex-col gap-3">
        <p className="border-brass-300 bg-brass-50 text-ink-900 border px-4 py-3 text-sm" role="status">
          {notice}
        </p>
        <button
          type="button"
          onClick={() => router.refresh()}
          className="border-ink-900 text-ink-900 hover:bg-ink-50 h-12 border px-5 text-sm font-bold transition"
        >
          Check payment status
        </button>
      </div>
    );
  }

  const busy = phase !== "idle";
  return (
    <div className="flex flex-col gap-3">
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        onClick={pay}
        disabled={busy}
        className="bg-brass-500 text-ink-950 hover:bg-brass-400 h-12 px-5 text-sm font-bold transition disabled:opacity-60"
      >
        {phase === "starting" ? "Opening secure payment..." : phase === "confirming" ? "Confirming payment..." : phase === "open" ? "Complete the payment in the window" : `Pay ${amountLabel} securely`}
      </button>
      <p className="text-mute text-xs">Processed securely by Razorpay. Pay by UPI, card or net banking.</p>
    </div>
  );
}
