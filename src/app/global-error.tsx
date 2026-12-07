"use client";

import "./globals.css";

/**
 * Last-resort boundary for an error in the root layout itself, which
 * replaces the whole document, so it brings its own <html> and <body>.
 * Generic text only; the `digest` lets support find the server log entry.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en-IN">
      <body className="bg-paper text-ink-950 flex min-h-dvh items-center justify-center px-4 py-24 font-sans antialiased">
        <div className="mx-auto max-w-xl text-center">
          <p className="text-brass-600 text-xs font-semibold tracking-wide uppercase">LoansPartner</p>
          <h1 className="mt-4 text-3xl font-semibold">Something went wrong.</h1>
          <p className="text-mute mt-4">
            Please try again in a moment.
            {error.digest ? (
              <>
                {" "}
                Reference: <code className="font-mono text-sm">{error.digest}</code>
              </>
            ) : null}
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <button type="button" onClick={reset} className="bg-brass-500 text-ink-950 px-5 py-2.5 font-bold">
              Try again
            </button>
            {/* A plain <a>: the router may be what failed. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" className="bg-ink-900 px-5 py-2.5 font-bold text-white">
              Go home
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
