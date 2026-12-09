import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ominiflow/database";
import { verifyFileSignature } from "@ominiflow/core";
import { rateLimit } from "@ominiflow/queue";
import { clientIp } from "@/lib/server/api";

export const dynamic = "force-dynamic";
const INLINE = /^(image\/(png|jpeg|gif|webp|avif)|application\/pdf|text\/plain|audio\/|video\/)/;

/** Signed file download (generated images etc.). The signature makes the link shareable without a login. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sig = req.nextUrl.searchParams.get("sig") ?? "";
  const rl = await rateLimit(`file:${clientIp(req)}`, 300, 60);
  if (!rl.allowed) return NextResponse.json({ error: "Rate limited" }, { status: 429 });
  if (!/^[0-9a-f-]{36}$/i.test(id) || !sig || !verifyFileSignature(id, sig)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const f = await prisma.storedFile.findUnique({ where: { id } });
  if (!f) return NextResponse.json({ error: "Not found (files are deleted with their execution)" }, { status: 404 });
  const inline = INLINE.test(f.mimeType); // SVG/HTML are never rendered inline (they can run scripts)
  const name = f.name.replace(/[^\w.-]+/g, "_");
  return new NextResponse(new Uint8Array(f.data), {
    headers: {
      "content-type": inline ? f.mimeType : "application/octet-stream",
      "content-length": String(f.size),
      "content-disposition": `${inline && req.nextUrl.searchParams.get("download") !== "1" ? "inline" : "attachment"}; filename="${name}"`,
      "cache-control": "private, max-age=86400",
      "content-security-policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "cross-origin",
    },
  });
}
