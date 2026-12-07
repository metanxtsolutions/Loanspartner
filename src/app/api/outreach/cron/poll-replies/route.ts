import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/server/outreach/cron-auth";
import { pollInboundReplies } from "@/server/outreach/imap";

export const maxDuration = 60;

/** Scheduled by vercel.json. Also callable manually with the same Bearer token to poll on demand. */
export async function GET(request: Request) {
  if (!isCronAuthorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const result = await pollInboundReplies("system (cron: poll-replies)");
  return NextResponse.json(result);
}
