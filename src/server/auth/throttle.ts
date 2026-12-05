import "server-only";
import { createHash } from "node:crypto";
import { overLimit, requestMeta } from "@/lib/leads/guard";

/**
 * Brute-force and abuse limits for every sign-in surface: the customer,
 * partner and console logins, the outreach admin login, registration, and the
 * password-reset / account-claim flows.
 *
 * Logins are limited per IP and per account, so one address can't spray many
 * accounts and many addresses can't hammer one account. Counters are shared
 * fleet-wide when Upstash Redis is configured (see src/lib/leads/guard.ts),
 * per-instance otherwise. Emails are hashed before use as keys.
 */

const MIN = 60 * 1000;

export const THROTTLED_MESSAGE = "Too many attempts. Please wait 15 minutes and try again.";

function accountKey(email: string) {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 32);
}

/** True when a sign-in attempt for `email` should be refused. Counts every attempt, not just failures. */
export async function loginThrottled(email: string) {
  const { ip } = await requestMeta();
  const [byIp, byAccount] = await Promise.all([
    overLimit(`auth:login:ip:${ip}`, 30, 15 * MIN),
    overLimit(`auth:login:acct:${accountKey(email)}`, 10, 15 * MIN),
  ]);
  return byIp || byAccount;
}

/** Account creation: per IP. */
export async function registerThrottled() {
  const { ip } = await requestMeta();
  return overLimit(`auth:register:ip:${ip}`, 5, 60 * MIN);
}

/**
 * Reset-email requests. Per IP, plus per target email so nobody can flood a
 * victim's inbox (or our Resend quota) from many addresses.
 */
export async function resetRequestThrottled(email: string) {
  const { ip } = await requestMeta();
  const [byIp, byAccount] = await Promise.all([
    overLimit(`auth:reset-req:ip:${ip}`, 10, 60 * MIN),
    overLimit(`auth:reset-req:acct:${accountKey(email)}`, 3, 60 * MIN),
  ]);
  return { byIp, byAccount };
}

/** Submitting a reset, claim or verification token. Per IP. */
export async function tokenSubmitThrottled() {
  const { ip } = await requestMeta();
  return overLimit(`auth:token:ip:${ip}`, 20, 15 * MIN);
}
