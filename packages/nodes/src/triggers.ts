import { z } from "zod";
import { defineNode, toItems, NodeOperationError } from "@ominiflow/node-sdk";
import { cfg, credentialField } from "./util";
import { connect, quoteIdent, type DbConnectionConfig } from "./db/driver";

const triggerBase = { inputs: [], outputs: [{ name: "main" }], category: "trigger" as const };

export const manualTrigger = defineNode({
  ...triggerBase,
  type: "trigger.manual",
  version: 1,
  name: "Manual Trigger",
  description: "Start the workflow by clicking Test workflow",
  icon: "MousePointerClick",
  color: "#6366f1",
  trigger: "manual",
  fields: [
    { name: "sampleData", label: "Test data (JSON)", type: "json", description: "Optional JSON object or array emitted when testing", expressions: false },
  ],
  configSchema: cfg({ sampleData: z.unknown().optional() }),
  async execute(ctx) {
    if (ctx.trigger && Object.keys(ctx.trigger).length) return { outputs: [ctx.items] };
    const sample = ctx.rawConfig.sampleData;
    let data: unknown = sample;
    if (typeof sample === "string" && sample.trim()) {
      try {
        data = JSON.parse(sample);
      } catch (e) {
        throw new NodeOperationError(`Test data is not valid JSON: ${(e as Error).message}`);
      }
    }
    if (data && typeof data === "object") return { outputs: [toItems(Array.isArray(data) ? data : [data])] };
    return { outputs: [[{ json: { triggeredAt: new Date().toISOString() } }]] };
  },
});

