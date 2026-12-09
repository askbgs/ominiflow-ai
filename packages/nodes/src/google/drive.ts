import { randomBytes } from "node:crypto";
import { z } from "zod";
import { defineNode, NodeOperationError, type Item } from "@ominiflow/node-sdk";
import { cfg, credentialField } from "../util";
import { googleApi } from "./auth";
import { GOOGLE_CRED_TYPES } from "./sheets";

const API = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FIELDS = "id,name,mimeType,size,createdTime,modifiedTime,webViewLink,parents,owners(emailAddress)";
const FOLDER = "application/vnd.google-apps.folder";
const common = { supportsAllDrives: true };

/** Accepts a Drive file/folder URL or a bare id. */
export function driveId(input: unknown): string {
  const s = String(input ?? "").trim();
  const m = s.match(/\/(?:d|folders)\/([a-zA-Z0-9-_]+)/) ?? s.match(/[?&]id=([a-zA-Z0-9-_]+)/);
  const id = m ? m[1] : s;
  if (!/^[a-zA-Z0-9-_]{8,}$/.test(id)) throw new NodeOperationError("Enter a Google Drive URL or ID");
  return id;
}

/** multipart/related body: JSON metadata + raw file bytes. */
export function multipartBody(metadata: object, content: Buffer, contentType: string) {
  const boundary = `omni${randomBytes(12).toString("hex")}`;
  const head = Buffer.from(`--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\ncontent-type: ${contentType}\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--`);
  return { body: Buffer.concat([head, content, tail]), contentType: `multipart/related; boundary=${boundary}` };
}

const quote = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

const EXPORTS: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "application/pdf",
  "application/vnd.google-apps.drawing": "image/png",
};

const OPS = ["list", "upload", "download", "createFolder", "copy", "move", "share", "delete"] as const;

