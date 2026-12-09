"use client";
import type { Edge } from "@xyflow/react";

/** n8n-style field mapping helpers: schemas from sample items, expression paths, and the "insert into focused field" bridge. */

export type FieldType = "string" | "number" | "boolean" | "object" | "array" | "null";
export interface SchemaField {
  key: string;
  /** path suffix relative to the item, e.g. `.customer.name`, `["first name"]`, `.items[0].sku` */
  path: string;
  type: FieldType;
  sample?: string;
  children?: SchemaField[];
}

const IDENT = /^[A-Za-z_$][\w$]*$/;
export const pathSegment = (key: string) => (IDENT.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`);

export function typeOf(v: unknown): FieldType {
  if (v === null || v === undefined) return "null";
  if (Array.isArray(v)) return "array";
  const t = typeof v;
  return t === "string" || t === "number" || t === "boolean" ? t : t === "object" ? "object" : "string";
}

const sampleOf = (v: unknown): string | undefined => {
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") {
    const cut = /… \[([^\]]+) not stored\]$/.exec(v);
    if (cut) return `[${cut[1]} — not stored, only available while the workflow runs]`;
    return v.length > 60 ? `${v.slice(0, 60)}…` : v;
  }
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.every((x) => typeof x !== "object") ? v.slice(0, 5).join(", ") + (v.length > 5 ? "…" : "") : `${v.length} item${v.length === 1 ? "" : "s"}`;
  return undefined;
};

/** Schema of the fields across items (first non-null value wins for type/sample). */
export function buildSchema(items: unknown[], prefix = "", depth = 0): SchemaField[] {
  if (depth > 5) return [];
  const objs = items.filter((x) => x && typeof x === "object" && !Array.isArray(x)).slice(0, 25) as Record<string, unknown>[];
  const keys: string[] = [];
  for (const o of objs) for (const k of Object.keys(o)) if (k !== "__truncated" && !keys.includes(k) && keys.length < 150) keys.push(k);
  return keys.map((key) => {
    const values = objs.map((o) => o[key]).filter((v) => v !== undefined);
    const v = values.find((x) => x !== null) ?? values[0];
    const path = `${prefix}${pathSegment(key)}`;
    const type = typeOf(v);
    const f: SchemaField = { key, path, type, sample: sampleOf(v) };
    if (type === "object") f.children = buildSchema(values.filter((x) => x && typeof x === "object"), path, depth + 1);
    if (type === "array") {
      const elems = (v as unknown[]).slice(0, 25);
      if (elems.some((x) => x && typeof x === "object" && !Array.isArray(x))) f.children = buildSchema(elems, `${path}[0]`, depth + 1);
    }
    return f;
  });
}

export const nodeBase = (name: string) => `$node[${JSON.stringify(name)}].json`;
export const token = (expr: string) => `{{ ${expr} }}`;

/** All upstream nodes, nearest first. */
export function ancestorsOf(nodeId: string, edges: Edge[]): { id: string; depth: number; sourceHandle?: string | null; direct: boolean }[] {
  const out: { id: string; depth: number; sourceHandle?: string | null; direct: boolean }[] = [];
  const seen = new Set([nodeId]);
  let frontier = [nodeId];
  for (let depth = 1; frontier.length && depth < 50; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const e of edges) {
        if (e.target !== id || seen.has(e.source)) continue;
        seen.add(e.source);
        next.push(e.source);
        out.push({ id: e.source, depth, sourceHandle: e.sourceHandle, direct: depth === 1 });
      }
    }
    frontier = next;
  }
  return out;
}

/** The parent whose items arrive as `$json` (single main input). */
export function primaryParent(nodeId: string, edges: Edge[]): { id: string; port: number } | null {
  const incoming = edges.filter((e) => e.target === nodeId && (e.targetHandle ?? "in-0") === "in-0");
  if (incoming.length !== 1) return null;
  const port = Number(String(incoming[0].sourceHandle ?? "out-0").replace("out-", "")) || 0;
  return { id: incoming[0].source, port };
}

// ---- "insert into the field I was editing" bridge (click-to-map) ----
type Target = { id: string; insert: (text: string) => void };
let active: Target | null = null;
export const setActiveTarget = (t: Target) => void (active = t);
export const clearActiveTarget = (id: string) => void (active?.id === id && (active = null));
export const activeTarget = () => active;
export const DRAG_MIME = "application/x-omni-expression";

/** Items stored before shape-preserving truncation: only `{__truncated, bytes, preview}` survived. */
export const isLegacyStub = (items: unknown[]) =>
  items.length > 0 && items.every((x) => x && typeof x === "object" && (x as any).__truncated && "preview" in (x as object) && "bytes" in (x as object));
