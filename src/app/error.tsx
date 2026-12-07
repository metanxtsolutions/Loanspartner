"use client";

import { useEffect } from "react";
import { ButtonLink } from "@/components/shared/button";
import { siteConfig } from "@/data/site-config";

/**
 * Catches a render error anywhere below the root layout (site, dashboards,
 * console, outreach). Shows a generic message only: in production Next.js
 * already strips the real error down to an opaque `digest`, which is the one
 * detail worth showing so support can match it to the server log.
 */
export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="bg-paper flex min-h-dvh items-center justify-center px-4 py-24">
      <div className="mx-auto max-w-xl text-center">
        <p className="eyebrow text-brass-600">Something went wrong</p>
        <h1 className="display text-ink-950 mt-4 text-4xl sm:text-5xl">We couldn&apos;t load this page.</h1>
        <p className="text-mute mt-4 text-lg">
          Please try again. If it keeps happening, call us on {siteConfig.contact.phoneDisplay}
          {error.digest ? (
            <>
              {" "}
              and quote reference <code className="font-mono text-sm">{error.digest}</code>
            </>
          ) : null}
          .
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="bg-brass-500 text-ink-950 hover:bg-brass-400 inline-flex items-center justify-center px-5 py-2.5 font-bold transition-all"
          >
            Try again
          </button>
          <ButtonLink href="/" variant="secondary">
            Go home
          </ButtonLink>
        </div>
      </div>
    </main>
  );
}
