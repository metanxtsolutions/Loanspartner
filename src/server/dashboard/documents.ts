import "server-only";
import { get, put } from "@vercel/blob";
import type { DocumentType, UserRole } from "@prisma/client";
import { prisma } from "@/server/db";
import { AccessDeniedError, canAccessDocument } from "@/server/dashboard/access";
import { notify } from "@/server/dashboard/notifications";
import { logAudit } from "@/server/dashboard/audit";
import { DOCUMENT_TYPE_LABELS } from "@/lib/dashboard/statuses";

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
export const ALLOWED_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

export class StorageNotConfiguredError extends Error {
  constructor() {
    super("Document storage is not configured yet. Ask an admin to connect Vercel Blob storage to this project.");
    this.name = "StorageNotConfiguredError";
  }
}

/**
 * Identifies the file from its first bytes rather than trusting the browser's
 * `file.type` or the filename's extension, both of which the uploader controls.
 * Returns the canonical MIME type and extension, or null for anything else.
 */
function sniffFileType(head: Uint8Array): { mimeType: string; ext: string } | null {
  const starts = (...bytes: number[]) => bytes.every((b, i) => head[i] === b);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return { mimeType: "application/pdf", ext: "pdf" }; // %PDF-
  if (starts(0xff, 0xd8, 0xff)) return { mimeType: "image/jpeg", ext: "jpg" };
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { mimeType: "image/png", ext: "png" };
  const riff = starts(0x52, 0x49, 0x46, 0x46); // RIFF....WEBP
  if (riff && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50) return { mimeType: "image/webp", ext: "webp" };
  return null;
}

/** Public-store URLs from before documents moved to a private store. */
function isLegacyPublicBlob(url: string) {
  try {
    return new URL(url).hostname.endsWith(".public.blob.vercel-storage.com");
  } catch {
    return false;
  }
}

/**
 * Stores documents in a PRIVATE Vercel Blob store: the blob URL is useless
 * without the store token, so a leaked link exposes nothing. Files are read
 * back only through /api/documents/[id], which checks access on every request.
 * BLOB_READ_WRITE_TOKEN must belong to a store created with `--access private`.
 */
export async function uploadDocument(params: {
  ownerUserId: string;
  applicationId?: string | null;
  type: DocumentType;
  file: File;
}) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new StorageNotConfiguredError();
  if (params.file.size > MAX_UPLOAD_BYTES) throw new Error("File is too large. Maximum size is 8 MB.");

  const bytes = Buffer.from(await params.file.arrayBuffer());
  const detected = sniffFileType(bytes.subarray(0, 16));
  if (!detected || !ALLOWED_MIME_TYPES.includes(detected.mimeType)) throw new Error("Unsupported file type. Upload a PDF, JPG, PNG or WEBP.");

  // The original filename never reaches the storage path; it is kept in the DB for display only.
  const key = `documents/${params.ownerUserId}/${crypto.randomUUID()}.${detected.ext}`;
  const blob = await put(key, bytes, { access: "private", contentType: detected.mimeType, addRandomSuffix: true });
  const fileName = params.file.name.replace(/[\u0000-\u001f\u007f/\\]/g, "_").slice(0, 200) || `document.${detected.ext}`;

  const doc = await prisma.document.create({
    data: {
      ownerUserId: params.ownerUserId,
      applicationId: params.applicationId || null,
      type: params.type,
      fileUrl: blob.url,
      fileName,
      mimeType: detected.mimeType,
      sizeBytes: params.file.size,
    },
  });

  if (params.applicationId) {
    const app = await prisma.loanApplication.findUnique({ where: { id: params.applicationId } });
    if (app?.assignedAdminId) {
      const admin = await prisma.user.findUnique({ where: { id: app.assignedAdminId } });
      if (admin) {
        await notify({
          userId: admin.id,
          type: "DOCUMENT_REVIEW",
          title: `New document on ${app.code}`,
          body: `${DOCUMENT_TYPE_LABELS[params.type]} uploaded, pending review.`,
          link: `/console/applications/${app.id}`,
        });
      }
    }
  }

  return doc;
}

export async function listDocumentsForOwner(ownerUserId: string) {
  return prisma.document.findMany({ where: { ownerUserId }, orderBy: { uploadedAt: "desc" } });
}

export async function listDocumentsForApplication(applicationId: string) {
  return prisma.document.findMany({ where: { applicationId }, orderBy: { uploadedAt: "desc" } });
}

export async function listDocumentsForAdmin(status?: "PENDING_REVIEW" | "APPROVED" | "REJECTED") {
  return prisma.document.findMany({
    where: { status },
    orderBy: { uploadedAt: "desc" },
    include: { owner: { select: { name: true, email: true, role: true } }, application: { select: { code: true } } },
  });
}

export async function getDocumentForActor(documentId: string, actor: { id: string; role: UserRole }) {
  const doc = await prisma.document.findUnique({
    where: { id: documentId },
    include: { application: { select: { partnerId: true } } },
  });
  if (!doc) return null;
  if (!canAccessDocument(actor, doc)) throw new AccessDeniedError();
  return doc;
}

export async function reviewDocument(params: { documentId: string; decision: "APPROVED" | "REJECTED"; note?: string; actor: { id: string; role: "ADMIN" } }) {
  const doc = await prisma.document.update({
    where: { id: params.documentId },
    data: { status: params.decision, reviewNote: params.note || null, reviewedByAdminId: params.actor.id, reviewedAt: new Date() },
    include: { owner: true },
  });
  await logAudit({ actorUserId: params.actor.id, actorRole: params.actor.role, action: "document.reviewed", entityType: "Document", entityId: doc.id, meta: { decision: params.decision } });
  await notify({
    userId: doc.ownerUserId,
    type: "DOCUMENT_REVIEW",
    title: `${DOCUMENT_TYPE_LABELS[doc.type]} ${params.decision === "APPROVED" ? "approved" : "needs attention"}`,
    body: params.decision === "APPROVED" ? "Your document has been approved." : `We couldn't accept this document${params.note ? `: ${params.note}` : "."}`,
    link: doc.applicationId ? `/dashboard/applications/${doc.applicationId}` : "/dashboard/documents",
    email: doc.owner.email,
  });
  return doc;
}

/**
 * Opens the stored file for streaming. Callers must have already passed
 * getDocumentForActor's access check. Legacy public blobs are fetched
 * server-side too, so their permanent URL is no longer handed to browsers.
 */
export async function openDocumentStream(fileUrl: string): Promise<ReadableStream<Uint8Array> | null> {
  if (isLegacyPublicBlob(fileUrl)) {
    const res = await fetch(fileUrl, { cache: "no-store" });
    return res.ok ? res.body : null;
  }
  const result = await get(fileUrl, { access: "private", useCache: false });
  return result?.statusCode === 200 ? result.stream : null;
}
