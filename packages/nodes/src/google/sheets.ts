import { z } from "zod";
import { defineNode, NodeOperationError, type ExecutionContext, type Item, type PollContext } from "@ominiflow/node-sdk";
import { cfg, credentialField, kvToObject } from "../util";
import { googleApi } from "./auth";

const BASE = "https://sheets.googleapis.com/v4/spreadsheets";
export const GOOGLE_CRED_TYPES = ["googleOAuth2", "googleServiceAccount"];
const googleCred = (label = "Google account") => credentialField(GOOGLE_CRED_TYPES, true, label);

/** Accepts a spreadsheet URL or a bare id. */
export function spreadsheetId(input: unknown): string {
  const s = String(input ?? "").trim();
  const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  const id = m ? m[1] : s;
  if (!/^[a-zA-Z0-9-_]{10,}$/.test(id)) throw new NodeOperationError("Enter a Google Sheets URL or spreadsheet ID");
  return id;
}

/** 'Sheet name'!A1 notation, quoting names with spaces or symbols. */
export const sheetRange = (sheet: string, a1?: string) => {
  const name = /^[A-Za-z0-9_]+$/.test(sheet) ? sheet : `'${sheet.replace(/'/g, "''")}'`;
  return a1 ? `${name}!${a1}` : name;
};

/** 0 → A, 25 → Z, 26 → AA */
export function columnLetter(index: number): string {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Rows → items using the header row. Adds row_number (1-based sheet row). */
export function rowsToItems(values: unknown[][], headerRow = 1): Item[] {
  const headers = (values[headerRow - 1] ?? []).map((h, i) => String(h ?? "").trim() || `column_${i + 1}`);
  const out: Item[] = [];
  for (let r = headerRow; r < values.length; r++) {
    const row = values[r] ?? [];
    if (row.every((c) => c === "" || c === null || c === undefined)) continue;
    const json: Record<string, unknown> = { row_number: r + 1 };
    headers.forEach((h, i) => (json[h] = row[i] ?? ""));
    out.push({ json });
  }
  return out;
}

const cellValue = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : v);

type SheetsCtx = Pick<ExecutionContext, "http" | "getCredential"> | PollContext;

async function readValues(ctx: SheetsCtx, id: string, range: string): Promise<unknown[][]> {
  const r = await googleApi<{ values?: unknown[][] }>(ctx, "sheets", `${BASE}/${id}/values/${encodeURIComponent(range)}`, { query: { valueRenderOption: "FORMATTED_VALUE" } });
  return r.data.values ?? [];
}

async function sheetIdByTitle(ctx: SheetsCtx, id: string, title: string): Promise<number> {
  const r = await googleApi<{ sheets: { properties: { sheetId: number; title: string } }[] }>(ctx, "sheets", `${BASE}/${id}`, { query: { fields: "sheets.properties" } });
  const s = r.data.sheets.find((x) => x.properties.title === title);
  if (!s) throw new NodeOperationError(`Sheet "${title}" not found in the spreadsheet`);
  return s.properties.sheetId;
}

const OPS = ["read", "lookup", "append", "update", "delete", "clear", "create"] as const;

