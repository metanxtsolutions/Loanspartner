# LoansPartner security audit — 30 Nov 2026

Source checklist: Sherlock Forensics, *Security prompts every vibe coder needs* (12 audits + workflow habits).
Code audited: **origin/main @ a008afa** (what is live on loanspartner.in). Local `main` is 32 commits behind it.
Live checks were run against https://loanspartner.in with plain unauthenticated requests.

Legend: `[ ]` = to fix · `[x]` = passed · severity in **bold**

---

## Fix first

> **Status (follow-up):** branch `fix/security-hardening-2` fixes the medium/low items ticked further down: revocable sessions, per-page outreach auth, webhook replay window, timing-safe cron auth, action argument validation, error pages. It needs `prisma db push` (adds `User.sessionsRevokedAt`) before deploy.
>
> **Status:** the four items below, and the upload type check, are fixed on branch `fix/security-hardening`
> (Next.js 16.4.6, `pnpm audit --prod` clean, private document storage streamed through `/api/documents/[id]`,
> magic-byte file checks, and per-IP + per-account limits on every login, sign-up, reset and token form).
> **Before deploying it:** create a private Blob store (`vercel blob create-store <name> --access private`), connect it so
> `BLOB_READ_WRITE_TOKEN` points at it, then run `scripts/dashboard/migrate-documents-private.ts` (dry run first) to move
> any existing documents. Set the Upstash/KV env vars so the limits are shared across instances.

- [x] **CRITICAL — Upgrade Next.js 16.3.4 → 16.4.6** (and `eslint-config-next` to match).
  `pnpm audit --prod` reports 45 advisories (3 critical, 13 high). Critical ones in `next`:
  RCE in `next/og` ImageResponse (used by every `opengraph-image.tsx` and `src/lib/og.tsx`),
  unauthenticated RCE in the Image Optimization API with SVG, RCE in `use cache`. Also high: image-optimizer SSRF, Server Actions DoS.
- [x] **HIGH — Clear the remaining high advisories**: `undici` via `cheerio` (TLS certificate validation bypass, ≥7.30.1),
  `nodemailer` via `mailparser` (ReDoS from inbound email headers, ≥10.0.6), `zod` ≥4.6.6, `sharp` ≥0.35.5,
  `effect` (via `@hookform/resolvers`), `deepmerge-ts` (via `prisma`). Re-run `pnpm audit --prod` until no high/critical remain.
- [x] **HIGH — KYC and loan documents are stored as public blobs.**
  `src/server/dashboard/documents.ts:31` uploads with `access: "public"`, and `/api/documents/[id]` redirects the browser to that permanent URL.
  The permission check runs only once; after that the URL works for anyone it reaches (browser history, forwarded links, logs), forever, with no way to revoke it.
  Fix: move to private storage and stream the file through `/api/documents/[id]` after the access check (or issue short-lived signed URLs). Migrate existing blobs.