export const webhookTrigger = defineNode({
  ...triggerBase,
  type: "trigger.webhook",
  version: 1,
  name: "Webhook",
  description: "Start the workflow when an HTTP request hits a unique URL",
  icon: "Webhook",
  color: "#0ea5e9",
  trigger: "webhook",
  fields: [
    { name: "method", label: "HTTP method", type: "select", default: "POST", options: ["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => ({ label: m, value: m })) },
    {
      name: "auth",
      label: "Authentication",
      type: "select",
      default: "none",
      options: [
        { label: "None", value: "none" },
        { label: "Header secret (X-Webhook-Secret)", value: "headerSecret" },
        { label: "HMAC SHA-256 signature (X-Signature)", value: "hmac" },
      ],
    },
    { name: "secret", label: "Secret", type: "string", showIf: { auth: ["headerSecret", "hmac"] }, expressions: false, description: "Stored with the workflow; use a long random value" },
    {
      name: "responseMode",
      label: "Respond",
      type: "select",
      default: "onReceived",
      options: [
        { label: "Immediately (202 + execution id)", value: "onReceived" },
        { label: "When workflow finishes (last node output)", value: "lastNode" },
        { label: "Using a Webhook Response node", value: "responseNode" },
      ],
    },
    { name: "syncTimeoutMs", label: "Sync response timeout (ms)", type: "number", default: 30000, showIf: { responseMode: ["lastNode", "responseNode"] } },
  ],
  configSchema: cfg({
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("POST"),
    auth: z.enum(["none", "headerSecret", "hmac"]).default("none"),
    secret: z.string().optional(),
    responseMode: z.enum(["onReceived", "lastNode", "responseNode"]).default("onReceived"),
    syncTimeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
  }),
  validate(c) {
    const issues = [];
    if (c.auth && c.auth !== "none" && (!c.secret || String(c.secret).length < 16)) issues.push({ path: "secret", message: "Secret must be at least 16 characters" });
    return { ok: issues.length === 0, issues };
  },
  docs: "The webhook URL is shown in the node panel. Test URLs only work while the editor is listening; production URLs work when the workflow is active.",
  async execute(ctx) {
    return { outputs: [ctx.items] };
  },
});

export const scheduleTrigger = defineNode({
  ...triggerBase,
  type: "trigger.schedule",
  version: 1,
  name: "Schedule",
  description: "Run on a schedule (cron) in any timezone",
  icon: "Clock",
  color: "#f59e0b",
  trigger: "schedule",
  fields: [
    {
      name: "preset",
      label: "Frequency",
      type: "select",
      default: "daily",
      options: [
        { label: "Every minute", value: "everyMinute" },
        { label: "Hourly", value: "hourly" },
        { label: "Daily", value: "daily" },
        { label: "Weekly", value: "weekly" },
        { label: "Monthly", value: "monthly" },
        { label: "Custom cron", value: "cron" },
      ],
    },
    { name: "hour", label: "Hour (0-23)", type: "number", default: 8, showIf: { preset: ["daily", "weekly", "monthly"] } },
    { name: "minute", label: "Minute (0-59)", type: "number", default: 0, showIf: { preset: ["hourly", "daily", "weekly", "monthly"] } },
    { name: "weekday", label: "Weekday (0=Sun)", type: "number", default: 1, showIf: { preset: ["weekly"] } },
    { name: "dayOfMonth", label: "Day of month", type: "number", default: 1, showIf: { preset: ["monthly"] } },
    { name: "cron", label: "Cron expression", type: "cron", placeholder: "0 8 * * *", showIf: { preset: ["cron"] } },
    { name: "timezone", label: "Timezone", type: "timezone", default: "Asia/Colombo" },
    { name: "startAt", label: "Start date (optional)", type: "string", placeholder: "2026-01-01T00:00:00Z" },
    { name: "endAt", label: "End date (optional)", type: "string" },
  ],
  configSchema: cfg({
    preset: z.enum(["everyMinute", "hourly", "daily", "weekly", "monthly", "cron"]).default("daily"),
    hour: z.coerce.number().int().min(0).max(23).default(8),
    minute: z.coerce.number().int().min(0).max(59).default(0),
    weekday: z.coerce.number().int().min(0).max(6).default(1),
    dayOfMonth: z.coerce.number().int().min(1).max(31).default(1),
    cron: z.string().optional(),
    timezone: z.string().default("Asia/Colombo"),
    startAt: z.string().optional(),
    endAt: z.string().optional(),
    // AI-generated shorthand
  }),
  validate(c) {
    const issues = [];
    if (c.preset === "cron" && !c.cron) issues.push({ path: "cron", message: "Cron expression is required" });
    try {
      new Intl.DateTimeFormat("en", { timeZone: String(c.timezone ?? "Asia/Colombo") });
    } catch {
      issues.push({ path: "timezone", message: `Unknown timezone ${String(c.timezone)}` });
    }
    return { ok: issues.length === 0, issues };
  },
  async execute(ctx) {
    if (ctx.items.length && Object.keys(ctx.items[0].json).length) return { outputs: [ctx.items] };
    return { outputs: [[{ json: { timestamp: new Date().toISOString(), timezone: ctx.rawConfig.timezone ?? "Asia/Colombo" } }]] };
  },
});

/** Convert schedule config to a cron expression. */
export function scheduleToCron(c: Record<string, any>): string {
  if (typeof c.cron === "string" && c.cron.trim() && (c.preset === "cron" || !c.preset)) return c.cron.trim();
  const m = Number(c.minute ?? 0);
  const h = Number(c.hour ?? 8);
  switch (c.preset) {
    case "everyMinute":
      return "* * * * *";
    case "hourly":
      return `${m} * * * *`;
    case "weekly":
      return `${m} ${h} * * ${Number(c.weekday ?? 1)}`;
    case "monthly":
      return `${m} ${h} ${Number(c.dayOfMonth ?? 1)} * *`;
    case "daily":
    default:
      return `${m} ${h} * * *`;
  }
}

export const formTrigger = defineNode({
  ...triggerBase,
  type: "trigger.form",
  version: 1,
  name: "Form Submission",
  description: "Hosted form — each submission starts the workflow",
  icon: "FileInput",
  color: "#10b981",
  trigger: "form",
  fields: [
    { name: "title", label: "Form title", type: "string", required: true, default: "Contact us" },
    { name: "description", label: "Description", type: "text" },
    { name: "formFields", label: "Fields", type: "list", description: "Each field: label, name, type (text|email|number|textarea|select), required, options" },
    { name: "successMessage", label: "Success message", type: "string", default: "Thanks! Your response has been recorded." },
  ],
  configSchema: cfg({
    title: z.string().min(1).default("Form"),
    description: z.string().optional(),
    formFields: z
      .array(
        z.object({
          label: z.string().min(1),
          name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "letters, digits, underscore"),
          type: z.enum(["text", "email", "number", "textarea", "select"]).default("text"),
          required: z.boolean().default(false),
          options: z.array(z.string()).optional(),
        }),
      )
      .default([]),
    successMessage: z.string().optional(),
  }),
  async execute(ctx) {
    return { outputs: [ctx.items] };
  },
});

export const emailTrigger = defineNode({
  ...triggerBase,
  type: "trigger.email",
  version: 1,
  name: "Email Received (Inbound)",
  description: "Inbound email via provider webhook (Mailgun, SendGrid Inbound Parse, Postmark)",
  icon: "Mail",
  color: "#ec4899",
  trigger: "email",
  fields: [
    {
      name: "provider",
      label: "Inbound provider",
      type: "select",
      default: "generic",
      options: [
        { label: "Generic JSON", value: "generic" },
        { label: "Mailgun", value: "mailgun" },
        { label: "SendGrid Inbound Parse", value: "sendgrid" },
        { label: "Postmark", value: "postmark" },
      ],
    },
    { name: "secret", label: "Webhook secret (X-Webhook-Secret)", type: "string", expressions: false },
  ],
  configSchema: cfg({ provider: z.enum(["generic", "mailgun", "sendgrid", "postmark"]).default("generic"), secret: z.string().optional() }),
  docs: "Point your email provider's inbound webhook at this node's webhook URL. Payloads are normalised to { from, to, subject, text, html }.",
  async execute(ctx) {
    const items = ctx.items.map((it, i) => {
      const b = ((it.json.body as Record<string, any>) ?? it.json) as Record<string, any>;
      const norm = {
        from: b.from ?? b.From ?? b.sender ?? b.FromFull?.Email ?? null,
        to: b.to ?? b.To ?? b.recipient ?? null,
        subject: b.subject ?? b.Subject ?? null,
        text: b.text ?? b.TextBody ?? b["body-plain"] ?? b["stripped-text"] ?? null,
        html: b.html ?? b.HtmlBody ?? b["body-html"] ?? null,
        receivedAt: new Date().toISOString(),
        raw: b,
      };
      return { json: norm, pairedItem: i };
    });
    return { outputs: [items] };
  },
});

export const dbPollingTrigger = defineNode({
  ...triggerBase,
  type: "trigger.dbPolling",
  version: 1,
  name: "Database Polling",
  description: "Poll a table on a schedule and emit new rows (by increasing cursor column)",
  icon: "DatabaseZap",
  color: "#8b5cf6",
  trigger: "polling",
  fields: [
    credentialField(["databaseConnection"]),
    { name: "table", label: "Table", type: "string", required: true, expressions: false },
    { name: "cursorColumn", label: "Cursor column (increasing id or timestamp)", type: "string", required: true, default: "id", expressions: false },
    { name: "intervalMinutes", label: "Poll every (minutes)", type: "number", default: 5 },
    { name: "batchSize", label: "Max rows per poll", type: "number", default: 100 },
  ],
  configSchema: cfg({
    table: z.string().min(1),
    cursorColumn: z.string().min(1).default("id"),
    intervalMinutes: z.coerce.number().int().min(1).max(1440).default(5),
    batchSize: z.coerce.number().int().min(1).max(1000).default(100),
  }),
  async poll(ctx) {
    const c = ctx.config as { table: string; cursorColumn: string; batchSize: number };
    const conn = await ctx.getCredential<DbConnectionConfig>();
    const client = await connect(conn);
    try {
      const d = conn.dialect;
      const col = quoteIdent(d, c.cursorColumn);
      const last = ctx.staticData.cursor;
      const ph = d === "postgres" ? "$1" : d === "oracle" ? ":1" : "?";
      const limit = d === "oracle" ? `FETCH FIRST ${c.batchSize ?? 100} ROWS ONLY` : `LIMIT ${c.batchSize ?? 100}`;
      const sql =
        last === undefined
          ? `SELECT * FROM ${quoteIdent(d, c.table)} ORDER BY ${col} DESC ${limit}`
          : `SELECT * FROM ${quoteIdent(d, c.table)} WHERE ${col} > ${ph} ORDER BY ${col} ASC ${limit}`;
      const r = await client.query(sql, last === undefined ? [] : [last]);
      if (last === undefined) {
        // first run: set the cursor to the current max without emitting history
        const key = d === "oracle" ? c.cursorColumn.toUpperCase() : c.cursorColumn;
        ctx.staticData.cursor = r.rows[0]?.[key] ?? null;
        if (ctx.staticData.cursor === null) ctx.staticData.cursor = 0;
        return null;
      }
      if (!r.rows.length) return null;
      const key = d === "oracle" ? c.cursorColumn.toUpperCase() : c.cursorColumn;
      ctx.staticData.cursor = r.rows[r.rows.length - 1][key] as unknown;
      return toItems(r.rows);
    } finally {
      await client.close().catch(() => undefined);
    }
  },
  async execute(ctx) {
    return { outputs: [ctx.items] };
  },
});

export const triggerNodes = [manualTrigger, webhookTrigger, scheduleTrigger, formTrigger, emailTrigger, dbPollingTrigger];