export const googleSheets = defineNode({
  type: "google.sheets",
  version: 1,
  name: "Google Sheets",
  description: "Read, look up, append, update and delete rows in Google Sheets",
  category: "apps",
  icon: "Sheet",
  color: "#0f9d58",
  inputs: [{ name: "main" }],
  outputs: [{ name: "main" }],
  credentialTypes: GOOGLE_CRED_TYPES,
  fields: [
    googleCred(),
    {
      name: "operation",
      label: "Operation",
      type: "select",
      default: "read",
      options: [
        { label: "Read rows", value: "read" },
        { label: "Look up rows (column = value)", value: "lookup" },
        { label: "Append rows", value: "append" },
        { label: "Update row", value: "update" },
        { label: "Delete row", value: "delete" },
        { label: "Clear range", value: "clear" },
        { label: "Create spreadsheet", value: "create" },
      ],
    },
    { name: "spreadsheet", label: "Spreadsheet URL or ID", type: "string", required: true, placeholder: "https://docs.google.com/spreadsheets/d/…", showIf: { operation: ["read", "lookup", "append", "update", "delete", "clear"] } },
    { name: "sheet", label: "Sheet (tab) name", type: "string", default: "Sheet1", showIf: { operation: ["read", "lookup", "append", "update", "delete", "clear"] } },
    { name: "range", label: "Range (optional, A1 notation)", type: "string", placeholder: "A1:F500", showIf: { operation: ["read", "clear"] } },
    { name: "headerRow", label: "Header row number", type: "number", default: 1, showIf: { operation: ["read", "lookup", "append", "update"] } },
    { name: "lookupColumn", label: "Match column (header name)", type: "string", showIf: { operation: ["lookup", "update"] } },
    { name: "lookupValue", label: "Match value", type: "string", showIf: { operation: ["lookup", "update"] } },
    { name: "rowNumber", label: "Row number (alternative to matching)", type: "number", showIf: { operation: ["update", "delete"] } },
    { name: "columns", label: "Columns (header → value). Empty = map item fields by header name", type: "keyValue", showIf: { operation: ["append", "update"] } },
    { name: "createHeaders", label: "Write headers if the sheet is empty", type: "boolean", default: true, showIf: { operation: ["append"] } },
    { name: "returnFirstOnly", label: "Return only the first match", type: "boolean", default: false, showIf: { operation: ["lookup"] } },
    { name: "title", label: "Spreadsheet title", type: "string", default: "OminiFlow sheet", showIf: { operation: ["create"] } },
    { name: "sheetTitles", label: "Sheet names (comma-separated)", type: "string", default: "Sheet1", showIf: { operation: ["create"] } },
  ],
  configSchema: cfg({
    operation: z.enum(OPS).default("read"),
    spreadsheet: z.string().optional(),
    sheet: z.string().default("Sheet1"),
    range: z.string().optional(),
    headerRow: z.coerce.number().int().min(1).default(1),
    lookupColumn: z.string().optional(),
    lookupValue: z.unknown().optional(),
    rowNumber: z.unknown().optional(),
    columns: z.unknown().optional(),
    createHeaders: z.boolean().default(true),
    returnFirstOnly: z.boolean().default(false),
    title: z.string().optional(),
    sheetTitles: z.string().optional(),
  }),
  validate(c) {
    const op = (c.operation ?? "read") as string;
    const issues = [];
    if (op !== "create" && !c.spreadsheet) issues.push({ path: "spreadsheet", message: "Spreadsheet URL or ID is required" });
    if (op === "lookup" && !c.lookupColumn) issues.push({ path: "lookupColumn", message: "Match column is required" });
    if ((op === "update" || op === "delete") && !c.rowNumber && !c.lookupColumn) issues.push({ path: "rowNumber", message: "Set a row number or a match column" });
    return { ok: issues.length === 0, issues };
  },
  docs: "Share the spreadsheet with the connected Google account (or the service account's email). Row numbers are 1-based and include the header row.",
  async execute(ctx) {
    const op = String(ctx.rawConfig.operation ?? "read") as (typeof OPS)[number];
    const out: Item[] = [];

    if (op === "create") {
      for (let i = 0; i < Math.max(1, ctx.items.length); i++) {
        const titles = String(ctx.param("sheetTitles", i) ?? "Sheet1").split(",").map((s) => s.trim()).filter(Boolean);
        const r = await googleApi(ctx, "sheets", BASE, { method: "POST", body: { properties: { title: String(ctx.param("title", i) ?? "OminiFlow sheet") }, sheets: titles.map((t) => ({ properties: { title: t } })) } });
        out.push({ json: { spreadsheetId: r.data.spreadsheetId, url: r.data.spreadsheetUrl, title: r.data.properties?.title }, pairedItem: i });
      }
      return { outputs: [out] };
    }

    // Read-only operations run once with the first item's parameters.
    if (op === "read" || op === "lookup") {
      const id = spreadsheetId(ctx.param("spreadsheet", 0));
      const sheet = String(ctx.param("sheet", 0) || "Sheet1");
      const a1 = String(ctx.param("range", 0) ?? "");
      const headerRow = Number(ctx.param("headerRow", 0) ?? 1);
      if (op === "read" && a1) {
        const values = await readValues(ctx, id, sheetRange(sheet, a1));
        return { outputs: [rowsToItems(values, 1)] };
      }
      const rows = rowsToItems(await readValues(ctx, id, sheetRange(sheet)), headerRow);
      if (op === "read") return { outputs: [rows] };
      for (let i = 0; i < Math.max(1, ctx.items.length); i++) {
        const col = String(ctx.param("lookupColumn", i));
        const val = String(ctx.param("lookupValue", i) ?? "");
        const hits = rows.filter((r) => String(r.json[col] ?? "") === val);
        const sel = ctx.rawConfig.returnFirstOnly ? hits.slice(0, 1) : hits;
        sel.forEach((h) => out.push({ json: h.json, pairedItem: i }));
      }
      return { outputs: [out] };
    }

    const id = spreadsheetId(ctx.param("spreadsheet", 0));
    const sheet = String(ctx.param("sheet", 0) || "Sheet1");
    const headerRow = Number(ctx.param("headerRow", 0) ?? 1);

    if (op === "clear") {
      const a1 = String(ctx.param("range", 0) ?? "");
      const r = await googleApi(ctx, "sheets", `${BASE}/${id}/values/${encodeURIComponent(sheetRange(sheet, a1 || undefined))}:clear`, { method: "POST", body: {} });
      return { outputs: [[{ json: { cleared: r.data.clearedRange ?? sheetRange(sheet, a1) } }]] };
    }

    const values = await readValues(ctx, id, sheetRange(sheet));
    let headers = (values[headerRow - 1] ?? []).map((h) => String(h ?? "").trim());

    const rowFor = (i: number): Record<string, unknown> => {
      const mapped = kvToObject(ctx.param("columns", i));
      return Object.keys(mapped).length ? mapped : { ...ctx.items[i].json };
    };

    if (op === "append") {
      const objs = ctx.items.map((_, i) => rowFor(i));
      if (!headers.length) {
        if (!ctx.rawConfig.createHeaders && ctx.rawConfig.createHeaders !== undefined) throw new NodeOperationError(`Header row ${headerRow} is empty`);
        headers = [...new Set(objs.flatMap((o) => Object.keys(o)).filter((k) => k !== "row_number"))];
        await googleApi(ctx, "sheets", `${BASE}/${id}/values/${encodeURIComponent(sheetRange(sheet, `A${headerRow}`))}`, { method: "PUT", query: { valueInputOption: "RAW" }, body: { values: [headers] } });
      }
      const rows = objs.map((o) => headers.map((h) => cellValue(o[h])));
      const r = await googleApi(ctx, "sheets", `${BASE}/${id}/values/${encodeURIComponent(sheetRange(sheet, `A${headerRow}`))}:append`, {
        method: "POST",
        query: { valueInputOption: "USER_ENTERED", insertDataOption: "INSERT_ROWS" },
        body: { values: rows },
      });
      const updated = String(r.data.updates?.updatedRange ?? "");
      const start = Number(updated.match(/!A?[A-Z]*(\d+)/)?.[1] ?? 0);
      objs.forEach((o, i) => out.push({ json: { ...o, ...(start ? { row_number: start + i } : {}) }, pairedItem: i }));
      return { outputs: [out] };
    }

    const all = rowsToItems(values, headerRow);
    const findRows = (i: number): number[] => {
      const n = Number(ctx.param("rowNumber", i));
      if (n) return [n];
      const col = String(ctx.param("lookupColumn", i) ?? "");
      const val = String(ctx.param("lookupValue", i) ?? "");
      return all.filter((r) => String(r.json[col] ?? "") === val).map((r) => Number(r.json.row_number));
    };

    if (op === "update") {
      for (let i = 0; i < ctx.items.length; i++) {
        const rowsToUpdate = findRows(i);
        if (!rowsToUpdate.length) {
          out.push({ json: { updated: false, reason: "No matching row" }, pairedItem: i });
          continue;
        }
        const patch = rowFor(i);
        const unknown = Object.keys(patch).filter((k) => k !== "row_number" && !headers.includes(k));
        if (unknown.length && Object.keys(kvToObject(ctx.param("columns", i))).length) {
          throw new NodeOperationError(`Unknown column(s): ${unknown.join(", ")}. Headers are: ${headers.join(", ")}`);
        }
        for (const rowNum of rowsToUpdate) {
          const existing = (values[rowNum - 1] ?? []) as unknown[];
          const merged = headers.map((h, c) => (h in patch && h !== "row_number" ? cellValue(patch[h]) : existing[c] ?? ""));
          const range = sheetRange(sheet, `A${rowNum}:${columnLetter(Math.max(0, headers.length - 1))}${rowNum}`);
          await googleApi(ctx, "sheets", `${BASE}/${id}/values/${encodeURIComponent(range)}`, { method: "PUT", query: { valueInputOption: "USER_ENTERED" }, body: { values: [merged] } });
          out.push({ json: { row_number: rowNum, ...Object.fromEntries(headers.map((h, c) => [h, merged[c]])) }, pairedItem: i });
        }
      }
      return { outputs: [out] };
    }

    // delete — highest rows first so earlier deletions don't shift later ones
    const targets = [...new Set(ctx.items.flatMap((_, i) => findRows(i)))].sort((a, b) => b - a);
    if (targets.length) {
      const sid = await sheetIdByTitle(ctx, id, sheet);
      await googleApi(ctx, "sheets", `${BASE}/${id}:batchUpdate`, {
        method: "POST",
        body: { requests: targets.map((r) => ({ deleteDimension: { range: { sheetId: sid, dimension: "ROWS", startIndex: r - 1, endIndex: r } } })) },
      });
    }
    return { outputs: [[{ json: { deletedRows: targets } }]] };
  },
});

