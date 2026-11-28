"use client";

import { useState, useTransition } from "react";
import { resendWhatsAppMessageAction } from "@/actions/console/whatsapp";

export function WhatsAppResendButton({ id }: { id: string }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  return (
    <span className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(async () => setResult(await resendWhatsAppMessageAction(id)))}
        className="text-brass-600 text-xs font-semibold hover:underline disabled:opacity-50"
      >
        {pending ? "Sending..." : "Resend"}
      </button>
      {result ? <span className={`text-xs ${result.ok ? "text-verdant-700" : "text-danger"}`}>{result.message}</span> : null}
    </span>
  );
}
