import { z } from "zod";
import { defineNode, NodeOperationError, type Item } from "@ominiflow/node-sdk";
import { cfg, credentialField } from "../util";
import { googleApi } from "./auth";
import { GOOGLE_CRED_TYPES } from "./sheets";

const API = "https://www.googleapis.com/calendar/v3/calendars";
const OPS = ["create", "list", "update", "delete"] as const;

/** Accepts "2026-12-10T09:00", a full ISO date-time, or an all-day "2026-12-10". */
export function eventTime(value: unknown, timeZone: string) {
  const s = String(value ?? "").trim();
  if (!s) throw new NodeOperationError("Start and end times are required");
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { date: s };
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) return { dateTime: s.length === 16 ? `${s}:00` : s, timeZone };
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new NodeOperationError(`Invalid date/time "${s}"`);
  return { dateTime: d.toISOString(), timeZone };
}

export const googleCalendar = defineNode({
  type: "google.calendar",
  version: 1,
  name: "Google Calendar",
  description: "Create, list, update and delete calendar events",
  category: "apps",
  icon: "CalendarDays",
  color: "#1a73e8",
  inputs: [{ name: "main" }],
  outputs: [{ name: "main" }],
  credentialTypes: GOOGLE_CRED_TYPES,
  fields: [
    credentialField(GOOGLE_CRED_TYPES, true, "Google account"),
    { name: "operation", label: "Operation", type: "select", default: "create", options: [{ label: "Create event", value: "create" }, { label: "List events", value: "list" }, { label: "Update event", value: "update" }, { label: "Delete event", value: "delete" }] },
    { name: "calendarId", label: "Calendar ID", type: "string", default: "primary" },
    { name: "eventId", label: "Event ID", type: "string", default: "{{ $json.id }}", showIf: { operation: ["update", "delete"] } },
    { name: "summary", label: "Title", type: "string", showIf: { operation: ["create", "update"] } },
    { name: "start", label: "Start (2026-12-10T09:00 or 2026-12-10 for all-day)", type: "string", showIf: { operation: ["create", "update"] } },
    { name: "end", label: "End", type: "string", showIf: { operation: ["create", "update"] } },
    { name: "timezone", label: "Timezone", type: "timezone", default: "Asia/Colombo", showIf: { operation: ["create", "update", "list"] } },
    { name: "description", label: "Description", type: "text", showIf: { operation: ["create", "update"] } },
    { name: "location", label: "Location", type: "string", showIf: { operation: ["create", "update"] } },
    { name: "attendees", label: "Attendee emails (comma-separated)", type: "string", showIf: { operation: ["create", "update"] } },
    { name: "meet", label: "Add Google Meet link", type: "boolean", default: false, showIf: { operation: ["create"] } },
    { name: "notify", label: "Email attendees", type: "boolean", default: true, showIf: { operation: ["create", "update", "delete"] } },
    { name: "timeMin", label: "From", type: "string", default: "{{ $now }}", showIf: { operation: ["list"] } },
    { name: "timeMax", label: "To", type: "string", default: "{{ addDays($now, 7) }}", showIf: { operation: ["list"] } },
    { name: "search", label: "Text search (optional)", type: "string", showIf: { operation: ["list"] } },
    { name: "limit", label: "Max events", type: "number", default: 50, showIf: { operation: ["list"] } },
  ],
  configSchema: cfg({
    operation: z.enum(OPS).default("create"),
    calendarId: z.string().default("primary"),
    eventId: z.string().optional(),
    summary: z.string().optional(),
    start: z.string().optional(),
    end: z.string().optional(),
    timezone: z.string().default("Asia/Colombo"),
    description: z.string().optional(),
    location: z.string().optional(),
    attendees: z.string().optional(),
    meet: z.boolean().default(false),
    notify: z.boolean().default(true),
    timeMin: z.string().optional(),
    timeMax: z.string().optional(),
    search: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(2500).default(50),
  }),
  async execute(ctx) {
    const op = String(ctx.rawConfig.operation ?? "create") as (typeof OPS)[number];
    const out: Item[] = [];
    const cal = (i: number) => `${API}/${encodeURIComponent(String(ctx.param("calendarId", i) || "primary"))}/events`;
    const tz = (i: number) => String(ctx.param("timezone", i) || "Asia/Colombo");
    const sendUpdates = ctx.rawConfig.notify === false ? "none" : "all";

    if (op === "list") {
      const r = await googleApi(ctx, "calendar", cal(0), {
        query: {
          timeMin: new Date(String(ctx.param("timeMin", 0) || new Date().toISOString())).toISOString(),
          timeMax: ctx.param("timeMax", 0) ? new Date(String(ctx.param("timeMax", 0))).toISOString() : undefined,
          q: ctx.param<string>("search", 0) || undefined,
          singleEvents: true,
          orderBy: "startTime",
          maxResults: Number(ctx.rawConfig.limit ?? 50),
          timeZone: tz(0),
        },
      });
      for (const e of r.data.items ?? []) out.push({ json: e });
      return { outputs: [out] };
    }

    for (let i = 0; i < ctx.items.length; i++) {
      if (op === "delete") {
        const id = String(ctx.param("eventId", i) ?? "");
        await googleApi(ctx, "calendar", `${cal(i)}/${encodeURIComponent(id)}`, { method: "DELETE", query: { sendUpdates } });
        out.push({ json: { id, deleted: true }, pairedItem: i });
        continue;
      }
      const body: Record<string, unknown> = {};
      const set = (k: string, v: unknown) => {
        if (v !== undefined && v !== null && v !== "") body[k] = v;
      };
      set("summary", ctx.param("summary", i));
      set("description", ctx.param("description", i));
      set("location", ctx.param("location", i));
      if (ctx.param("start", i)) body.start = eventTime(ctx.param("start", i), tz(i));
      if (ctx.param("end", i)) body.end = eventTime(ctx.param("end", i), tz(i));
      const att = String(ctx.param("attendees", i) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      if (att.length) body.attendees = att.map((email) => ({ email }));
      if (op === "create") {
        if (!body.start || !body.end) throw new NodeOperationError("Start and end are required to create an event");
        if (ctx.rawConfig.meet) body.conferenceData = { createRequest: { requestId: `omni-${Date.now()}-${i}`, conferenceSolutionKey: { type: "hangoutsMeet" } } };
        const r = await googleApi(ctx, "calendar", cal(i), { method: "POST", query: { sendUpdates, conferenceDataVersion: ctx.rawConfig.meet ? 1 : undefined }, body });
        out.push({ json: r.data, pairedItem: i });
      } else {
        const id = String(ctx.param("eventId", i) ?? "");
        const r = await googleApi(ctx, "calendar", `${cal(i)}/${encodeURIComponent(id)}`, { method: "PATCH", query: { sendUpdates }, body });
        out.push({ json: r.data, pairedItem: i });
      }
    }
    return { outputs: [out] };
  },
});
