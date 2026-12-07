/**
 * One-off: copy documents uploaded before the private-store switch out of the
 * old PUBLIC Blob store into the new PRIVATE one, repoint each Document row,
 * then delete the public copy so its permanent URL stops working.
 *
 * Needs, in .env.local:
 *   DATABASE_URL
 *   BLOB_READ_WRITE_TOKEN       token of the new private store
 *   OLD_BLOB_READ_WRITE_TOKEN   token of the old public store (only for --apply, to delete)
 *
 * Dry run (default, changes nothing):
 *   pnpm tsx --env-file=.env.local scripts/dashboard/migrate-documents-private.ts
 * Apply:
 *   pnpm tsx --env-file=.env.local scripts/dashboard/migrate-documents-private.ts --apply
 */
import { del, put } from "@vercel/blob";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const apply = process.argv.includes("--apply");

const EXT: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

async function main() {
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error("BLOB_READ_WRITE_TOKEN (private store) is not set.");
  if (apply && !process.env.OLD_BLOB_READ_WRITE_TOKEN) throw new Error("OLD_BLOB_READ_WRITE_TOKEN (public store) is needed to delete old copies.");

  const docs = await prisma.document.findMany({ where: { fileUrl: { contains: ".public.blob.vercel-storage.com" } } });
  console.log(`${docs.length} document(s) still in the public store.${apply ? "" : " Dry run: pass --apply to migrate."}`);

  let moved = 0;
  for (const doc of docs) {
    if (!apply) {
      console.log(`would move ${doc.id} (${doc.mimeType}, ${doc.sizeBytes} bytes)`);
      continue;
    }
    const res = await fetch(doc.fileUrl, { cache: "no-store" });
    if (!res.ok) {
      console.warn(`skip ${doc.id}: old blob returned ${res.status}`);
      continue;
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    const key = `documents/${doc.ownerUserId}/${crypto.randomUUID()}.${EXT[doc.mimeType] ?? "bin"}`;
    const blob = await put(key, bytes, { access: "private", contentType: doc.mimeType, addRandomSuffix: true });
    await prisma.document.update({ where: { id: doc.id }, data: { fileUrl: blob.url } });
    await del(doc.fileUrl, { token: process.env.OLD_BLOB_READ_WRITE_TOKEN });
    moved++;
    console.log(`moved ${doc.id}`);
  }
  if (apply) console.log(`Done: ${moved}/${docs.length} moved.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
