import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Checks Vercel Cron's `Authorization: Bearer <CRON_SECRET>` header in
 * constant time. Both sides are hashed first so the comparison never leaks
 * the secret's length either. Never passes when CRON_SECRET is unset.
 */
export function isCronAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = request.headers.get("authorization") ?? "";
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}
