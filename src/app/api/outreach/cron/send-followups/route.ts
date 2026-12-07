import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/server/outreach/cron-auth";
import { runFollowUpSequence } from "@/server/outreach/followups";

export const maxDuration = 60;

/** Scheduled by vercel.json. Drafts (and, only if auto-send is enabled in settings, sends) the next due follow-up per lender. */
export async function GET(request: Request) {
  if (!isCronAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const result = await runFollowUpSequence("system (cron: send-followups)");
  return NextResponse.json(result);
}
