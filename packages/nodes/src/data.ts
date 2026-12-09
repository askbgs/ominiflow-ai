import { z } from "zod";
import { XMLParser } from "fast-xml-parser";
import { defineNode, NodeOperationError, type Item } from "@ominiflow/node-sdk";
import { formatDate } from "@ominiflow/workflow-engine";
import { cfg, clone, coerce, deletePath, getPath, setPath } from "./util";

const main = [{ name: "main" }];

const fieldAssign = z.object({ name: z.string().min(1), value: z.unknown(), type: z.enum(["string", "number", "boolean", "json", "auto"]).default("auto") });

export const setNode = defineNode({
  type: "data.set",
  version: 1,
  name: "Set",
  description: "Set fields on each item (supports dot paths and expressions)",
  category: "data",
  icon: "PenLine",
  color: "#3b82f6",
  inputs: main,
  outputs: main,
  fields: [
    { name: "fields", label: "Fields to set", type: "fields", default: [] },
    { name: "keepOnlySet", label: "Keep only these fields", type: "boolean", default: false },
  ],
  configSchema: cfg({ fields: z.array(fieldAssign).default([]), keepOnlySet: z.boolean().default(false) }),
  async execute(ctx) {
    const out = ctx.items.map((it, i) => {
      const fields = ctx.param<z.infer<typeof fieldAssign>[]>("fields", i) ?? [];
      const json = ctx.rawConfig.keepOnlySet ? {} : clone(it.json);
      for (const f of fields) setPath(json, f.name, coerce(f.value, f.type === "auto" ? undefined : f.type));
      return { json, pairedItem: i };
    });
    return { outputs: [out] };
  },
});

const editOp = z.object({
  op: z.enum(["set", "rename", "remove", "copy"]),
  field: z.string().min(1),
  value: z.unknown().optional(),
  to: z.string().optional(),
  type: z.enum(["string", "number", "boolean", "json", "auto"]).default("auto"),
});

export const editFields = defineNode({
  type: "data.editFields",
  version: 1,
  name: "Edit Fields",
  description: "Set, rename, copy or remove fields in sequence",
  category: "data",
  icon: "ListChecks",
  color: "#3b82f6",
  inputs: main,
  outputs: main,
  fields: [{ name: "operations", label: "Operations", type: "list", description: "op: set | rename | copy | remove; field; value / to" }],
  configSchema: cfg({ operations: z.array(editOp).default([]) }),
  async execute(ctx) {
    return {
      outputs: [
        ctx.items.map((it, i) => {
          const json = clone(it.json);
          for (const o of ctx.param<z.infer<typeof editOp>[]>("operations", i) ?? []) {
            if (o.op === "set") setPath(json, o.field, coerce(o.value, o.type === "auto" ? undefined : o.type));
            else if (o.op === "remove") deletePath(json, o.field);
            else if (o.op === "rename" || o.op === "copy") {
              if (!o.to) throw new NodeOperationError(`"${o.op}" needs a target field`);
              setPath(json, o.to, getPath(json, o.field));
              if (o.op === "rename") deletePath(json, o.field);
            }
          }
          return { json, pairedItem: i };
        }),
      ],
    };
  },
});

export const jsonTransform = defineNode({
  type: "data.jsonTransform",
  version: 1,
  name: "JSON Transform",
  description: "Build a new JSON object per item from a template with expressions",
  category: "data",
  icon: "Braces",
  color: "#3b82f6",
  inputs: main,
  outputs: main,
  fields: [
    { name: "template", label: "Output template (JSON with {{ }} values)", type: "json", required: true, default: { id: "{{ $json.id }}" } },
    { name: "merge", label: "Merge into existing item", type: "boolean", default: false },
  ],
  configSchema: cfg({ template: z.unknown(), merge: z.boolean().default(false) }),
  async execute(ctx) {
    return {
      outputs: [
        ctx.items.map((it, i) => {
          // JSON text with {{ }} is filled in JSON-aware by the engine (strings quoted, objects kept)
          let v: unknown = ctx.param("template", i);
          if (typeof v === "string") {
            try {
              v = JSON.parse(v);
            } catch {
              /* keep string */
            }
          }
          const obj = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : { value: v };
          return { json: ctx.rawConfig.merge ? { ...it.json, ...obj } : obj, pairedItem: i };
        }),
      ],
    };
  },
});

const mapping = z.object({ from: z.string().min(1), to: z.string().min(1), default: z.unknown().optional(), type: z.enum(["string", "number", "boolean", "json", "auto"]).default("auto") });

export const dataMapping = defineNode({
  type: "data.mapping",
  version: 1,
  name: "Data Mapping",
  description: "Map source fields to a new structure (only mapped fields are kept)",
  category: "data",
  icon: "ArrowLeftRight",
  color: "#3b82f6",
  inputs: main,
  outputs: main,
  fields: [{ name: "mappings", label: "Mappings (from path → to path)", type: "list" }],
  configSchema: cfg({ mappings: z.array(mapping).default([]) }),
  async execute(ctx) {
    const maps = (ctx.rawConfig.mappings as z.infer<typeof mapping>[]) ?? [];
    return {
      outputs: [
        ctx.items.map((it, i) => {
          const json: Record<string, unknown> = {};
          for (const m of maps) {
            const v = getPath(it.json, m.from);
            setPath(json, m.to, coerce(v === undefined ? m.default : v, m.type === "auto" ? undefined : m.type));
          }
          return { json, pairedItem: i };
        }),
      ],
    };
  },
});