- [x] **HIGH — No rate limiting on authentication.** None on `/login`, `/partners/login`, `/console/login`, `/admin/login`,
  registration, or forgot-password (which sends an email per request, so it can drain the Resend quota and spam a victim's inbox).
  Fix: reuse the Upstash limiter in `src/lib/leads/guard.ts`, keyed by IP **and** by email (e.g. 5 failed logins per 15 min per account).

## Authentication (prompt 1)

- [x] Passwords hashed with scrypt, 16-byte random salt, timing-safe comparison (`src/server/auth/password.ts`).
- [x] Password reset tokens: random UUID, stored as SHA-256 hash, single-use, **1-hour expiry**.
- [x] Email-verification (3 days) and claim-account tokens: hashed, single-use, expiring.
- [x] Forgot-password returns the same message whether or not the email exists.
- [x] CSRF: Server Actions get Next.js's built-in Origin check; cookies are `httpOnly`, `secure`, `SameSite=Lax`.
- [x] Suspended users are rejected on every request (`getActor` / `requireRole` re-read the DB).
- [x] **MEDIUM — Sessions cannot be revoked.** `lp_session` is a stateless HMAC cookie valid 30 days (outreach: 14 days).
  Logout only deletes the cookie; a copied token stays valid. Password reset and password change don't sign out other sessions.
  Fix: add `sessionVersion` (or `passwordChangedAt`) to `User`, put it in the token, compare it in `getActor`; bump it on logout-everywhere, reset and change. Consider 7-day sessions.
- [x] **LOW — Outreach admin session doesn't re-check the DB.** `src/server/outreach/auth.ts` trusts the cookie's email for 14 days even if that `AdminUser` is deleted.
- [ ] **LOW — Password policy is 8 characters minimum only.** Consider a breached-password check (k-anonymity HIBP API) for admin accounts at least.

## Authorization (prompt 2) and admin routes (prompt 10)

- [x] Middleware gates `/dashboard`, `/partners`, `/console` by role; every one of the 33 dashboard pages also calls `requireCustomer/Partner/Admin(permission)`.
- [x] Every server action under `src/actions/{customer,partner,console}` calls `assert*()`; console actions check a specific permission.
- [x] Horizontal access: application pages, document download, document upload and lead notes re-check `canAccessApplication` / `canAccessDocument` server-side. Client-sent `applicationId` is never trusted.
- [x] Vertical access: only `SUPER_ADMIN` can change admin roles, enforced inside the action.
- [x] Live: `/console/settings` → 307 to login; `/api/documents/x` → 401; cron routes → 401.
- [x] **MEDIUM — `/admin/outreach/*` pages are guarded only by `layout.tsx`.** The middleware deliberately skips `/admin`, and the pages themselves don't check the session.
  Layouts are not re-rendered on client-side navigation, so the page payloads are the unprotected part (Next.js docs advise checking auth next to the data).
  Server actions there *are* protected (`requireAdmin()`); full page loads redirect correctly.
  Fix: add `/admin/outreach/:path*` to the middleware matcher (verify the `outreach_session` cookie there), or call `getSessionEmail()` at the top of each page.

## Secrets (prompt 3)

- [x] No API keys, connection strings, AWS keys or private keys in source or in **git history** (only a `user:password@host` placeholder in an old `.env.example`).
- [x] All secrets read from `process.env`; `.env*` and `*.pem` are gitignored.
- [x] Settings page shows only "configured / not set", never values.
- [x] **LOW — `.env.example` is gitignored.** *(Already fixed on origin/main; this finding came from the stale local checkout. Its gaps are filled on `fix/security-hardening-2`.)* Commit one with variable names and no values so new setups know what's required.

## SQL and command injection (prompt 4)

- [x] Prisma only; no `$queryRaw`, `$executeRaw` or `*Unsafe` anywhere.
- [x] The only `execSync` (`src/app/sitemap.ts`) builds its `git log` command from constant file paths in `src/data`, not user input.
- [x] No `eval`, `new Function`, or user input reaching the filesystem (local lead file path comes from env).

## Headers and deployment config (prompt 5)

Live response headers on loanspartner.in:
- [x] HTTPS, `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
- [x] `Content-Security-Policy` with host allowlist, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`
- [x] `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`
- [x] `X-Powered-By` removed; production source maps not served (403).
- [ ] **INFO — CSP allows `'unsafe-inline'` scripts** (documented trade-off to keep pages static). Revisit with nonces if pages go dynamic anyway.

## Dependencies (prompt 6)

- [x] All packages are real, correctly spelled, mainstream (next, prisma, zod, resend, cheerio, imapflow, mailparser, @google/genai, @vercel/blob…).
- [x] Lockfile committed; `pnpm-workspace.yaml` uses `allowBuilds`.
- [x] See **Fix first**: upgrade `next` and clear high/critical advisories.
- [ ] **LOW — Versions use `^` ranges.** Fine with a lockfile, but add `pnpm audit --prod --audit-level high` to CI so drift is caught.

## Error handling (prompt 7)

- [x] Production Next.js masks server errors (digest only); API routes return short generic JSON with correct status codes.
- [x] Action errors shown to users are hand-written messages, not raw exceptions.
- [x] **LOW — No `app/error.tsx` or `app/global-error.tsx`.** Users get the default unstyled error screen. Add branded ones (a 404 page already exists).
- [ ] **LOW — Lead `UNDELIVERED` log line contains full personal data** by design (recovery path). Keep Vercel log retention/access tight.

## Input validation (prompt 8)

- [x] Zod schemas on every public form and dashboard action; lead forms add honeypot, time-on-form and per-IP rate limiting.
- [x] Outbound lead emails HTML-escape every field; JSON-LD escapes `<`.
- [x] **LOW — Two outreach actions take unvalidated arguments:** `updateLenderStatusAction(status)` (Prisma rejects bad enums, but validate with `z.nativeEnum`) and `skipMessageAction(reason)` (no length cap).

## File uploads (prompt 9)

- [x] Size limit (8 MB), allowlist of PDF/JPEG/PNG/WEBP, ownership checked, random path component.
- [x] See **Fix first**: public blob storage.
- [x] **MEDIUM — Type check trusts the browser.** `file.type` is client-supplied, and the original filename (with its extension) is kept in the blob path, so a renamed HTML/SVG file can be stored and served from the blob domain.
  Fix: sniff magic bytes (`%PDF`, `FF D8 FF`, `89 50 4E 47`, `RIFF….WEBP`), store as `<uuid>.<ext-from-sniffed-type>`, set `contentType` explicitly, keep the original name in the DB only.

## CORS (prompt 11)

- [x] No custom CORS anywhere; API routes don't reflect `Origin` or allow credentials.
- [x] Static pages carry Vercel's default `Access-Control-Allow-Origin: *` — harmless (public content, no credentials).

## Randomness (prompt 12)

- [x] All tokens, salts and IDs use `crypto.randomUUID()` / `randomBytes()`.
- [x] `Math.random()` only for the referral-code suffix and a 2% log-pruning chance — neither is a secret.

## Webhooks and integrations (extra)

- [x] Resend webhook: Svix HMAC, timing-safe. WhatsApp webhook: Meta `X-Hub-Signature-256` or shared token, timing-safe. Live POST without auth → 401.
- [x] **LOW — Resend webhook has no timestamp tolerance**, so a captured request can be replayed. Reject `svix-timestamp` older than 5 minutes.
- [x] **LOW — Cron routes compare the bearer token with `===`.** Use `timingSafeEqual` like the other webhooks.
- [ ] **INFO — Keep outreach `autoSendFollowUps` off.** Inbound lender emails are fed to the AI; anything auto-sent skips human review, so a crafted reply could steer what goes out.

## Workflow habits

- [ ] Add a pre-commit secret scan (`gitleaks protect --staged`).
- [ ] Add `pnpm audit --prod --audit-level high` and an ESLint security plugin to `pnpm check` / CI.
- [ ] Put the six security rules in an `AGENTS.md`/`CLAUDE.md` (no hardcoded secrets, parameterised queries only, validate all input server-side, crypto-grade tokens, security headers, rate-limit auth) — several Claude sessions edit this repo.
- [ ] Before each deploy: dependency audit, check headers on securityheaders.com, log out and try a protected page and another user's record, search the JS bundle for key-like strings, trigger an error and confirm no stack trace.

---

*This is an automated code review against a public checklist, not a penetration test. It doesn't cover business-logic flaws (commission maths, payout approval flows) or infrastructure outside the repo (Vercel/Neon/Resend account security, 2FA on those accounts).*
