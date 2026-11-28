import "server-only";
import type { Prisma, WebsiteLead, WhatsAppMessageStatus } from "@prisma/client";
import { prisma } from "@/server/db";
import { productOption } from "@/data/lite";
import type { LeadEvent } from "@/lib/leads/store";
import { customerMessage, fromWhatsAppNumber, teamMessage, toWhatsAppNumber, type LeadForMessage } from "@/lib/whatsapp/templates";
import { sendTemplate } from "@/server/whatsapp/api";
import { getWhatsAppSettings } from "@/server/whatsapp/settings";

/*
 * Outbox for WhatsApp messages. Rows are written once the lead is saved, so nothing is sent for a lead that was not,
 * and a WhatsApp outage never loses or slows a lead: messages go out after the visitor's response, and unsent rows
 * are retried by the next lead and the next status webhook. Each row is claimed atomically before sending, so it
 * goes out at most once.
 */

const BACKOFF_MINUTES = [1, 5, 15, 60, 240]; // wait after attempts 1 to 5
const MAX_ATTEMPTS = BACKOFF_MINUTES.length + 1;
const UNCERTAIN_WAIT_MINUTES = 10; // time for the status webhook to confirm a timed-out send
const EXPIRE_HOURS = 24; // a "we received your enquiry" message is pointless a day later
const CUSTOMER_DAILY_CAP = 3; // confirmations per mobile per 24 hours

const DAY_MS = 864e5;
const minutesFromNow = (m: number) => new Date(Date.now() + m * 60_000);

/** Events that start a new lead. Apply step 2 (lead.qualified) completes an existing one, so it sends nothing. */
const QUEUED_EVENTS = new Set<LeadEvent["type"]>(["lead.created", "callback.requested", "partner.applied", "contact.sent"]);

function forMessage(lead: WebsiteLead): LeadForMessage {
  const data = (lead.data ?? {}) as Record<string, unknown>;
  const productName = (slug: unknown) => (typeof slug === "string" && slug ? (productOption(slug)?.name ?? slug) : null);
  return {
    id: lead.id,
    leadId: lead.leadId,
    kind: lead.kind,
    name: lead.name,
    phone: lead.phone,
    city: lead.city,
    productName: productName(lead.productSlug),
    amount: lead.amount,
    source: lead.source,
    page: lead.page,
    partnerProducts: Array.isArray(data.products) ? data.products.map(productName).filter((n): n is string => Boolean(n)) : [],
    subject: typeof data.subject === "string" ? data.subject : null,
  };
}

/** Queues the confirmation and team alerts for a newly saved website lead. Returns how many rows were queued. */
export async function queueLeadMessages(event: LeadEvent) {
  if (!QUEUED_EVENTS.has(event.type)) return 0;
  const wa = await getWhatsAppSettings();
  if (!wa.enabled) return 0;
  const lead = await prisma.websiteLead.findUnique({ where: { leadId: event.leadId } });
  if (!lead) return 0;

  const since = new Date(Date.now() - DAY_MS);
  // Same mobile and enquiry kind within a day: no second confirmation, and the team alert says "repeat".
  const earlier = lead.phone
    ? await prisma.websiteLead.findFirst({ where: { phone: lead.phone, kind: lead.kind, id: { not: lead.id }, createdAt: { gte: since } }, select: { id: true } })
    : null;
  const repeat = Boolean(earlier);
  const fields = forMessage(lead);
  const rows: Prisma.WhatsAppMessageCreateManyInput[] = [];

  const customer = wa.customerConfirmations ? customerMessage(fields) : null;
  const customerTo = lead.phone ? toWhatsAppNumber(lead.phone) : null;
  if (customer && customerTo) {
    let skipReason: string | null = repeat ? "repeat" : null;
    if (!skipReason) {
      const recent = await prisma.whatsAppMessage.count({ where: { audience: "CUSTOMER", recipient: customerTo, status: { not: "SKIPPED" }, createdAt: { gte: since } } });
      if (recent >= CUSTOMER_DAILY_CAP) skipReason = "daily_limit";
    }
    rows.push({ leadId: lead.leadId, audience: "CUSTOMER", recipient: customerTo, ...customer, status: skipReason ? "SKIPPED" : "PENDING", skipReason });
  }

  if (wa.teamAlerts) {
    const team = teamMessage(fields, { repeat });
    const numbers = lead.kind === "PARTNER_INTEREST" && wa.partnerRecipients.length ? wa.partnerRecipients : wa.teamRecipients;
    const recipients = new Set(numbers.map(toWhatsAppNumber).filter((n): n is string => Boolean(n)));
    for (const recipient of recipients) rows.push({ leadId: lead.leadId, audience: "TEAM", recipient, ...team });
  }

  if (rows.length) await prisma.whatsAppMessage.createMany({ data: rows, skipDuplicates: true });
  return rows.length;
}

