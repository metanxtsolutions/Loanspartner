"use client";

import { CheckCircle2, CircleAlert, Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { StatusPill } from "@/components/dashboard/status-pill";
import { checkWhatsAppConnectionAction, loadWhatsAppTemplatesAction, submitWhatsAppTemplateAction } from "@/actions/console/whatsapp";
import type { StatusTone } from "@/lib/dashboard/statuses";
import type { ConnectionResult, TemplateStatus } from "@/server/whatsapp/account";

const STATUS_TONES: Record<string, StatusTone> = {
  APPROVED: "success",
  PENDING: "warning",
  IN_APPEAL: "warning",
  REJECTED: "danger",
  PAUSED: "danger",
  DISABLED: "danger",
  MISSING: "neutral",
  UNKNOWN: "neutral",
};

const button = "border-line-strong text-ink-900 hover:border-ink-900 inline-flex items-center gap-2 border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50";

/** Connection check and template review status for the WhatsApp API. Runs on the server; sends no messages. */
export function WhatsAppTools() {
  const [connection, setConnection] = useState<ConnectionResult | null>(null);
  const [templates, setTemplates] = useState<TemplateStatus | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const run = (key: string, task: () => Promise<void>) => {
    setBusy(key);
    setNotice(null);
    startTransition(async () => {
      try {
        await task();
      } catch {
        setNotice({ ok: false, message: "The request failed. Try again in a moment." });
      } finally {
        setBusy(null);
      }
    });
  };

  const submit = (names: string[]) =>
    run(names.length > 1 ? "all" : names[0], async () => {
      const results: string[] = [];
      let ok = true;
      for (const name of names) {
        const r = await submitWhatsAppTemplateAction(name);
        results.push(`${name}: ${r.message}`);
        ok &&= r.ok;
        setTemplates(r.templates);
      }
      setNotice({ ok, message: results.join(" · ") });
    });

  const missing = templates?.rows.filter((r) => r.status === "MISSING").map((r) => r.name) ?? [];
  const temporaryAddress = templates && /vercel\.app|localhost/.test(templates.siteUrl);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-mute text-sm">Confirms the API key, wallet and number. Sends nothing.</p>
          <button type="button" className={button} disabled={busy !== null} onClick={() => run("check", async () => setConnection(await checkWhatsAppConnectionAction()))}>
            {busy === "check" && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
            Check connection
          </button>
        </div>
        {connection && (
          <div className="border-line border">
            <ul className="divide-line divide-y text-sm">
              {connection.checks.map((c) => (
                <li key={c.label} className="grid gap-1 px-4 py-2.5 sm:grid-cols-3 sm:gap-4">
                  <span className="text-ink-900 flex items-center gap-2 font-semibold">
                    {c.ok ? <CheckCircle2 className="text-verdant-700 size-4 shrink-0" aria-label="OK" /> : <CircleAlert className="text-danger size-4 shrink-0" aria-label="Problem" />}
                    {c.label}
                  </span>
                  <span className="text-mute break-all sm:col-span-2">{c.detail}</span>
                </li>
              ))}
            </ul>
            {Object.keys(connection.details).length > 0 && (
              <details className="border-line border-t px-4 py-2.5 text-xs">
                <summary className="text-mute cursor-pointer font-semibold">Full response from {connection.api} (secrets hidden)</summary>
                <pre className="bg-ink-50 mt-2 max-h-72 overflow-auto p-3 break-all whitespace-pre-wrap">{JSON.stringify(connection.details, null, 2)}</pre>
              </details>
            )}
          </div>
        )}
      </div>

      <div className="border-line flex flex-col gap-3 border-t pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-mute text-sm">Meta must approve each message template before it can be sent.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={busy !== null} onClick={() => run("templates", async () => setTemplates(await loadWhatsAppTemplatesAction()))}>
              {busy === "templates" && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
              Check templates
            </button>
            {missing.length > 0 && (
              <button type="button" className="bg-ink-900 hover:bg-ink-800 inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-white transition disabled:opacity-50" disabled={busy !== null} onClick={() => submit(missing)}>
                {busy === "all" && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                Submit {missing.length === 1 ? "missing template" : `all ${missing.length} missing`}
              </button>
            )}
          </div>
        </div>
        {templates && (
          <>
            {temporaryAddress && (
              <p className="bg-brass-50 text-brass-600 px-4 py-3 text-xs">
                The team alert&apos;s Open lead button will link to {templates.siteUrl}. Set NEXT_PUBLIC_SITE_URL to https://loanspartner.in before submitting, or the
                team template will need resubmitting as _v2.
              </p>
            )}
            {templates.error && <p className="bg-danger-50 text-danger px-4 py-3 text-xs">{templates.error}</p>}
            <ul className="divide-line border-line divide-y border text-sm">
              {templates.rows.map((t) => (
                <li key={t.name} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                  <span className="min-w-0">
                    <span className="font-mono text-xs break-all">{t.name}</span>
                    {t.reason && <span className="text-danger block text-xs">Rejected: {t.reason}</span>}
                  </span>
                  <span className="flex items-center gap-3">
                    {t.category && <span className="text-mute text-xs">{t.category}</span>}
                    <StatusPill label={t.status === "MISSING" ? "Not submitted" : t.status} tone={STATUS_TONES[t.status] ?? "neutral"} />
                    {t.status === "MISSING" && (
                      <button type="button" disabled={busy !== null} onClick={() => submit([t.name])} className="text-brass-600 text-xs font-semibold hover:underline disabled:opacity-50">
                        {busy === t.name ? "Submitting..." : "Submit"}
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {notice && (
          <p role="status" className={`text-sm font-medium break-words ${notice.ok ? "text-verdant-700" : "text-danger"}`}>
            {notice.message}
          </p>
        )}
      </div>
    </div>
  );
}