export const removeFields = defineNode({
  type: "data.removeFields",
  version: 1,
  name: "Remove Fields",
  description: "Delete fields from each item",
  category: "data",
  icon: "Eraser",
  color: "#3b82f6",
  inputs: main,
  outputs: main,
  fields: [{ name: "fields", label: "Fields (comma-separated paths)", type: "string", required: true, expressions: false }],
  configSchema: cfg({ fields: z.string().min(1) }),
  async execute(ctx) {
    const list = String(ctx.rawConfig.fields ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    return {
      outputs: [
        ctx.items.map((it, i) => {
          const json = clone(it.json);
          list.forEach((f) => deletePath(json, f));
          return { json, pairedItem: i };
        }),
      ],
    };
  },
});

export const aggregate = defineNode({
  type: "data.aggregate",
  version: 1,
  name: "Aggregate",
  description: "Combine items into one (list, sum, average, count…), optionally grouped",
  category: "data",
  icon: "Sigma",
  color: "#3b82f6",
  inputs: main,
  outputs: main,
  fields: [
    {
      name: "operation",
      label: "Operation",
      type: "select",
      default: "list",
      options: ["list", "listField", "count", "sum", "avg", "min", "max", "concat"].map((v) => ({ label: v, value: v })),
    },
    { name: "field", label: "Field", type: "string", showIf: { operation: ["listField", "sum", "avg", "min", "max", "concat"] }, expressions: false },
    { name: "groupBy", label: "Group by field (optional)", type: "string", expressions: false },
    { name: "outputField", label: "Output field", type: "string", default: "result", expressions: false },
    { name: "separator", label: "Separator", type: "string", default: ", ", showIf: { operation: ["concat"] } },
  ],
  configSchema: cfg({
    operation: z.enum(["list", "listField", "count", "sum", "avg", "min", "max", "concat"]).default("list"),
    field: z.string().optional(),
    groupBy: z.string().optional(),
    outputField: z.string().default("result"),
    separator: z.string().default(", "),
  }),
  async execute(ctx) {
    const c = ctx.rawConfig as Record<string, string>;
    const groups = new Map<string, Item[]>();
    for (const it of ctx.items) {
      const k = c.groupBy ? String(getPath(it.json, c.groupBy) ?? "") : "__all__";
      groups.set(k, [...(groups.get(k) ?? []), it]);
    }
    const out: Item[] = [];
    for (const [k, items] of groups) {
      const vals = items.map((i) => getPath(i.json, c.field ?? ""));
      const nums = vals.map(Number).filter((n) => !Number.isNaN(n));
      let r: unknown;
      switch (c.operation ?? "list") {
        case "list": r = items.map((i) => i.json); break;
        case "listField": r = vals; break;
        case "count": r = items.length; break;
        case "sum": r = nums.reduce((a, b) => a + b, 0); break;
        case "avg": r = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0; break;
        case "min": r = nums.length ? Math.min(...nums) : null; break;
        case "max": r = nums.length ? Math.max(...nums) : null; break;
        case "concat": r = vals.map((v) => String(v ?? "")).join(c.separator ?? ", "); break;
      }
      const json: Record<string, unknown> = { [c.outputField || "result"]: r };
      if (c.groupBy) json[c.groupBy] = k;
      out.push({ json });
    }
    return { outputs: [out] };
  },
});

export const parseJson = defineNode({
  type: "data.parseJson",
  version: 1,
  name: "Parse JSON",
  description: "Parse a JSON string field into an object",
  category: "data",
  icon: "FileJson",
  color: "#3b82f6",
  inputs: main,
  outputs: main,
  fields: [
    { name: "field", label: "Source field", type: "string", required: true, default: "body", expressions: false },
    { name: "target", label: "Target field (empty = replace item)", type: "string", expressions: false },
  ],
  configSchema: cfg({ field: z.string().min(1), target: z.string().optional() }),
  async execute(ctx) {
    const { field, target } = ctx.rawConfig as { field: string; target?: string };
    return {
      outputs: [
        ctx.items.map((it, i) => {
          const raw = getPath(it.json, field);
          let parsed: unknown;
          try {
            parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
          } catch (e) {
            throw new NodeOperationError(`Item ${i}: field "${field}" is not valid JSON — ${(e as Error).message}`);
          }
          if (!target) return { json: parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : { data: parsed }, pairedItem: i };
          const json = clone(it.json);
          setPath(json, target, parsed);
          return { json, pairedItem: i };
        }),
      ],
    };
  },
});

export const xmlParser = defineNode({
  type: "data.xml",
  version: 1,
  name: "XML Parser",
  description: "Parse XML (e.g. RSS feeds) into JSON",
  category: "data",
  icon: "Code",
  color: "#3b82f6",
  inputs: main,
  outputs: main,
  fields: [
    { name: "field", label: "XML field", type: "string", required: true, default: "body", expressions: false },
    { name: "target", label: "Target field", type: "string", default: "data", expressions: false },
  ],
  configSchema: cfg({ field: z.string().min(1), target: z.string().default("data") }),
  async execute(ctx) {
    const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", processEntities: true, htmlEntities: true });
    const { field, target } = ctx.rawConfig as { field: string; target: string };
    return {
      outputs: [
        ctx.items.map((it, i) => {
          const raw = getPath(it.json, field);
          if (typeof raw !== "string") throw new NodeOperationError(`Item ${i}: field "${field}" is not a string`);
          const json = clone(it.json);
          setPath(json, target || "data", parser.parse(raw));
          return { json, pairedItem: i };
        }),
      ],
    };
  },
});

export function parseCsv(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delimiter) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

export const csvParser = defineNode({
  type: "data.csv",
  version: 1,
  name: "CSV Parser",
  description: "Parse CSV text into one item per row",
  category: "data",
  icon: "Sheet",
  color: "#3b82f6",
  inputs: main,
  outputs: main,
  fields: [
    { name: "field", label: "CSV field", type: "string", required: true, default: "body", expressions: false },
    { name: "delimiter", label: "Delimiter", type: "string", default: ",", expressions: false },
    { name: "header", label: "First row is header", type: "boolean", default: true },
  ],
  configSchema: cfg({ field: z.string().min(1), delimiter: z.string().min(1).max(1).default(","), header: z.boolean().default(true) }),
  async execute(ctx) {
    const { field, delimiter, header } = ctx.rawConfig as { field: string; delimiter?: string; header?: boolean };
    const out: Item[] = [];
    ctx.items.forEach((it, i) => {
      const rows = parseCsv(String(getPath(it.json, field) ?? ""), delimiter || ",");
      if (header !== false) {
        const [h, ...rest] = rows;
        for (const r of rest) out.push({ json: Object.fromEntries((h ?? []).map((k, j) => [k.trim(), r[j] ?? ""])), pairedItem: i });
      } else for (const r of rows) out.push({ json: { row: r }, pairedItem: i });
    });
    return { outputs: [out] };
  },
});

export const dateTime = defineNode({
  type: "data.dateTime",
  version: 1,
  name: "Date & Time",
  description: "Format dates, add/subtract time, convert timezones",
  category: "data",
  icon: "CalendarClock",
  color: "#3b82f6",
  inputs: main,
  outputs: main,
  fields: [
    { name: "value", label: "Date value", type: "string", default: "{{ $now }}" },
    { name: "operation", label: "Operation", type: "select", default: "format", options: ["format", "add", "subtract"].map((v) => ({ label: v, value: v })) },
    { name: "amount", label: "Amount", type: "number", default: 1, showIf: { operation: ["add", "subtract"] } },
    { name: "unit", label: "Unit", type: "select", default: "days", options: ["minutes", "hours", "days"].map((v) => ({ label: v, value: v })), showIf: { operation: ["add", "subtract"] } },
    { name: "format", label: "Format", type: "string", default: "yyyy-MM-dd HH:mm", description: "Tokens: yyyy MM dd HH mm ss EEE, or ISO" },
    { name: "timezone", label: "Timezone", type: "timezone", default: "Asia/Colombo" },
    { name: "outputField", label: "Output field", type: "string", default: "formattedDate", expressions: false },
  ],
  configSchema: cfg({
    value: z.unknown(),
    operation: z.enum(["format", "add", "subtract"]).default("format"),
    amount: z.coerce.number().default(1),
    unit: z.enum(["minutes", "hours", "days"]).default("days"),
    format: z.string().default("yyyy-MM-dd HH:mm"),
    timezone: z.string().default("Asia/Colombo"),
    outputField: z.string().default("formattedDate"),
  }),
  async execute(ctx) {
    const mult = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as const;
    return {
      outputs: [
        ctx.items.map((it, i) => {
          const raw = ctx.param("value", i);
          let d = new Date(raw as string);
          if (Number.isNaN(d.getTime())) throw new NodeOperationError(`Item ${i}: invalid date "${String(raw)}"`);
          const op = String(ctx.rawConfig.operation ?? "format");
          if (op !== "format") {
            const delta = Number(ctx.param("amount", i) ?? 1) * mult[(ctx.rawConfig.unit as keyof typeof mult) ?? "days"];
            d = new Date(d.getTime() + (op === "add" ? delta : -delta));
          }
          const fmt = String(ctx.param("format", i) ?? "ISO");
          const out = fmt === "ISO" ? d.toISOString() : formatDate(d, fmt, String(ctx.rawConfig.timezone ?? "Asia/Colombo"));
          const json = clone(it.json);
          setPath(json, String(ctx.rawConfig.outputField ?? "formattedDate"), out);
          return { json, pairedItem: i };
        }),
      ],
    };
  },
});

export const dataNodes = [setNode, editFields, jsonTransform, dataMapping, removeFields, aggregate, parseJson, xmlParser, csvParser, dateTime];
