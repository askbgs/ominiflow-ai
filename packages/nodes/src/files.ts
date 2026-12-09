import { createHash } from "node:crypto";
import { z } from "zod";
import { defineNode, NodeOperationError, type ExecutionContext, type Item, type ParamField, type WorkflowNodeDefinition } from "@ominiflow/node-sdk";
import { cfg, setPath, clone } from "./util";

/**
 * Data conversion: URL ⇄ file ⇄ base64 ⇄ data URI ⇄ bytes ⇄ hex ⇄ text ⇄ JSON.
 * Every source is decoded to raw bytes, then encoded to the target, so any pair works.
 */

const main = [{ name: "main" }];
const MB = 1024 * 1024;
const MAX_BYTES_ARRAY = 1 * MB; // a JSON byte array is ~4x the file size
const MAX_INLINE = 20 * MB;

export type SourceKind = "url" | "file" | "base64" | "dataUri" | "text" | "hex" | "bytes" | "json";
export type TargetKind = "file" | "base64" | "dataUri" | "bytes" | "hex" | "text" | "json" | "info";

export interface Blob {
  data: Buffer;
  mimeType: string;
  fileName?: string;
}

// ---------- detection ----------
const EXT: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/bmp": "bmp", "image/x-icon": "ico", "image/avif": "avif",
  "application/pdf": "pdf", "application/zip": "zip", "application/json": "json", "text/plain": "txt", "text/csv": "csv", "text/html": "html", "application/xml": "xml", "text/xml": "xml",
  "audio/mpeg": "mp3", "audio/wav": "wav", "audio/ogg": "ogg", "video/mp4": "mp4", "video/webm": "webm",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/octet-stream": "bin",
};
const MIME_BY_EXT: Record<string, string> = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));
Object.assign(MIME_BY_EXT, { jpeg: "image/jpeg", htm: "text/html", txt: "text/plain", md: "text/markdown", js: "text/javascript", tif: "image/tiff", tiff: "image/tiff" });

