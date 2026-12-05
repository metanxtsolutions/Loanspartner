import { NextResponse } from "next/server";
import { getActor } from "@/server/dashboard/access";
import { getDocumentForActor, openDocumentStream } from "@/server/dashboard/documents";

export const dynamic = "force-dynamic";

/**
 * Gated document delivery. A viewer must be signed in and either own the
 * document, be the partner who sourced the application it belongs to, or be
 * an admin: checked fresh on every request. The file is streamed through this
 * route from a private Blob store, so no storage URL ever reaches the browser
 * and access ends the moment the check stops passing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await getActor();
  if (!actor) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  try {
    const doc = await getDocumentForActor(id, actor);
    if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const stream = await openDocumentStream(doc.fileUrl);
    if (!stream) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const asciiName = doc.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    return new Response(stream, {
      headers: {
        "Content-Type": doc.mimeType,
        "Content-Disposition": `inline; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(doc.fileName)}`,
        "Cache-Control": "private, no-store",
        // Content type was verified from the file's bytes at upload; never let the browser guess.
        // (No CSP `sandbox` here: Chrome refuses to open sandboxed PDFs. The site-wide CSP still applies.)
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
