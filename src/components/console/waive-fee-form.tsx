"use client";

import { useActionState } from "react";
import { waiveRegistrationFeeAction, type ActionResult } from "@/actions/console/partners";

const initial: ActionResult = { ok: true };

/** For a partner who paid offline or is being onboarded free. Audit-logged with the note. */
export function WaiveFeeForm({ partnerId }: { partnerId: string }) {
  const [state, action, pending] = useActionState(waiveRegistrationFeeAction, initial);

  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm("Waive the registration fee for this partner? Their dashboard opens straight away.")) e.preventDefault();
      }}
      className="flex flex-col items-end gap-1.5"
    >
      <input type="hidden" name="partnerId" value={partnerId} />
      <input name="note" placeholder="Reason (e.g. paid by bank transfer)" className="field h-9 w-48 py-1 text-xs" />
      <button
        type="submit"
        disabled={pending}
        className="border-ink-300 text-ink-900 hover:bg-ink-50 border px-3 py-1.5 text-xs font-semibold disabled:opacity-60"
      >
        Waive fee
      </button>
      {!state.ok && state.message ? <p className="error text-right">{state.message}</p> : null}
      {state.ok && state.message ? <p className="text-verdant-700 text-right text-xs">{state.message}</p> : null}
    </form>
  );
}
