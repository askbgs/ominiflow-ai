import { createHmac } from "node:crypto";
import { prisma } from "@ominiflow/database";
import { safeEqual } from "@ominiflow/shared";
import { AppError } from "./errors";

export const MAX_FILE_BYTES = 25 * 1024 * 1024;

function secret() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error("AUTH_SECRET must be set (32+ chars)");
  return s;
}

/** Unguessable signature so a file link can be fetched by other services (Telegram, WhatsApp…) without a login. */
export const fileSignature = (id: string) => createHmac("sha256", secret()).update(`file:${id}`).digest("base64url").slice(0, 32);
export const verifyFileSignature = (id: string, sig: string) => safeEqual(sig, fileSignature(id));

export function fileUrl(id: string) {
  const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return `${base}/api/files/${id}?sig=${fileSignature(id)}`;
}

export async function saveFile(input: { workspaceId: string; executionId?: string | null; name: string; mimeType: string; data: Uint8Array }) {
  if (input.data.byteLength > MAX_FILE_BYTES) throw new AppError(`File is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`, 413);
  const f = await prisma.storedFile.create({
    data: {
      workspaceId: input.workspaceId,
      executionId: input.executionId ?? null,
      name: input.name.slice(0, 200) || "file",
      mimeType: input.mimeType || "application/octet-stream",
      size: input.data.byteLength,
      data: Buffer.from(input.data),
    },
    select: { id: true, name: true, mimeType: true, size: true },
  });
  return { ...f, url: fileUrl(f.id) };
}

/** Read a stored file of this workspace (by id, or by its signed /api/files URL). */
export async function readFile(workspaceId: string, idOrUrl: string) {
  let id = idOrUrl.trim();
  const m = /\/api\/files\/([0-9a-f-]{36})(?:\?sig=([\w-]+))?/i.exec(id);
  if (m) id = m[1];
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError("Not a stored file id or file URL", 400);
  const f = await prisma.storedFile.findFirst({ where: { id, workspaceId } });
  if (!f) throw new AppError("File not found in this workspace (files are deleted together with their execution)", 404);
  return { id: f.id, name: f.name, mimeType: f.mimeType, size: f.size, data: new Uint8Array(f.data) };
}