export const googleDrive = defineNode({
  type: "google.drive",
  version: 1,
  name: "Google Drive",
  description: "Search, upload, download, share, move and delete Drive files",
  category: "apps",
  icon: "HardDrive",
  color: "#4285f4",
  inputs: [{ name: "main" }],
  outputs: [{ name: "main" }],
  credentialTypes: GOOGLE_CRED_TYPES,
  fields: [
    credentialField(GOOGLE_CRED_TYPES, true, "Google account"),
    {
      name: "operation",
      label: "Operation",
      type: "select",
      default: "list",
      options: [
        { label: "Search / list files", value: "list" },
        { label: "Upload file", value: "upload" },
        { label: "Download file", value: "download" },
        { label: "Create folder", value: "createFolder" },
        { label: "Copy file", value: "copy" },
        { label: "Move file", value: "move" },
        { label: "Share file", value: "share" },
        { label: "Delete / trash file", value: "delete" },
      ],
    },
    { name: "fileId", label: "File URL or ID", type: "string", required: true, showIf: { operation: ["download", "copy", "move", "share", "delete"] } },
    { name: "folderId", label: "Folder URL or ID (empty = My Drive root)", type: "string", showIf: { operation: ["list", "upload", "createFolder", "copy", "move"] } },
    { name: "nameContains", label: "Name contains", type: "string", showIf: { operation: ["list"] } },
    { name: "mimeType", label: "File type", type: "select", default: "", options: [{ label: "Any", value: "" }, { label: "Folders", value: FOLDER }, { label: "Google Docs", value: "application/vnd.google-apps.document" }, { label: "Google Sheets", value: "application/vnd.google-apps.spreadsheet" }, { label: "PDF", value: "application/pdf" }, { label: "Images", value: "image/" }], showIf: { operation: ["list"] } },
    { name: "query", label: "Advanced Drive query (optional)", type: "string", placeholder: "modifiedTime > '2026-01-01T00:00:00'", showIf: { operation: ["list"] } },
    { name: "limit", label: "Max results", type: "number", default: 50, showIf: { operation: ["list"] } },
    { name: "fileName", label: "File / folder name", type: "string", default: "{{ $json.fileName }}", showIf: { operation: ["upload", "createFolder", "copy"] } },
    { name: "content", label: "File content", type: "text", default: "{{ $json.content }}", showIf: { operation: ["upload"] } },
    { name: "encoding", label: "Content encoding", type: "select", default: "text", options: [{ label: "Text (UTF-8)", value: "text" }, { label: "Base64 (binary)", value: "base64" }], showIf: { operation: ["upload"] } },
    { name: "contentType", label: "MIME type", type: "string", default: "text/plain", showIf: { operation: ["upload"] } },
    { name: "convert", label: "Convert to Google format", type: "select", default: "", options: [{ label: "No", value: "" }, { label: "Google Doc", value: "application/vnd.google-apps.document" }, { label: "Google Sheet (from CSV)", value: "application/vnd.google-apps.spreadsheet" }], showIf: { operation: ["upload"] } },
    { name: "exportAs", label: "Google Docs/Sheets export format", type: "select", default: "auto", options: [{ label: "Automatic (text / CSV / PDF)", value: "auto" }, { label: "PDF", value: "application/pdf" }, { label: "Plain text", value: "text/plain" }, { label: "CSV", value: "text/csv" }, { label: "Word (.docx)", value: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }], showIf: { operation: ["download"] } },
    { name: "shareType", label: "Share with", type: "select", default: "user", options: [{ label: "A person (email)", value: "user" }, { label: "Anyone with the link", value: "anyone" }], showIf: { operation: ["share"] } },
    { name: "email", label: "Email address", type: "string", showIf: { shareType: ["user"] } },
    { name: "role", label: "Role", type: "select", default: "reader", options: [{ label: "Viewer", value: "reader" }, { label: "Commenter", value: "commenter" }, { label: "Editor", value: "writer" }], showIf: { operation: ["share"] } },
    { name: "notify", label: "Send notification email", type: "boolean", default: false, showIf: { shareType: ["user"] } },
    { name: "permanent", label: "Delete permanently (otherwise move to trash)", type: "boolean", default: false, showIf: { operation: ["delete"] } },
  ],
  configSchema: cfg({
    operation: z.enum(OPS).default("list"),
    fileId: z.string().optional(),
    folderId: z.string().optional(),
    nameContains: z.string().optional(),
    mimeType: z.string().optional(),
    query: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(1000).default(50),
    fileName: z.string().optional(),
    content: z.unknown().optional(),
    encoding: z.enum(["text", "base64"]).default("text"),
    contentType: z.string().default("text/plain"),
    convert: z.string().optional(),
    exportAs: z.string().default("auto"),
    shareType: z.enum(["user", "anyone"]).default("user"),
    email: z.string().optional(),
    role: z.enum(["reader", "commenter", "writer"]).default("reader"),
    notify: z.boolean().default(false),
    permanent: z.boolean().default(false),
  }),
  docs: "Downloads return { fileName, mimeType, size, data } — data is text for text files and base64 for binary files (see the encoding field).",
  async execute(ctx) {
    const op = String(ctx.rawConfig.operation ?? "list") as (typeof OPS)[number];
    const out: Item[] = [];

    if (op === "list") {
      const q: string[] = ["trashed = false"];
      const folder = ctx.param<string>("folderId", 0);
      if (folder) q.push(`${quote(driveId(folder))} in parents`);
      const name = ctx.param<string>("nameContains", 0);
      if (name) q.push(`name contains ${quote(String(name))}`);
      const mt = String(ctx.rawConfig.mimeType ?? "");
      if (mt.endsWith("/")) q.push(`mimeType contains ${quote(mt)}`);
      else if (mt) q.push(`mimeType = ${quote(mt)}`);
      const extra = ctx.param<string>("query", 0);
      if (extra) q.push(`(${extra})`);
      const limit = Number(ctx.rawConfig.limit ?? 50);
      let pageToken: string | undefined;
      do {
        const r = await googleApi(ctx, "drive", API, {
          query: { q: q.join(" and "), fields: `nextPageToken,files(${FIELDS})`, pageSize: Math.min(100, limit - out.length), pageToken, orderBy: "modifiedTime desc", includeItemsFromAllDrives: true, ...common },
        });
        for (const f of r.data.files ?? []) out.push({ json: f });
        pageToken = r.data.nextPageToken;
      } while (pageToken && out.length < limit);
      return { outputs: [out] };
    }

    for (let i = 0; i < ctx.items.length; i++) {
      switch (op) {
        case "upload": {
          const raw = ctx.param("content", i);
          const text = raw === undefined || raw === null ? "" : typeof raw === "object" ? JSON.stringify(raw, null, 2) : String(raw);
          const bytes = ctx.rawConfig.encoding === "base64" ? Buffer.from(text, "base64") : Buffer.from(text, "utf8");
          const folder = ctx.param<string>("folderId", i);
          const convert = String(ctx.rawConfig.convert ?? "");
          const meta = { name: String(ctx.param("fileName", i) || "untitled"), ...(folder ? { parents: [driveId(folder)] } : {}), ...(convert ? { mimeType: convert } : {}) };
          const mp = multipartBody(meta, bytes, String(ctx.param("contentType", i) || "application/octet-stream"));
          const r = await googleApi(ctx, "drive", UPLOAD, { method: "POST", query: { uploadType: "multipart", fields: FIELDS, ...common }, rawBody: mp.body, contentType: mp.contentType });
          out.push({ json: r.data, pairedItem: i });
          break;
        }
        case "download": {
          const id = driveId(ctx.param("fileId", i));
          const meta = (await googleApi(ctx, "drive", `${API}/${id}`, { query: { fields: FIELDS, ...common } })).data;
          let mime = meta.mimeType as string;
          let res;
          if (mime.startsWith("application/vnd.google-apps.")) {
            const fmt = String(ctx.rawConfig.exportAs ?? "auto");
            const target = fmt === "auto" ? EXPORTS[mime] ?? "application/pdf" : fmt;
            res = await googleApi(ctx, "drive", `${API}/${id}/export`, { query: { mimeType: target }, responseEncoding: "base64" });
            mime = target;
          } else {
            res = await googleApi(ctx, "drive", `${API}/${id}`, { query: { alt: "media", ...common }, responseEncoding: "base64" });
          }
          const buf = Buffer.from(res.raw, "base64");
          const isText = /^text\/|json|xml|csv|javascript/.test(mime);
          out.push({ json: { id, fileName: meta.name, mimeType: mime, size: buf.length, encoding: isText ? "text" : "base64", data: isText ? buf.toString("utf8") : res.raw, webViewLink: meta.webViewLink }, pairedItem: i });
          break;
        }
        case "createFolder": {
          const folder = ctx.param<string>("folderId", i);
          const r = await googleApi(ctx, "drive", API, { method: "POST", query: { fields: FIELDS, ...common }, body: { name: String(ctx.param("fileName", i) || "New folder"), mimeType: FOLDER, ...(folder ? { parents: [driveId(folder)] } : {}) } });
          out.push({ json: r.data, pairedItem: i });
          break;
        }
        case "copy": {
          const folder = ctx.param<string>("folderId", i);
          const name = ctx.param<string>("fileName", i);
          const r = await googleApi(ctx, "drive", `${API}/${driveId(ctx.param("fileId", i))}/copy`, { method: "POST", query: { fields: FIELDS, ...common }, body: { ...(name ? { name } : {}), ...(folder ? { parents: [driveId(folder)] } : {}) } });
          out.push({ json: r.data, pairedItem: i });
          break;
        }
        case "move": {
          const id = driveId(ctx.param("fileId", i));
          const folder = ctx.param<string>("folderId", i);
          if (!folder) throw new NodeOperationError("Choose the destination folder");
          const cur = (await googleApi(ctx, "drive", `${API}/${id}`, { query: { fields: "parents", ...common } })).data;
          const r = await googleApi(ctx, "drive", `${API}/${id}`, { method: "PATCH", query: { addParents: driveId(folder), removeParents: (cur.parents ?? []).join(","), fields: FIELDS, ...common }, body: {} });
          out.push({ json: r.data, pairedItem: i });
          break;
        }
        case "share": {
          const id = driveId(ctx.param("fileId", i));
          const type = String(ctx.rawConfig.shareType ?? "user");
          const email = ctx.param<string>("email", i);
          if (type === "user" && !email) throw new NodeOperationError("Email address is required to share with a person");
          const r = await googleApi(ctx, "drive", `${API}/${id}/permissions`, {
            method: "POST",
            query: { sendNotificationEmail: type === "user" ? Boolean(ctx.rawConfig.notify) : undefined, ...common },
            body: { role: ctx.rawConfig.role ?? "reader", type, ...(type === "user" ? { emailAddress: email } : {}) },
          });
          const meta = (await googleApi(ctx, "drive", `${API}/${id}`, { query: { fields: "id,name,webViewLink", ...common } })).data;
          out.push({ json: { ...meta, permission: r.data }, pairedItem: i });
          break;
        }
        case "delete": {
          const id = driveId(ctx.param("fileId", i));
          if (ctx.rawConfig.permanent) await googleApi(ctx, "drive", `${API}/${id}`, { method: "DELETE", query: common });
          else await googleApi(ctx, "drive", `${API}/${id}`, { method: "PATCH", query: common, body: { trashed: true } });
          out.push({ json: { id, deleted: true, permanent: Boolean(ctx.rawConfig.permanent) }, pairedItem: i });
          break;
        }
      }
    }
    return { outputs: [out] };
  },
});

