import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { toWhatsAppNumber } from "@/lib/whatsapp/templates";

/** Console > Settings > WhatsApp alerts, stored as one PlatformSetting row. */
export type WhatsAppSettings = {
  enabled: boolean; // master switch: nothing is queued while off
  customerConfirmations: boolean; // "we received your enquiry" to the person who filled the form
  teamAlerts: boolean;
  teamRecipients: string[]; // 10-digit mobiles alerted for loan enquiries, callbacks and contact messages
  partnerRecipients: string[]; // alerted for partner applications; empty means the team list
  // On for a send-only API number nobody reads: replies get a pointer to the desk's WhatsApp and are emailed to
  // LEAD_NOTIFY_EMAIL. Off when the API number is the desk's own, where replies already reach the team.
  notificationOnlyNumber: boolean;
};

export const DEFAULT_WHATSAPP: WhatsAppSettings = {
  enabled: false,
  customerConfirmations: true,
  teamAlerts: true,
  teamRecipients: [],
  partnerRecipients: [],
  notificationOnlyNumber: true,
};

const KEY = "whatsapp_alerts";

const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const mobiles = (v: unknown) =>
  Array.isArray(v) ? [...new Set(v.map((n) => toWhatsAppNumber(String(n))?.slice(2)).filter((n): n is string => Boolean(n)))] : [];

export async function getWhatsAppSettings(): Promise<WhatsAppSettings> {
  const row = await prisma.platformSetting.findUnique({ where: { key: KEY } });
  const v = (row?.value && typeof row.value === "object" ? row.value : {}) as Record<string, unknown>;
  return {
    enabled: bool(v.enabled, DEFAULT_WHATSAPP.enabled),
    customerConfirmations: bool(v.customerConfirmations, DEFAULT_WHATSAPP.customerConfirmations),
    teamAlerts: bool(v.teamAlerts, DEFAULT_WHATSAPP.teamAlerts),
    teamRecipients: mobiles(v.teamRecipients),
    partnerRecipients: mobiles(v.partnerRecipients),
    notificationOnlyNumber: bool(v.notificationOnlyNumber, DEFAULT_WHATSAPP.notificationOnlyNumber),
  };
}

export async function saveWhatsAppSettings(s: WhatsAppSettings) {
  const value = { ...s, teamRecipients: mobiles(s.teamRecipients), partnerRecipients: mobiles(s.partnerRecipients) } as unknown as Prisma.InputJsonValue;
  await prisma.platformSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

/** Splits a textarea of numbers (commas, spaces or new lines) into 10-digit mobiles; returns the ones it couldn't read. */
export function parseMobiles(input: string) {
  const parts = input.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
  const ok: string[] = [];
  const bad: string[] = [];
  for (const p of parts) {
    const n = toWhatsAppNumber(p);
    if (n) ok.push(n.slice(2));
    else bad.push(p);
  }
  return { ok: [...new Set(ok)], bad };
}