/** Previews and local development may message only the numbers in WHATSAPP_TEST_RECIPIENTS. */
function allowedRecipient(to: string) {
  if (process.env.VERCEL_ENV === "production") return true;
  return (process.env.WHATSAPP_TEST_RECIPIENTS ?? "")
    .split(/[\s,]+/)
    .map(toWhatsAppNumber)
    .includes(to);
}

export type Outcome = "sent" | "retry" | "uncertain" | "failed" | "skipped" | "busy";

/** Claims one queued message and sends it. `manual` (a console Resend) ignores the 24-hour expiry. */
export async function sendMessage(id: string, { manual = false } = {}): Promise<Outcome> {
  const claimed = await prisma.whatsAppMessage.updateMany({
    where: { id, status: { in: ["PENDING", "RETRY"] } },
    data: { status: "SENDING", attempts: { increment: 1 } },
  });
  if (!claimed.count) return "busy";
  const n = await prisma.whatsAppMessage.findUnique({ where: { id } });
  if (!n) return "busy";

  // Every later write only applies while the row is still ours, so a status webhook that already arrived wins.
  const mine = { id: n.id, status: "SENDING" as const };
  const close = async (status: "FAILED" | "SKIPPED", reason: string, code?: string) => {
    await prisma.whatsAppMessage.updateMany({
      where: mine,
      data: status === "SKIPPED" ? { status, skipReason: reason } : { status, failedAt: new Date(), lastErrorCode: code ?? null, lastError: reason },
    });
  };

  if (!manual && Date.now() - n.createdAt.getTime() > EXPIRE_HOURS * 3600_000) {
    await close("FAILED", "Not sent within 24 hours, so it was dropped as out of date", "expired");
    return "failed";
  }
  if (!allowedRecipient(n.recipient)) {
    await close("SKIPPED", "not_test_recipient");
    return "skipped";
  }
  if (n.audience === "CUSTOMER") {
    const optOut = await prisma.whatsAppOptOut.findUnique({ where: { phone: fromWhatsAppNumber(n.recipient) } });
    // A STOP sent after this enquiry wins; a new enquiry made after a STOP is fresh consent for its confirmation.
    if (optOut && optOut.createdAt > n.createdAt) {
      await close("SKIPPED", "opted_out");
      return "skipped";
    }
  }

  const result = await sendTemplate({ to: n.recipient, template: n.template, params: n.params as Record<string, string>, buttonParam: n.buttonParam, ref: n.id });

  if (result.ok) {
    const moved = await prisma.whatsAppMessage.updateMany({
      where: mine,
      data: { status: "SENT", providerMessageId: result.messageId, sentAt: new Date(), lastErrorCode: null, lastError: null },
    });
    // A webhook already moved it on (delivered or read): keep its status, just record the message ID.
    if (!moved.count) await prisma.whatsAppMessage.updateMany({ where: { id: n.id, providerMessageId: null }, data: { providerMessageId: result.messageId } });
    return "sent";
  }

  console.error(`[whatsapp] ${n.template} to ${maskNumber(n.recipient)} failed (attempt ${n.attempts}): ${result.code} ${result.error}`);
  if (!result.retryable || n.attempts >= MAX_ATTEMPTS) {
    await close("FAILED", result.error, result.code);
    return "failed";
  }
  const wait = result.uncertain ? UNCERTAIN_WAIT_MINUTES : BACKOFF_MINUTES[n.attempts - 1];
  await prisma.whatsAppMessage.updateMany({ where: mine, data: { status: "RETRY", nextAttemptAt: minutesFromNow(wait), lastErrorCode: result.code, lastError: result.error } });
  return result.uncertain ? "uncertain" : "retry";
}

/** One message's database or network error must not stop the others; a row left "sending" is recovered later. */
async function trySend(id: string) {
  try {
    return await sendMessage(id);
  } catch (e) {
    console.error(`[whatsapp] sending ${id} failed`, e);
    return "busy" as const;
  }
}

