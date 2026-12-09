import { z } from "zod";
import { defineNode, NodeOperationError, type Item } from "@ominiflow/node-sdk";
import { cfg, credentialField } from "../util";
import { googleApi } from "./auth";
import { GOOGLE_CRED_TYPES } from "./sheets";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

/** RFC 2047 encoded-word for non-ASCII headers (Tamil subjects, names…). */
const encodeHeader = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`);
const clean = (v: string) => v.replace(/[\r\n]+/g, " ").trim(); // prevents header injection

export interface MailInput {
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  text?: string;
  html?: string;
  replyTo?: string;
  from?: string;
}

/** Build a raw RFC 2822 message (base64url) for users.messages.send. */
export function buildRawMessage(m: MailInput): string {
  const headers = [
    ...(m.from ? [`From: ${clean(m.from)}`] : []),
    `To: ${clean(m.to)}`,
    ...(m.cc ? [`Cc: ${clean(m.cc)}`] : []),
    ...(m.bcc ? [`Bcc: ${clean(m.bcc)}`] : []),
    ...(m.replyTo ? [`Reply-To: ${clean(m.replyTo)}`] : []),
    `Subject: ${encodeHeader(clean(m.subject))}`,
    "MIME-Version: 1.0",
  ];
  let body: string;
  const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
  if (m.html && m.text) {
    const boundary = `omni_${Date.now().toString(36)}`;
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    body = [
      `--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(m.text),
      `--${boundary}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(m.html),
      `--${boundary}--`,
    ].join("\r\n");
  } else {
    headers.push(`Content-Type: ${m.html ? "text/html" : "text/plain"}; charset=UTF-8`, "Content-Transfer-Encoding: base64");
    body = b64(m.html ?? m.text ?? "");
  }
  return Buffer.from(`${headers.join("\r\n")}\r\n\r\n${body}`, "utf8").toString("base64url");
}

interface GmailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
  filename?: string;
  headers?: { name: string; value: string }[];
}

function findBody(p: GmailPart | undefined, mime: string): string | null {
  if (!p) return null;
  if (p.mimeType === mime && p.body?.data && !p.filename) return Buffer.from(p.body.data, "base64url").toString("utf8");
  for (const c of p.parts ?? []) {
    const r = findBody(c, mime);
    if (r !== null) return r;
  }
  return null;
}

/** Gmail API message → flat, workflow-friendly JSON. */
export function simplifyMessage(m: { id: string; threadId: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: GmailPart }) {
  const h = Object.fromEntries((m.payload?.headers ?? []).map((x) => [x.name.toLowerCase(), x.value]));
  const attachments: string[] = [];
  const walk = (p?: GmailPart) => {
    if (!p) return;
    if (p.filename) attachments.push(p.filename);
    p.parts?.forEach(walk);
  };
  walk(m.payload);
  const html = findBody(m.payload, "text/html");
  const text = findBody(m.payload, "text/plain") ?? (html ? html.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : "");
  return {
    id: m.id,
    threadId: m.threadId,
    from: h.from ?? "",
    to: h.to ?? "",
    cc: h.cc ?? "",
    subject: h.subject ?? "",
    date: h.date ?? (m.internalDate ? new Date(Number(m.internalDate)).toISOString() : ""),
    snippet: m.snippet ?? "",
    text,
    html: html ?? "",
    labels: m.labelIds ?? [],
    unread: (m.labelIds ?? []).includes("UNREAD"),
    attachments,
    internalDate: m.internalDate ? Number(m.internalDate) : null,
  };
}

const OPS = ["send", "search", "get"] as const;

export const gmail = defineNode({
  type: "google.gmail",
  version: 1,
  name: "Gmail",
  description: "Send emails and search or read messages in Gmail",
  category: "apps",
  icon: "Mail",
  color: "#ea4335",
  inputs: [{ name: "main" }],
  outputs: [{ name: "main" }],
  credentialTypes: GOOGLE_CRED_TYPES,
  fields: [
    credentialField(GOOGLE_CRED_TYPES, true, "Google account"),
    { name: "operation", label: "Operation", type: "select", default: "send", options: [{ label: "Send email", value: "send" }, { label: "Search messages", value: "search" }, { label: "Get message", value: "get" }] },
    { name: "to", label: "To", type: "string", required: true, placeholder: "name@example.com, other@example.com", showIf: { operation: ["send"] } },
    { name: "cc", label: "Cc", type: "string", showIf: { operation: ["send"] } },
    { name: "bcc", label: "Bcc", type: "string", showIf: { operation: ["send"] } },
    { name: "subject", label: "Subject", type: "string", required: true, showIf: { operation: ["send"] } },
    { name: "bodyType", label: "Body format", type: "select", default: "text", options: [{ label: "Plain text", value: "text" }, { label: "HTML", value: "html" }], showIf: { operation: ["send"] } },
    { name: "body", label: "Message", type: "text", required: true, showIf: { operation: ["send"] } },
    { name: "replyTo", label: "Reply-To (optional)", type: "string", showIf: { operation: ["send"] } },
    { name: "threadId", label: "Reply in thread ID (optional)", type: "string", showIf: { operation: ["send"] } },
    { name: "query", label: "Gmail search", type: "string", default: "in:inbox newer_than:1d", description: "Same syntax as the Gmail search box", showIf: { operation: ["search"] } },
    { name: "limit", label: "Max messages", type: "number", default: 20, showIf: { operation: ["search"] } },
    { name: "messageId", label: "Message ID", type: "string", default: "{{ $json.id }}", showIf: { operation: ["get"] } },
  ],
  configSchema: cfg({
    operation: z.enum(OPS).default("send"),
    to: z.string().optional(),
    cc: z.string().optional(),
    bcc: z.string().optional(),
    subject: z.string().optional(),
    bodyType: z.enum(["text", "html"]).default("text"),
    body: z.string().optional(),
    replyTo: z.string().optional(),
    threadId: z.string().optional(),
    query: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(500).default(20),
    messageId: z.string().optional(),
  }),
  validate(c) {
    const issues = [];
    if ((c.operation ?? "send") === "send") {
      if (!c.to) issues.push({ path: "to", message: "Recipient is required" });
      if (!c.subject) issues.push({ path: "subject", message: "Subject is required" });
    }
    return { ok: issues.length === 0, issues };
  },
  async execute(ctx) {
    const op = String(ctx.rawConfig.operation ?? "send") as (typeof OPS)[number];
    const out: Item[] = [];
    if (op === "search") {
      const limit = Number(ctx.rawConfig.limit ?? 20);
      const list = await googleApi(ctx, "gmail", `${API}/messages`, { query: { q: String(ctx.param("query", 0) ?? ""), maxResults: limit } });
      for (const m of (list.data.messages ?? []).slice(0, limit)) {
        const full = await googleApi(ctx, "gmail", `${API}/messages/${m.id}`, { query: { format: "full" } });
        out.push({ json: simplifyMessage(full.data) });
      }
      return { outputs: [out] };
    }
    for (let i = 0; i < ctx.items.length; i++) {
      if (op === "get") {
        const id = String(ctx.param("messageId", i) ?? "");
        if (!id) throw new NodeOperationError("Message ID is required");
        const full = await googleApi(ctx, "gmail", `${API}/messages/${encodeURIComponent(id)}`, { query: { format: "full" } });
        out.push({ json: simplifyMessage(full.data), pairedItem: i });
        continue;
      }
      const html = ctx.rawConfig.bodyType === "html";
      const body = String(ctx.param("body", i) ?? "");
      const raw = buildRawMessage({
        to: String(ctx.param("to", i) ?? ""),
        cc: ctx.param<string>("cc", i) || undefined,
        bcc: ctx.param<string>("bcc", i) || undefined,
        subject: String(ctx.param("subject", i) ?? ""),
        replyTo: ctx.param<string>("replyTo", i) || undefined,
        ...(html ? { html: body } : { text: body }),
      });
      const threadId = ctx.param<string>("threadId", i);
      const r = await googleApi(ctx, "gmail", `${API}/messages/send`, { method: "POST", body: { raw, ...(threadId ? { threadId } : {}) } });
      out.push({ json: { sent: true, id: r.data.id, threadId: r.data.threadId, labelIds: r.data.labelIds }, pairedItem: i });
    }
    return { outputs: [out] };
  },
});

export const gmailTrigger = defineNode({
  type: "google.gmailTrigger",
  version: 1,
  name: "Gmail: New Email",
  description: "Start the workflow when a matching email arrives in Gmail",
  category: "trigger",
  icon: "MailPlus",
  color: "#ea4335",
  trigger: "polling",
  inputs: [],
  outputs: [{ name: "main" }],
  credentialTypes: GOOGLE_CRED_TYPES,
  fields: [
    credentialField(GOOGLE_CRED_TYPES, true, "Google account"),
    { name: "query", label: "Only emails matching (Gmail search)", type: "string", default: "in:inbox", expressions: false },
    { name: "intervalMinutes", label: "Check every (minutes)", type: "number", default: 2 },
  ],
  configSchema: cfg({ query: z.string().default("in:inbox"), intervalMinutes: z.coerce.number().int().min(1).max(1440).default(2) }),
  docs: "Emails received before the workflow was activated are ignored.",
  async poll(ctx) {
    const cursor = ctx.staticData.cursor as number | undefined;
    if (cursor === undefined) {
      ctx.staticData.cursor = Date.now();
      return null;
    }
    const q = `${String(ctx.config.query ?? "in:inbox")} after:${Math.floor(cursor / 1000) - 60}`;
    const list = await googleApi(ctx, "gmail", `${API}/messages`, { query: { q, maxResults: 50 } });
    const items: Item[] = [];
    let max = cursor;
    for (const m of list.data.messages ?? []) {
      const full = await googleApi(ctx, "gmail", `${API}/messages/${m.id}`, { query: { format: "full" } });
      const msg = simplifyMessage(full.data);
      if (!msg.internalDate || msg.internalDate <= cursor) continue; // already seen
      max = Math.max(max, msg.internalDate);
      items.push({ json: msg });
    }
    ctx.staticData.cursor = max;
    items.sort((a, b) => Number(a.json.internalDate) - Number(b.json.internalDate));
    return items.length ? items : null;
  },
  async execute(ctx) {
    return { outputs: [ctx.items] };
  },
});
