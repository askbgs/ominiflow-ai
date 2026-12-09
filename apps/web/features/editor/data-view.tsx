"use client";
import { useState } from "react";
import { cn } from "@/lib/utils";

type ImageRef = { url: string; name?: string; size?: number; model?: string };
const IMG_URL = /^(https?:\/\/[^\s]+\.(png|jpe?g|gif|webp|avif)(\?[^\s]*)?|https?:\/\/[^\s]+\/api\/files\/[0-9a-f-]{36}\?sig=[\w-]+|data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+)$/i;

/** Finds generated / referenced images in output items (objects with an image mimeType + url, or image URLs). */
export function findImages(items: unknown[], limit = 12): ImageRef[] {
  const out: ImageRef[] = [];
  const seen = new Set<string>();
  const visit = (v: unknown, depth: number) => {
    if (out.length >= limit || depth > 4 || v === null || v === undefined) return;
    if (typeof v === "string") {
      if (v.length < 4096 && IMG_URL.test(v) && !seen.has(v)) { seen.add(v); out.push({ url: v }); }
      return;
    }
    if (Array.isArray(v)) { v.slice(0, 50).forEach((x) => visit(x, depth + 1)); return; }
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.url === "string" && typeof o.mimeType === "string" && o.mimeType.startsWith("image/") && o.mimeType !== "image/svg+xml") {
        if (!seen.has(o.url)) { seen.add(o.url); out.push({ url: o.url, name: (o.fileName ?? o.name) as string | undefined, size: typeof o.size === "number" ? o.size : undefined, model: typeof o.model === "string" ? o.model : undefined }); }
        return;
      }
      for (const x of Object.values(o).slice(0, 50)) visit(x, depth + 1);
    }
  };
  items.forEach((i) => visit(i, 0));
  return out;
}

function ImageStrip({ images }: { images: ImageRef[] }) {
  return (
    <div className="mb-2 grid grid-cols-2 gap-2" data-testid="image-preview">
      {images.map((im) => (
        <a key={im.url} href={im.url} target="_blank" rel="noreferrer noopener" className="group overflow-hidden rounded-lg border bg-muted/40">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={im.url} alt={im.name ?? "Generated image"} loading="lazy" className="aspect-square w-full object-contain transition group-hover:opacity-90" />
          <div className="truncate px-2 py-1 text-[10px] text-muted-foreground">{[im.name, im.model, im.size ? `${Math.round(im.size / 1024)} KB` : null].filter(Boolean).join(" · ") || "image"}</div>
        </a>
      ))}
    </div>
  );
}

/** Item inspector: table for flat objects, JSON otherwise. Images found in the data are previewed on top. */
export function DataView({ items: raw, empty = "No data" }: { items: unknown; empty?: string }) {
  const [mode, setMode] = useState<"table" | "json">("table");
  const items: unknown[] | undefined = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : undefined;
  if (!items || items.length === 0) return <p className="p-3 text-xs text-muted-foreground">{empty}</p>;
  const images = findImages(items);
  const objs = items.filter((x) => x && typeof x === "object" && !Array.isArray(x)) as Record<string, unknown>[];
  const cols = [...new Set(objs.flatMap((o) => Object.keys(o)))].slice(0, 12);
  const tableable = objs.length === items.length && cols.length > 0;
  return (
    <div>
      <div className="flex items-center justify-between px-1 pb-2">
        <span className="text-[11px] text-muted-foreground">{items.length} item{items.length === 1 ? "" : "s"}</span>
        <div className="flex gap-1 text-[11px]">
          {(["table", "json"] as const).map((m) => <button key={m} onClick={() => setMode(m)} className={cn("rounded px-2 py-0.5", mode === m ? "bg-accent font-medium" : "text-muted-foreground")}>{m}</button>)}
        </div>
      </div>
      {images.length > 0 && <ImageStrip images={images} />}
      {mode === "table" && tableable ? (
        <div className="scrollbar-thin max-h-[420px] overflow-auto rounded-lg border">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 bg-muted"><tr>{cols.map((c) => <th key={c} className="whitespace-nowrap px-2 py-1.5 text-left font-medium">{c}</th>)}</tr></thead>
            <tbody className="divide-y">
              {objs.slice(0, 200).map((o, i) => (
                <tr key={i}>{cols.map((c) => { const v = o[c]; return <td key={c} className="max-w-[180px] truncate px-2 py-1 font-mono" title={typeof v === "object" ? JSON.stringify(v) : String(v ?? "")}>{v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)}</td>; })}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <pre className="scrollbar-thin max-h-[420px] overflow-auto rounded-lg bg-muted p-2 font-mono text-[11px] leading-relaxed">{JSON.stringify(items.slice(0, 100), null, 2)}</pre>
      )}
    </div>
  );
}
