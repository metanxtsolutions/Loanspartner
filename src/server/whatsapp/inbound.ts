import "server-only";
import { prisma } from "@/server/db";
import { siteConfig } from "@/data/site-config";
import { sendPlatformEmail } from "@/server/dashboard/email";
import { displayMobile, fromWhatsAppNumber, leadReference, toWhatsAppNumber } from "@/lib/whatsapp/templates";
import { sendText } from "@/server/whatsapp/api";
import { getWhatsAppSettings } from "@/server/whatsapp/settings";

const STOP_WORDS = new Set(["STOP", "STOP ALL", "UNSUBSCRIBE", "UNSUB", "OPT OUT", "OPTOUT", "CANCEL"]);
const START_WORDS = new Set(["START", "SUBSCRIBE", "UNSTOP"]);

export type InboundMessage = { from: string; id: string; text: string };

async function reply(phone: string, body: string, kind: "stop" | "start" | "pointer") {
  const result = await sendText(`91${phone}`, body);
  await prisma.whatsAppEvent.create({
    data: { kind: "auto_reply", phone, messageId: result.ok ? result.messageId : null, status: result.ok ? kind : `failed:${result.code}` },
  });
}

/**
 * Handles a message to the sending number: STOP and START, otherwise it is kept against the mobile (the console
 * shows it on that person's leads). On a notification-only number, which nobody reads, the reply is also emailed
 * to the lead inbox and the person is pointed to the credit desk's own WhatsApp, at most once a day.
 */
export async function handleInbound(msg: InboundMessage) {
  const phone = fromWhatsAppNumber(msg.from);
  // The same webhook can arrive more than once.
  const seen = await prisma.whatsAppEvent.findFirst({ where: { kind: "inbound", messageId: msg.id }, select: { id: true } });
  if (seen) return;
  const text = msg.text.slice(0, 1000);
  await prisma.whatsAppEvent.create({ data: { kind: "inbound", messageId: msg.id, phone, payload: { text } } });

  const keyword = msg.text.trim().toUpperCase().replace(/[^A-Z ]/g, "").replace(/\s+/g, " ");
  if (STOP_WORDS.has(keyword)) {
    await prisma.whatsAppOptOut.upsert({ where: { phone }, create: { phone, source: "STOP reply" }, update: { source: "STOP reply", createdAt: new Date() } });
    await reply(phone, "You will no longer receive automatic WhatsApp updates from LoansPartner. Reply START to receive them again.", "stop");
    return;
  }
  if (START_WORDS.has(keyword)) {
    await prisma.whatsAppOptOut.deleteMany({ where: { phone } });
    await reply(phone, "You will again receive WhatsApp updates from LoansPartner about your enquiries. Reply STOP at any time.", "start");
    return;
  }

  const wa = await getWhatsAppSettings();
  // Staff replying to a lead alert: nothing to pass on.
  const team = new Set([...wa.teamRecipients, ...wa.partnerRecipients]);
  if (team.has(phone) || !wa.notificationOnlyNumber) return;

  const lead = await prisma.websiteLead.findFirst({ where: { phone }, orderBy: { createdAt: "desc" } });
  const who = lead ? `${lead.name ?? "Unnamed"} (${leadReference(lead.leadId)})` : displayMobile(phone);
  const body =
    `${who} replied on WhatsApp to an automatic update:\n\n${text}\n\n` +
    `Mobile: ${displayMobile(phone)}. Replies to the WhatsApp updates number are not monitored, so please call or message them from the desk.` +
    (lead ? `\nLead: ${siteConfig.url.replace(/\/$/, "")}/console/leads/${lead.id}` : "");
  const inbox = (process.env.LEAD_NOTIFY_EMAIL ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  await Promise.all(inbox.map((to) => sendPlatformEmail(to, `WhatsApp reply: ${who}`, body)));

  const recent = await prisma.whatsAppEvent.findFirst({
    where: { kind: "auto_reply", phone, receivedAt: { gte: new Date(Date.now() - 864e5) } },
    select: { id: true },
  });
  if (!recent) {
    const desk = toWhatsAppNumber(siteConfig.contact.whatsapp) ?? siteConfig.contact.whatsapp;
    await reply(
      phone,
      `Thank you for your message. This number only sends automatic updates and is not monitored. To talk to our team, message https://wa.me/${desk} or call ${siteConfig.contact.phoneDisplay}, ${siteConfig.contact.hours}.`,
      "pointer",
    );
  }
}