/** Content type from the first bytes ("magic numbers"). */
export function sniffMime(b: Uint8Array): string | null {
  const at = (sig: number[], off = 0) => sig.every((v, i) => b[off + i] === v);
  const ascii = (off: number, len: number) => String.fromCharCode(...b.subarray(off, off + len));
  if (at([0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (at([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (ascii(0, 4) === "GIF8") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "image/webp";
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WAVE") return "audio/wav";
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  if (at([0x50, 0x4b, 0x03, 0x04])) return "application/zip";
  if (ascii(0, 3) === "ID3" || at([0xff, 0xfb])) return "audio/mpeg";
  if (ascii(0, 4) === "OggS") return "audio/ogg";
  if (ascii(4, 4) === "ftyp") return ascii(8, 4).startsWith("avif") ? "image/avif" : "video/mp4";
  if (at([0x1a, 0x45, 0xdf, 0xa3])) return "video/webm";
  if (ascii(0, 2) === "BM") return "image/bmp";
  const head = Buffer.from(b.subarray(0, 512)).toString("utf8").trimStart().toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "image/svg+xml";
  if (head.startsWith("<!doctype html") || head.startsWith("<html")) return "text/html";
  if (head.startsWith("<?xml")) return "application/xml";
  if (head.startsWith("{") || head.startsWith("[")) return "application/json";
  return null;
}

export const extensionFor = (mime: string) => EXT[mime.split(";")[0].trim()] ?? "bin";
export const mimeFromName = (name?: string) => (name && MIME_BY_EXT[name.split(".").pop()?.toLowerCase() ?? ""]) || null;

function nameFromUrl(url: string): string | undefined {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "");
    return last && last.length < 150 ? last : undefined;
  } catch {
    return undefined;
  }
}
function nameFromDisposition(h?: string): string | undefined {
  if (!h) return undefined;
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(h);
  if (star) return decodeURIComponent(star[1].replace(/"/g, "").trim());
  return /filename="?([^";]+)"?/i.exec(h)?.[1];
}

// ---------- decode sources ----------
const OWN_FILE = /\/api\/files\/[0-9a-f-]{36}\?sig=/i;

export function decodeBase64(v: string): Buffer {
  const clean = v.replace(/^data:[^,]*,/, "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!clean) throw new NodeOperationError("The base64 value is empty");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) throw new NodeOperationError("The value is not valid base64 (only A–Z, a–z, 0–9, +, / and = padding are allowed)");
  return Buffer.from(clean, "base64");
}

export function parseDataUri(v: string): Blob {
  const m = /^data:([^;,]+)?((?:;[^;,]+)*?)(;base64)?,(.*)$/s.exec(v.trim());
  if (!m) throw new NodeOperationError('Not a data URI — expected "data:<mime type>;base64,<data>"');
  const mimeType = m[1] || "text/plain";
  const data = m[3] ? decodeBase64(m[4]) : Buffer.from(decodeURIComponent(m[4]), "utf8");
  return { data, mimeType };
}

function asText(v: unknown): string {
  if (v === undefined || v === null) return "";
  return typeof v === "string" ? v : JSON.stringify(v);
}

async function decodeSource(ctx: ExecutionContext, kind: SourceKind, value: unknown, opts: { encoding: BufferEncoding; maxBytes: number }): Promise<Blob> {
  switch (kind) {
    case "url": {
      const url = asText(value).trim();
      if (!/^https?:\/\//i.test(url)) throw new NodeOperationError(`Not an http(s) URL: "${url.slice(0, 80)}"`);
      if (OWN_FILE.test(url)) {
        const f = await ctx.readFile(url);
        return { data: Buffer.from(f.data), mimeType: f.mimeType, fileName: f.name };
      }
      const r = await ctx.http(url, { method: "GET", responseEncoding: "base64", maxResponseBytes: opts.maxBytes, timeoutMs: 60_000 });
      if (r.status >= 400) throw new NodeOperationError(`Download failed: HTTP ${r.status} from ${new URL(url).host}`, { status: r.status });
      const data = Buffer.from(r.bodyText, "base64");
      const header = (r.headers["content-type"] ?? "").split(";")[0].trim();
      const fileName = nameFromDisposition(r.headers["content-disposition"]) ?? nameFromUrl(r.url || url);
      const mimeType = header && header !== "application/octet-stream" ? header : sniffMime(data) ?? mimeFromName(fileName) ?? "application/octet-stream";
      return { data, mimeType, fileName };
    }
    case "file": {
      // a file object from a previous node ({ url, fileId, … }), a stored file id, or its URL
      const ref = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
      const id = ref ? String(ref.fileId ?? ref.id ?? ref.url ?? "") : asText(value);
      if (!id) throw new NodeOperationError("No file given — map a file object such as {{ $json.image }} or its URL");
      if (!/^[0-9a-f-]{36}$/i.test(id) && !OWN_FILE.test(id)) {
        if (/^https?:\/\//i.test(id)) return decodeSource(ctx, "url", id, opts); // external URL inside a file object
        throw new NodeOperationError(`Not a stored file: "${id.slice(0, 80)}"`);
      }
      const f = await ctx.readFile(id);
      return { data: Buffer.from(f.data), mimeType: f.mimeType, fileName: f.name };
    }
    case "base64": {
      const s = asText(value);
      if (s.trim().startsWith("data:")) return parseDataUri(s);
      const data = decodeBase64(s);
      return { data, mimeType: sniffMime(data) ?? "application/octet-stream" };
    }
    case "dataUri":
      return parseDataUri(asText(value));
    case "text":
      return { data: Buffer.from(asText(value), opts.encoding), mimeType: "text/plain" };
    case "hex": {
      const s = asText(value).replace(/^0x/i, "").replace(/[\s:,-]+/g, "");
      if (s.length % 2 || !/^[0-9a-f]*$/i.test(s)) throw new NodeOperationError("The value is not valid hex (pairs of 0–9 / a–f)");
      const data = Buffer.from(s, "hex");
      return { data, mimeType: sniffMime(data) ?? "application/octet-stream" };
    }
    case "bytes": {
      let arr: unknown = value;
      if (typeof arr === "string") arr = arr.trim().startsWith("[") ? JSON.parse(arr) : arr.split(/[\s,]+/).filter(Boolean).map(Number);
      if (arr && typeof arr === "object" && !Array.isArray(arr) && (arr as any).type === "Buffer" && Array.isArray((arr as any).data)) arr = (arr as any).data; // Node Buffer JSON
      if (!Array.isArray(arr) || arr.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) throw new NodeOperationError("Bytes must be an array of integers 0–255, e.g. [72, 105]");
      const data = Buffer.from(arr as number[]);
      return { data, mimeType: sniffMime(data) ?? "application/octet-stream" };
    }
    case "json":
      return { data: Buffer.from(typeof value === "string" ? value : JSON.stringify(value ?? null, null, 2), "utf8"), mimeType: "application/json" };
  }
}

// ---------- encode targets ----------
async function encodeTarget(ctx: ExecutionContext, kind: TargetKind, blob: Blob, opts: { encoding: BufferEncoding; fileName?: string; i: number }): Promise<unknown> {
  const { data, mimeType } = blob;
  switch (kind) {
    case "file": {
      const ext = extensionFor(mimeType);
      let name = (opts.fileName || blob.fileName || `file-${opts.i + 1}.${ext}`).replace(/[^\w.() -]+/g, "-").slice(0, 150);
      if (!name.includes(".")) name = `${name}.${ext}`;
      const f = await ctx.saveFile(data, { name, mimeType });
      return { url: f.url, fileId: f.id, fileName: f.name, mimeType, size: f.size };
    }
    case "base64":
      return data.toString("base64");
    case "dataUri":
      return `data:${mimeType};base64,${data.toString("base64")}`;
    case "hex":
      return data.toString("hex");
    case "bytes":
      if (data.byteLength > MAX_BYTES_ARRAY) throw new NodeOperationError(`Byte arrays are limited to 1 MB (this is ${(data.byteLength / MB).toFixed(1)} MB). Convert to File or Base64 instead.`);
      return Array.from(data);
    case "text":
      return data.toString(opts.encoding);
    case "json": {
      const t = data.toString("utf8").replace(/^﻿/, "");
      try {
        return JSON.parse(t);
      } catch (e) {
        throw new NodeOperationError(`The content is not valid JSON: ${(e as Error).message}`);
      }
    }
    case "info":
      return { mimeType, size: data.byteLength, extension: extensionFor(mimeType), ...(blob.fileName ? { fileName: blob.fileName } : {}) };
  }
}

// ---------- node definitions ----------
const SOURCE_OPTIONS: { label: string; value: SourceKind }[] = [
  { label: "URL (download it)", value: "url" },
  { label: "File from a previous node ({ url, fileId })", value: "file" },
  { label: "Base64", value: "base64" },
  { label: "Data URI (data:…;base64,…)", value: "dataUri" },
  { label: "Text", value: "text" },
  { label: "JSON value", value: "json" },
  { label: "Byte array [0–255]", value: "bytes" },
  { label: "Hex", value: "hex" },
];
const TARGET_OPTIONS: { label: string; value: TargetKind }[] = [
  { label: "File (saved, returns a shareable URL)", value: "file" },
  { label: "Base64", value: "base64" },
  { label: "Data URI (for <img src> / APIs)", value: "dataUri" },
  { label: "Byte array [0–255] (max 1 MB)", value: "bytes" },
  { label: "Hex", value: "hex" },
  { label: "Text", value: "text" },
  { label: "JSON (parse)", value: "json" },
  { label: "Info only (type, size)", value: "info" },
];
const VALUE_DEFAULT: Record<SourceKind, string> = {
  url: "{{ $json.url }}", file: "{{ $json.image }}", base64: "{{ $json.base64 }}", dataUri: "{{ $json.dataUri }}", text: "{{ $json.text }}", json: "{{ $json }}", bytes: "{{ $json.bytes }}", hex: "{{ $json.hex }}",
};
const VALUE_LABEL: Record<SourceKind, string> = {
  url: "URL", file: "File (object, id or file URL)", base64: "Base64 data", dataUri: "Data URI", text: "Text", json: "JSON value", bytes: "Byte array", hex: "Hex string",
};
const ENCODINGS = ["utf8", "latin1", "ascii", "utf16le"].map((v) => ({ label: v, value: v }));

const schema = cfg({
  source: z.enum(["url", "file", "base64", "dataUri", "text", "hex", "bytes", "json"]).default("url"),
  target: z.enum(["file", "base64", "dataUri", "bytes", "hex", "text", "json", "info"]).default("base64"),
  value: z.unknown(),
  fileName: z.string().optional(),
  mimeType: z.string().optional(),
  textEncoding: z.enum(["utf8", "latin1", "ascii", "utf16le"]).default("utf8"),
  hash: z.boolean().default(false),
  maxSizeMb: z.number().min(1).max(25).default(25),
  outputField: z.string().min(1).default("data"),
  keepInput: z.boolean().default(true),
});

async function run(ctx: ExecutionContext, fixed: { source?: SourceKind; target?: TargetKind }): Promise<Item[]> {
  const source = (fixed.source ?? ctx.rawConfig.source ?? "url") as SourceKind;
  const target = (fixed.target ?? ctx.rawConfig.target ?? "base64") as TargetKind;
  const encoding = (ctx.rawConfig.textEncoding ?? "utf8") as BufferEncoding;
  const maxBytes = Math.min(Number(ctx.rawConfig.maxSizeMb ?? 25), 25) * MB;
  const field = String(ctx.rawConfig.outputField || "data");
  const out: Item[] = [];
  for (let i = 0; i < ctx.items.length; i++) {
    const value = ctx.param("value", i);
    if (value === undefined || value === null || value === "") throw new NodeOperationError(`Item ${i}: the ${VALUE_LABEL[source]} is empty — map it from the Input panel`);
    const blob = await decodeSource(ctx, source, value, { encoding, maxBytes });
    if (blob.data.byteLength > maxBytes) throw new NodeOperationError(`Item ${i}: ${(blob.data.byteLength / MB).toFixed(1)} MB is over the ${maxBytes / MB} MB limit`);
    if (target !== "file" && target !== "info" && blob.data.byteLength > MAX_INLINE) throw new NodeOperationError(`Item ${i}: too large to put in the item (${(blob.data.byteLength / MB).toFixed(1)} MB). Convert to File instead.`);
    const mimeOverride = String(ctx.param("mimeType", i) ?? "").trim();
    if (mimeOverride) blob.mimeType = mimeOverride;
    else if (blob.mimeType === "text/plain" || blob.mimeType === "application/octet-stream") {
      const fromName = mimeFromName(String(ctx.param("fileName", i) ?? "") || blob.fileName);
      if (fromName) blob.mimeType = fromName;
    }
    const fileName = String(ctx.param("fileName", i) ?? "").trim() || undefined;
    const result = await encodeTarget(ctx, target, blob, { encoding, fileName, i });
    const json: Record<string, unknown> = ctx.rawConfig.keepInput === false ? {} : clone(ctx.items[i].json);
    setPath(json, field, result);
    if (target !== "file" && target !== "info") {
      const meta: Record<string, unknown> = { mimeType: blob.mimeType, size: blob.data.byteLength };
      if (blob.fileName || fileName) meta.fileName = fileName ?? blob.fileName;
      setPath(json, `${field}Info`, meta);
    }
    if (ctx.rawConfig.hash) {
      setPath(json, `${field}Hash`, { sha256: createHash("sha256").update(blob.data).digest("hex"), md5: createHash("md5").update(blob.data).digest("hex") });
    }
    out.push({ json, pairedItem: i });
  }
  return out;
}

const valueField = (source: SourceKind | null): ParamField =>
  source
    ? { name: "value", label: VALUE_LABEL[source], type: "string", required: true, default: VALUE_DEFAULT[source], description: "Drag the field from the Input panel" }
    : { name: "value", label: "Value to convert", type: "string", required: true, default: "{{ $json.url }}", description: "URL, file object, base64, text… — matching the source type above" };

const commonTail = (target: TargetKind | null, defaultOut: string): ParamField[] => [
  ...(target === null || target === "file" ? [{ name: "fileName", label: "File name (optional)", type: "string" as const, placeholder: "e.g. invoice-{{ $json.id }}.pdf — extension added if missing", ...(target === null ? { showIf: { target: ["file", "info", "base64", "dataUri"] } } : {}) }] : []),
  { name: "mimeType", label: "Content type (optional)", type: "string", placeholder: "auto-detected, e.g. image/png" },
  ...(target === null || target === "text" ? [{ name: "textEncoding", label: "Text encoding", type: "select" as const, default: "utf8", options: ENCODINGS, ...(target === null ? { showIf: { target: ["text"] } } : {}) }] : []),
  { name: "outputField", label: "Put the result in field", type: "string", default: defaultOut, expressions: false },
  { name: "hash", label: "Also add SHA-256 / MD5 hashes", type: "boolean", default: false },
  { name: "keepInput", label: "Keep the incoming fields", type: "boolean", default: true },
];

export const convertData = defineNode({
  type: "file.convert",
  version: 1,
  name: "Convert Data",
  description: "Convert between URL, file, base64, data URI, bytes, hex, text and JSON",
  category: "files",
  icon: "ArrowLeftRight",
  color: "#0ea5e9",
  inputs: main,
  outputs: main,
  keywords: ["url to base64", "url to bytes", "url to byte", "base64 to file", "file to base64", "base64 to text", "text to base64", "bytes", "binary", "buffer", "hex", "data uri", "encode", "decode", "download"],
  fields: [
    { name: "source", label: "Convert from", type: "select", default: "url", options: SOURCE_OPTIONS },
    { name: "target", label: "Convert to", type: "select", default: "base64", options: TARGET_OPTIONS },
    valueField(null),
    { name: "maxSizeMb", label: "Max download size (MB)", type: "number", default: 25, showIf: { source: ["url"] } },
    ...commonTail(null, "data"),
  ],
  configSchema: schema,
  docs: "Each value is read into raw bytes, then written in the target format. Files are saved to the workspace (25 MB max) and returned as { url, fileId, fileName, mimeType, size } — the URL is a signed link other services can download. Non-file results also get <field>Info { mimeType, size }.",
  async execute(ctx) {
    return { outputs: [await run(ctx, {})] };
  },
});

function preset(type: string, name: string, description: string, source: SourceKind, target: TargetKind, icon: string, defaultOut: string, keywords: string[]): WorkflowNodeDefinition {
  return defineNode({
    type,
    version: 1,
    name,
    description,
    category: "files",
    icon,
    color: "#0ea5e9",
    inputs: main,
    outputs: main,
    keywords,
    fields: [valueField(source), ...(source === "url" ? [{ name: "maxSizeMb", label: "Max download size (MB)", type: "number" as const, default: 25 }] : []), ...commonTail(target, defaultOut)],
    configSchema: schema,
    docs: `Shortcut for Convert Data (${source} → ${target}).`,
    async execute(ctx) {
      return { outputs: [await run(ctx, { source, target })] };
    },
  });
}

export const downloadFile = preset("file.download", "Download File", "Download a URL and save it as a file with a shareable link", "url", "file", "Download", "file", ["url to file", "fetch file", "save image", "binary"]);
export const urlToBase64 = preset("file.urlToBase64", "URL to Base64", "Download a URL and return its content as base64", "url", "base64", "Binary", "base64", ["encode", "image to base64"]);
export const urlToBytes = preset("file.urlToBytes", "URL to Bytes", "Download a URL and return its content as a byte array (max 1 MB)", "url", "bytes", "Binary", "bytes", ["url to byte", "byte array", "buffer", "binary"]);
export const base64ToFile = preset("file.base64ToFile", "Base64 to File", "Save base64 data as a file with a shareable link", "base64", "file", "FileUp", "file", ["decode", "base64 to image", "binary"]);
export const fileToBase64 = preset("file.fileToBase64", "File to Base64", "Read a file from a previous node (or its URL) as base64", "file", "base64", "FileDown", "base64", ["image to base64", "encode"]);
export const textToFile = preset("file.textToFile", "Text to File", "Save text (CSV, HTML, JSON…) as a downloadable file", "text", "file", "FileText", "file", ["csv file", "create file", "write file"]);

export const fileNodes = [convertData, downloadFile, urlToBase64, urlToBytes, base64ToFile, fileToBase64, textToFile];
