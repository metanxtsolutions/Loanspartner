"use client";

import { useActionState } from "react";
import { saveWhatsAppSettingsAction, type WhatsAppSettingsState } from "@/actions/console/whatsapp";

type Settings = {
  enabled: boolean;
  customerConfirmations: boolean;
  teamAlerts: boolean;
  teamRecipients: string[];
  partnerRecipients: string[];
  notificationOnlyNumber: boolean;
};

const initial: WhatsAppSettingsState = { ok: true };

function Check({ name, defaultChecked, title, hint }: { name: keyof Settings; defaultChecked: boolean; title: string; hint: string }) {
  return (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="accent-brass-500 mt-0.5 size-4" />
      <span>
        <span className="text-ink-900 font-semibold">{title}</span>
        <span className="hint block">{hint}</span>
      </span>
    </label>
  );
}

export function WhatsAppSettingsForm({ settings }: { settings: Settings }) {
  const [state, action, pending] = useActionState(saveWhatsAppSettingsAction, initial);

  return (
    <form action={action} className="flex flex-col gap-4">
      <Check name="enabled" defaultChecked={settings.enabled} title="Send WhatsApp messages for new website leads" hint="Tick once the templates below show APPROVED. Nothing is sent while this is off." />
      <Check
        name="customerConfirmations"
        defaultChecked={settings.customerConfirmations}
        title="Confirmation to the person who enquired"
        hint="Loan enquiries, callbacks and partner applications. Contact messages are answered by email. At most 3 a day per mobile."
      />
      <Check name="teamAlerts" defaultChecked={settings.teamAlerts} title="Alert to the team" hint="Every new website lead, with an Open lead button to the console." />
      <div>
        <label htmlFor="wa-team" className="label">
          Team numbers
        </label>
        <textarea id="wa-team" name="teamRecipients" rows={2} defaultValue={settings.teamRecipients.join("\n")} className="field" placeholder="98300 12345, one per line" />
        <p className="hint">10-digit mobiles that get the alerts for loan enquiries, callbacks and contact messages.</p>
      </div>
      <div>
        <label htmlFor="wa-partner" className="label">
          Partner desk numbers
        </label>
        <textarea id="wa-partner" name="partnerRecipients" rows={2} defaultValue={settings.partnerRecipients.join("\n")} className="field" placeholder="Leave empty to use the team numbers" />
        <p className="hint">Alerted for partner applications instead of the team numbers.</p>
      </div>
      <Check
        name="notificationOnlyNumber"
        defaultChecked={settings.notificationOnlyNumber}
        title="Nobody reads replies on the API number"
        hint="Replies are emailed to LEAD_NOTIFY_EMAIL and the person is pointed to the desk's own WhatsApp. Untick if the API number is one the team answers."
      />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="bg-ink-900 hover:bg-ink-800 px-4 py-2 text-sm font-semibold text-white transition disabled:opacity-60">
          {pending ? "Saving..." : "Save"}
        </button>
        {state.message ? <p className={state.ok ? "text-verdant-700 text-sm" : "error mt-0"}>{state.message}</p> : null}
      </div>
    </form>
  );
}