export const googleDriveTrigger = defineNode({
  type: "google.driveTrigger",
  version: 1,
  name: "Google Drive: New File",
  description: "Start the workflow when a file is added to a folder",
  category: "trigger",
  icon: "HardDrive",
  color: "#4285f4",
  trigger: "polling",
  inputs: [],
  outputs: [{ name: "main" }],
  credentialTypes: GOOGLE_CRED_TYPES,
  fields: [
    credentialField(GOOGLE_CRED_TYPES, true, "Google account"),
    { name: "folderId", label: "Folder URL or ID (empty = anywhere)", type: "string", expressions: false },
    { name: "intervalMinutes", label: "Check every (minutes)", type: "number", default: 5 },
  ],
  configSchema: cfg({ folderId: z.string().optional(), intervalMinutes: z.coerce.number().int().min(1).max(1440).default(5) }),
  async poll(ctx) {
    const since = ctx.staticData.since as string | undefined;
    const now = new Date().toISOString();
    if (!since) {
      ctx.staticData.since = now;
      return null;
    }
    const q = ["trashed = false", `createdTime > '${since}'`, `mimeType != '${FOLDER}'`];
    const folder = ctx.config.folderId as string | undefined;
    if (folder) q.push(`${quote(driveId(folder))} in parents`);
    const r = await googleApi(ctx, "drive", API, { query: { q: q.join(" and "), fields: `files(${FIELDS})`, orderBy: "createdTime", pageSize: 100, includeItemsFromAllDrives: true, ...common } });
    const files: { createdTime: string }[] = r.data.files ?? [];
    ctx.staticData.since = files.length ? files[files.length - 1].createdTime : since;
    return files.length ? files.map((f) => ({ json: f as Record<string, unknown> })) : null;
  },
  async execute(ctx) {
    return { outputs: [ctx.items] };
  },
});