export const googleSheetsTrigger = defineNode({
  type: "google.sheetsTrigger",
  version: 1,
  name: "Google Sheets: New Row",
  description: "Start the workflow when rows are added to a sheet",
  category: "trigger",
  icon: "Sheet",
  color: "#0f9d58",
  trigger: "polling",
  inputs: [],
  outputs: [{ name: "main" }],
  credentialTypes: GOOGLE_CRED_TYPES,
  fields: [
    googleCred(),
    { name: "spreadsheet", label: "Spreadsheet URL or ID", type: "string", required: true, expressions: false },
    { name: "sheet", label: "Sheet (tab) name", type: "string", default: "Sheet1", expressions: false },
    { name: "headerRow", label: "Header row number", type: "number", default: 1 },
    { name: "intervalMinutes", label: "Check every (minutes)", type: "number", default: 5 },
  ],
  configSchema: cfg({ spreadsheet: z.string().min(1), sheet: z.string().default("Sheet1"), headerRow: z.coerce.number().int().min(1).default(1), intervalMinutes: z.coerce.number().int().min(1).max(1440).default(5) }),
  docs: "The first check records the current last row; only rows added after activation start the workflow.",
  async poll(ctx) {
    const c = ctx.config as { spreadsheet: string; sheet?: string; headerRow?: number };
    const id = spreadsheetId(c.spreadsheet);
    const rows = rowsToItems(await readValues(ctx, id, sheetRange(c.sheet || "Sheet1")), Number(c.headerRow ?? 1));
    const last = rows.reduce((m, r) => Math.max(m, Number(r.json.row_number)), 0);
    if (ctx.staticData.lastRow === undefined) {
      ctx.staticData.lastRow = last;
      return null;
    }
    const prev = Number(ctx.staticData.lastRow);
    ctx.staticData.lastRow = Math.max(prev, last);
    const fresh = rows.filter((r) => Number(r.json.row_number) > prev);
    return fresh.length ? fresh : null;
  },
  async execute(ctx) {
    return { outputs: [ctx.items] };
  },
});
