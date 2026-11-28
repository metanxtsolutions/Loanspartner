import "server-only";
import type { WhatsAppMessageStatus } from "@prisma/client";
import { prisma } from "@/server/db";
import { StatusPill } from "@/components/dashboard/status-pill";
import { WhatsAppResendButton } from "@/components/console/whatsapp-resend-button";
import type { StatusTone } from "@/lib/dashboard/statuses";
import { displayMobile, leadReference } from "@/lib/whatsapp/templates";

const STATUS_META: Record<WhatsAppMessageStatus, { label: string; tone: StatusTone }> = {
  PENDING: { label: "Queued", tone: "warning" },
  SENDING: { label: "Sending", tone: "warning" },
  RETRY: { label: "Will retry", tone: "warning" },
  SENT: { label: "Sent", tone: "info" },
  DELIVERED: { label: "Delivered", tone: "success" },
  READ: { label: "Read", tone: "success" },
  FAILED: { label: "Failed", tone: "danger" },
  SKIPPED: { label: "Not sent", tone: "neutral" },
};

const SKIP_REASONS: Record<string, string> = {
  repeat: "Same mobile enquired in the last 24 hours",
  daily_limit: "Already sent 3 confirmations to this mobile today",
  opted_out: "They replied STOP",
  not_test_recipient: "Outside production only WHATSAPP_TEST_RECIPIENTS get messages",
};

const time = (d: Date) => d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** WhatsApp messages a website lead triggered, their delivery, and replies from that mobile since. */
export async function WhatsAppLeadPanel({ leadId, phone, createdAt }: { leadId: string; phone: string | null; createdAt: Date }) {
  let messages: Awaited<ReturnType<typeof prisma.whatsAppMessage.findMany>> = [];
  let replies: Awaited<ReturnType<typeof prisma.whatsAppEvent.findMany>> = [];
  try {
    [messages, replies] = await Promise.all([
      prisma.whatsAppMessage.findMany({ where: { leadId }, orderBy: [{ audience: "asc" }, { createdAt: "asc" }] }),
      phone
        ? prisma.whatsAppEvent.findMany({ where: { kind: "inbound", phone, receivedAt: { gte: createdAt } }, orderBy: { receivedAt: "desc" }, take: 10 })
        : Promise.resolve([]),
    ]);
  } catch (err) {
    // Before `pnpm db:push` has created the WhatsApp tables the rest of the lead page must still work.
    console.error("[whatsapp] could not load messages for lead", leadId, err);
  }

  return (
    <section className="border-line border p-5">
      <h2 className="text-ink-950 mb-1 text-sm font-bold tracking-wide uppercase">WhatsApp</h2>
      <p className="text-mute mb-4 text-xs">Reference {leadReference(leadId)}</p>
      {messages.length === 0 ? (
        <p className="text-mute text-sm">No WhatsApp messages for this lead. They are switched on in Settings.</p>
      ) : (
        <ul className="flex flex-col gap-3 text-sm">
          {messages.map((m) => {
            const meta = STATUS_META[m.status];
            const canResend = m.status === "FAILED" || m.status === "SKIPPED" || m.status === "RETRY";
            const when = m.readAt ?? m.deliveredAt ?? m.sentAt ?? m.failedAt;
            return (
              <li key={m.id} className="border-line border-b pb-3 last:border-b-0 last:pb-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-ink-900 font-semibold">
                      {m.audience === "CUSTOMER" ? "Confirmation" : "Team alert"} to {displayMobile(m.recipient.slice(2))}
                    </p>
                    <p className="text-mute font-mono text-[11px] break-all">{m.template}</p>
                  </div>
                  <StatusPill label={meta.label} tone={meta.tone} />
                </div>
                <div className="mt-1 flex items-start justify-between gap-3">
                  <p className="text-mute text-xs">
                    {when ? time(when) : `Queued ${time(m.createdAt)}`}
                    {m.skipReason ? ` · ${SKIP_REASONS[m.skipReason] ?? m.skipReason}` : ""}
                    {m.lastError && (m.status === "FAILED" || m.status === "RETRY") ? (
                      <span className="text-danger block break-words">
                        {m.lastErrorCode ? `${m.lastErrorCode}: ` : ""}
                        {m.lastError}
                      </span>
                    ) : null}
                  </p>
                  {canResend ? <WhatsAppResendButton id={m.id} /> : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {replies.length > 0 ? (
        <div className="border-line mt-4 border-t pt-4">
          <h3 className="text-mute mb-2 text-xs font-semibold uppercase">Replies from this mobile</h3>
          <ul className="flex flex-col gap-2 text-sm">
            {replies.map((r) => (
              <li key={r.id}>
                <p className="text-ink-900 whitespace-pre-wrap">{String((r.payload as { text?: unknown } | null)?.text ?? "")}</p>
                <p className="text-mute text-xs">{time(r.receivedAt)}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
