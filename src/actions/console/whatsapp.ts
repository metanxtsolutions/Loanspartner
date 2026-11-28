"use server";

import { revalidatePath } from "next/cache";
import { assertAdmin } from "@/server/dashboard/access";
import { prisma } from "@/server/db";
import { checkConnection, submitTemplate, templateStatus } from "@/server/whatsapp/account";
import { resendMessage } from "@/server/whatsapp/outbox";
import { parseMobiles, saveWhatsAppSettings } from "@/server/whatsapp/settings";

/* Console > Settings > WhatsApp, and Resend on a lead. Nothing here sends a message except Resend. */

export type WhatsAppSettingsState = { ok: boolean; message?: string };

export async function saveWhatsAppSettingsAction(_prev: WhatsAppSettingsState, form: FormData): Promise<WhatsAppSettingsState> {
  await assertAdmin("settings.manage");
  const team = parseMobiles(String(form.get("teamRecipients") ?? ""));
  const partner = parseMobiles(String(form.get("partnerRecipients") ?? ""));
  const bad = [...team.bad, ...partner.bad];
  if (bad.length) return { ok: false, message: `Not a 10-digit Indian mobile: ${bad.join(", ")}` };
  const enabled = form.get("enabled") === "on";
  const teamAlerts = form.get("teamAlerts") === "on";
  if (enabled && teamAlerts && team.ok.length === 0) return { ok: false, message: "Add at least one team number for the alerts, or untick team alerts." };

  await saveWhatsAppSettings({
    enabled,
    customerConfirmations: form.get("customerConfirmations") === "on",
    teamAlerts,
    teamRecipients: team.ok,
    partnerRecipients: partner.ok,
    notificationOnlyNumber: form.get("notificationOnlyNumber") === "on",
  });
  revalidatePath("/console/settings");
  return { ok: true, message: enabled ? "Saved. New website leads will get WhatsApp messages." : "Saved. WhatsApp messages are off." };
}

export async function checkWhatsAppConnectionAction() {
  await assertAdmin("settings.manage");
  return checkConnection();
}

export async function loadWhatsAppTemplatesAction() {
  await assertAdmin("settings.manage");
  return templateStatus();
}

export async function submitWhatsAppTemplateAction(name: string) {
  await assertAdmin("settings.manage");
  const result = await submitTemplate(name);
  return { ...result, templates: await templateStatus() };
}

const OUTCOME_MESSAGES: Record<string, string> = {
  sent: "Sent.",
  retry: "The API refused it for now; it will be retried.",
  uncertain: "No answer from the API; it will be checked and retried.",
  failed: "Sending failed. See the error on the message.",
  skipped: "Skipped (opted out, or not a test number outside production).",
  busy: "This message is already being sent, or was sent.",
};

export async function resendWhatsAppMessageAction(id: string) {
  await assertAdmin("leads.manage");
  const outcome = await resendMessage(id);
  const row = await prisma.whatsAppMessage.findUnique({ where: { id }, select: { lead: { select: { id: true } } } });
  if (row) revalidatePath(`/console/leads/${row.lead.id}`);
  return { ok: outcome === "sent", message: OUTCOME_MESSAGES[outcome] ?? outcome };
}