/** Sends a new lead's queued messages, with one quick retry for a passing error. Runs after the visitor's response. */
export async function dispatchLead(leadId: string) {
  const due = await prisma.whatsAppMessage.findMany({ where: { leadId, status: "PENDING" }, select: { id: true } });
  await Promise.all(
    due.map(async ({ id }) => {
      if ((await trySend(id)) === "retry") {
        await new Promise((r) => setTimeout(r, 3000));
        await trySend(id);
      }
    }),
  );
}

/** Sends messages whose retry time has come, oldest first, after putting any stuck in "sending" back in the queue. */
export async function dispatchDue(limit = 10) {
  await prisma.whatsAppMessage.updateMany({
    where: { status: "SENDING", updatedAt: { lt: minutesFromNow(-UNCERTAIN_WAIT_MINUTES) } },
    data: { status: "RETRY", nextAttemptAt: new Date() },
  });
  const due = await prisma.whatsAppMessage.findMany({
    where: { status: { in: ["PENDING", "RETRY"] }, nextAttemptAt: { lte: new Date() } },
    orderBy: { nextAttemptAt: "asc" },
    take: limit,
    select: { id: true },
  });
  for (const { id } of due) await trySend(id);
  return due.length;
}

/** Deletes webhook events older than `days`. Run from the webhook now and then; nothing depends on old events. */
export async function pruneEvents(days = 90) {
  const { count } = await prisma.whatsAppEvent.deleteMany({ where: { receivedAt: { lt: new Date(Date.now() - days * DAY_MS) } } });
  return count;
}

/** Console "Resend": queues a failed or skipped message again and sends it now. */
export async function resendMessage(id: string) {
  const reset = await prisma.whatsAppMessage.updateMany({
    where: { id, status: { in: ["FAILED", "SKIPPED", "RETRY"] } },
    data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date(), skipReason: null, lastErrorCode: null, lastError: null, failedAt: null },
  });
  return reset.count ? sendMessage(id, { manual: true }) : "busy";
}

/* ------------------------------------------------------------------ */
/* Delivery status from the webhook                                    */
/* ------------------------------------------------------------------ */

/** Which statuses each webhook status may replace. Statuses only move forward, even when webhooks arrive out of order. */
const MOVES_FROM: Record<"sent" | "delivered" | "read" | "failed", WhatsAppMessageStatus[]> = {
  sent: ["PENDING", "SENDING", "RETRY"],
  delivered: ["PENDING", "SENDING", "RETRY", "SENT", "FAILED"],
  read: ["PENDING", "SENDING", "RETRY", "SENT", "DELIVERED", "FAILED"],
  failed: ["PENDING", "SENDING", "RETRY", "SENT"],
};

export type StatusUpdate = {
  messageId: string;
  status: string;
  timestamp?: string;
  ref?: string;
  error?: { code?: number | string; title?: string; message?: string; details?: string };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function applyStatus(u: StatusUpdate) {
  if (!(u.status in MOVES_FROM)) return false;
  const status = u.status as keyof typeof MOVES_FROM;
  const row = await prisma.whatsAppMessage.findFirst({ where: u.ref && UUID.test(u.ref) ? { id: u.ref } : { providerMessageId: u.messageId } });
  if (!row) return false;
  const at = u.timestamp && /^\d+$/.test(u.timestamp) ? new Date(Number(u.timestamp) * 1000) : new Date();

  const stamps: Prisma.WhatsAppMessageUpdateManyMutationInput = {};
  if (!row.providerMessageId) stamps.providerMessageId = u.messageId;
  if (status === "sent" && !row.sentAt) stamps.sentAt = at;
  if ((status === "delivered" || status === "read") && !row.deliveredAt) stamps.deliveredAt = at;
  if (status === "read" && !row.readAt) stamps.readAt = at;
  if (Object.keys(stamps).length) await prisma.whatsAppMessage.updateMany({ where: { id: row.id }, data: stamps });

  // Failure details are kept only when the message really ends up failed, not for a late "failed" after delivery.
  await prisma.whatsAppMessage.updateMany({
    where: { id: row.id, status: { in: MOVES_FROM[status] } },
    data: {
      status: status.toUpperCase() as WhatsAppMessageStatus,
      ...(status === "failed"
        ? {
            failedAt: at,
            lastErrorCode: u.error?.code != null ? String(u.error.code) : "failed",
            lastError: [u.error?.title ?? u.error?.message, u.error?.details].filter(Boolean).join(": ").slice(0, 500) || "Delivery failed",
          }
        : {}),
    },
  });
  return true;
}

export function maskNumber(n: string) {
  return n.length > 6 ? `${n.slice(0, 4)}•••••${n.slice(-3)}` : n;
}
