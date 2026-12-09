"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Braces, Plus } from "lucide-react";
import { evaluateExpression, HELPER_NAMES, looksLikeJsonTemplate, resolveJsonTemplate, resolveTemplate } from "@ominiflow/workflow-engine/src/expression";
import { jsonErrorHint } from "@ominiflow/workflow-engine/src/expression";
import { Input, Textarea } from "@/components/ui/input";
import { Dropdown, DropdownContent, DropdownItem, DropdownLabel, DropdownSeparator, DropdownTrigger } from "@/components/ui/dropdown";
import { asPorts } from "@/lib/client/ports";
import { cn } from "@/lib/utils";
import { clearActiveTarget, DRAG_MIME, pathSegment, primaryParent, setActiveTarget, typeOf } from "./mapping";
import { useEditor } from "./store";
import type { FlowNode } from "./types";

function flatKeys(obj: unknown, prefix: string, depth = 0, out: string[] = []): string[] {
  if (!obj || typeof obj !== "object" || Array.isArray(obj) || depth > 2) return out;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const p = `${prefix}${pathSegment(k)}`;
    out.push(p);
    if (v && typeof v === "object" && !Array.isArray(v)) flatKeys(v, p, depth + 1, out);
    if (out.length > 60) break;
  }
  return out;
}

/**
 * Expression scope built from the last test run, used to preview {{ }} values and to autocomplete.
 * If this node hasn't run yet, `$json` is the first item its parent produced (like n8n).
 */
export function usePreviewScope(nodeId: string) {
  const run = useEditor((s) => s.run.data);
  const nodes = useEditor((s) => s.nodes);
  const edges = useEditor((s) => s.edges);
  const workflowId = useEditor((s) => s.workflowId);
  const name = useEditor((s) => s.name);
  return useMemo(() => {
    let inputItems = asPorts(run[nodeId]?.input)[0] ?? [];
    if (!inputItems.length) {
      const parent = primaryParent(nodeId, edges);
      if (parent) inputItems = asPorts(run[parent.id]?.output)[parent.port] ?? [];
    }
    const input = (inputItems[0] ?? null) as Record<string, unknown> | null;
    const refs: Record<string, unknown> = {};
    for (const n of nodes) {
      if (n.type !== "omni") continue;
      const out = asPorts(run[n.id]?.output).find((p) => p.length) as Record<string, unknown>[] | undefined;
      if (out) refs[(n as FlowNode).data.name] = { json: out[0] ?? {}, items: out };
    }
    const now = new Date();
    return {
      hasData: Boolean(input) || Object.keys(refs).length > 0,
      inputSample: input,
      refs,
      scope: {
        $json: input ?? {},
        $item: { json: input ?? {} },
        $itemIndex: 0,
        $input: { item: input ?? {}, count: inputItems.length || 1 },
        $items: inputItems,
        $node: refs,
        $workflow: { id: workflowId, name },
        $execution: { id: "preview", mode: "manual", isTest: true },
        $vars: (useEditor.getState().settings.variables as Record<string, string>) ?? {},
        $trigger: {},
        $now: now.toISOString(),
        $today: now.toISOString().slice(0, 10),
      } as Record<string, unknown>,
    };
  }, [run, nodes, edges, nodeId, workflowId, name]);
}

// ---------- autocomplete ----------
interface Suggestion { label: string; insert: string; detail?: string; replaceFrom: number }
const ROOTS: [string, string][] = [["$json", "current item"], ["$node", "other nodes' output"], ["$vars", "workflow variables"], ["$now", "ISO timestamp"], ["$today", "YYYY-MM-DD"], ["$itemIndex", "item number (0-based)"], ["$items", "all input items"], ["$input", "input info"], ["$workflow", "id, name"], ["$execution", "id, mode"], ["$trigger", "trigger payload"]];
const PATH_RE = /(\$json|\$node\[(?:"[^"]*"|'[^']*')\]\.json|\$vars|\$workflow|\$execution|\$trigger|\$input|\$items)((?:\.[A-Za-z_$][\w$]*|\[\d+\]|\[(?:"[^"]*"|'[^']*')\])*)\.([A-Za-z_$][\w$]*)?$/;

function describe(v: unknown): string {
  const t = typeOf(v);
  if (t === "string") return `"${String(v).slice(0, 40)}"`;
  if (t === "array") return `array(${(v as unknown[]).length})`;
  if (t === "object") return "object";
  return String(v);
}

export function suggestionsAt(text: string, caret: number, scope: Record<string, unknown>, nodeNames: string[]): Suggestion[] {
  const before = text.slice(0, caret);
  const open = before.lastIndexOf("{{");
  if (open < 0 || before.lastIndexOf("}}") > open) return [];
  const inside = before.slice(open + 2);
  // $node["…  → node names
  const nm = /\$node\[(["'])([^"']*)$/.exec(inside);
  if (nm) {
    const q = nm[2].toLowerCase();
    return nodeNames.filter((n) => n.toLowerCase().includes(q)).slice(0, 12).map((n) => ({ label: n, insert: `${n}${nm[1]}].json`, detail: "node", replaceFrom: caret - nm[2].length }));
  }
  // something.path.partial → keys of the object at that path
  const pm = PATH_RE.exec(inside);
  if (pm) {
    const partial = pm[3] ?? "";
    let base: unknown;
    try { base = evaluateExpression(`${pm[1]}${pm[2]}`, scope); } catch { return []; }
    const dotAt = caret - partial.length - 1; // index of the "."
    if (Array.isArray(base)) {
      return base.length ? [{ label: "[0]", insert: "[0]", detail: `first of ${base.length}`, replaceFrom: dotAt }, { label: "length", insert: ".length", detail: String(base.length), replaceFrom: dotAt }] : [];
    }
    if (!base || typeof base !== "object") return [];
    return Object.entries(base as Record<string, unknown>)
      .filter(([k]) => k.toLowerCase().startsWith(partial.toLowerCase()))
      .slice(0, 30)
      .map(([k, v]) => ({ label: k, insert: pathSegment(k), detail: describe(v), replaceFrom: dotAt }));
  }
  // bare "$js…" → roots
  const rm = /(^|[^\w$.\]"'])(\$[\w]*)$/.exec(inside);
  if (rm) {
    const q = rm[2];
    return ROOTS.filter(([r]) => r.startsWith(q) && r !== q).map(([r, d]) => ({ label: r, insert: r, detail: d, replaceFrom: caret - q.length }));
  }
  return [];
}

type Result = { ok: boolean; text: string; warn?: boolean } | null;

export function ExpressionInput({ nodeId, value, onChange, multiline, placeholder, mono, allowExpressions = true, json = false }: {
  nodeId: string;
  value: string;
  onChange: (v: string) => void;
  multiline?: boolean;
  placeholder?: string;
  mono?: boolean;
  allowExpressions?: boolean;
  /** JSON parameter: `{{ }}` values are inserted JSON-aware and the result must parse. */
  json?: boolean;
}) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const id = useId();
  const preview = usePreviewScope(nodeId);
  const nodeNames = useEditor(useShallow((s) => s.nodes.filter((n) => n.type === "omni" && n.id !== nodeId).map((n) => (n as FlowNode).data.name)));
  const [focused, setFocused] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [sugs, setSugs] = useState<Suggestion[]>([]);
  const [sel, setSel] = useState(0);
  const text = value ?? "";
  const isExpr = typeof text === "string" && text.includes("{{");

  // live preview / validation
  let result: Result = null;
  if (json && looksLikeJsonTemplate(text)) {
    try {
      const v = isExpr ? resolveJsonTemplate(text, preview.scope) : JSON.parse(text);
      result = { ok: true, text: JSON.stringify(v, null, 2) };
    } catch (e) {
      result = { ok: false, text: e instanceof SyntaxError ? `Invalid JSON: ${jsonErrorHint(text, e)}` : (e as Error).message };
    }
  } else if (isExpr) {
    try {
      const v = resolveTemplate(text, preview.scope);
      if (v === undefined && preview.hasData) result = { ok: true, warn: true, text: "undefined — there is no field at this path in the input data" };
      else result = { ok: true, text: typeof v === "string" ? v : JSON.stringify(v, null, json ? 2 : 0) ?? "undefined" };
    } catch (e) {
      result = { ok: false, text: (e as Error).message };
    }
  }
  const unfinished = result && !result.ok && /Missing closing|Unexpected end|Unexpected token|Expected/.test(result.text);

  const insertAt = (start: number, end: number, str: string) => {
    const el = ref.current;
    const next = `${text.slice(0, start)}${str}${text.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(start + str.length, start + str.length);
      refreshSuggestions(next, start + str.length);
    });
  };
  const insert = (str: string) => {
    const el = ref.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    insertAt(start, end, str);
  };
  const insertRef = useRef(insert);
  insertRef.current = insert;
  useEffect(() => () => clearActiveTarget(id), [id]);

  const refreshSuggestions = (t: string, caret: number) => {
    if (!allowExpressions) return;
    const s = suggestionsAt(t, caret, preview.scope, nodeNames);
    setSugs(s);
    setSel(0);
  };
  const accept = (s: Suggestion) => {
    const caret = ref.current?.selectionStart ?? text.length;
    insertAt(s.replaceFrom, caret, s.insert);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!sugs.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((i) => (i + 1) % sugs.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((i) => (i - 1 + sugs.length) % sugs.length); }
    else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); accept(sugs[sel]); }
    else if (e.key === "Escape") { e.preventDefault(); setSugs([]); }
  };

  const common = {
    ref,
    value: text,
    placeholder,
    "data-expression-input": "",
    onFocus: () => {
      setFocused(true);
      if (allowExpressions) setActiveTarget({ id, insert: (s: string) => insertRef.current(s) });
    },
    onBlur: () => { setFocused(false); setTimeout(() => setSugs([]), 120); },
    onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => {
      onChange(e.target.value);
      refreshSuggestions(e.target.value, e.target.selectionStart ?? e.target.value.length);
    },
    onKeyDown,
    onClick: (e: React.MouseEvent<HTMLInputElement & HTMLTextAreaElement>) => refreshSuggestions(text, e.currentTarget.selectionStart ?? text.length),
    onDragOver: (e: React.DragEvent) => { if (!allowExpressions) { e.preventDefault(); e.dataTransfer.dropEffect = "none"; } else if (e.dataTransfer.types.includes(DRAG_MIME)) setDragOver(true); },
    onDragLeave: () => setDragOver(false),
    onDrop: (e: React.DragEvent) => {
      setDragOver(false);
      const dropped = e.dataTransfer.getData(DRAG_MIME);
      if (!allowExpressions) { e.preventDefault(); return; }
      if (!dropped) return; // ordinary text drag: browser default
      e.preventDefault();
      const el = ref.current;
      // caret under the pointer when the browser can tell us, else the current cursor, else the end
      let pos: number | null = null;
      const cp = (document as any).caretPositionFromPoint?.(e.clientX, e.clientY);
      if (cp && (cp.offsetNode === el || el?.contains(cp.offsetNode))) pos = cp.offset;
      if (pos === null || pos > text.length) pos = el && document.activeElement === el ? el.selectionStart ?? text.length : text.length;
      insertAt(pos, pos, dropped);
    },
  };

  const jsonKeys = preview.inputSample ? flatKeys(preview.inputSample, "$json") : [];
  const nodeKeys = Object.entries(preview.refs).flatMap(([n, r]) => flatKeys((r as any).json, `$node[${JSON.stringify(n)}].json`).slice(0, 8));
  const cls = cn(isExpr && "border-violet-400/60 bg-violet-50/40 dark:bg-violet-500/5", (mono || isExpr) && "font-mono text-xs", dragOver && "ring-2 ring-primary ring-offset-1");
  const showPreview = result && (focused || !result.ok || result.warn);
  return (
    <div className="space-y-1">
      <div className="relative">
        {multiline ? <Textarea {...common} className={cn("min-h-[72px] pr-9", cls)} /> : <Input {...common} className={cn("pr-9", cls)} />}
        {allowExpressions && (
          <Dropdown>
            <DropdownTrigger className="absolute right-1.5 top-1.5 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-violet-600" title="Insert expression">
              <Braces className="h-4 w-4" />
            </DropdownTrigger>
            <DropdownContent className="max-h-80 w-72 overflow-y-auto">
              <DropdownLabel>Current item</DropdownLabel>
              {jsonKeys.length ? jsonKeys.slice(0, 25).map((k) => <DropdownItem key={k} onSelect={() => insert(`{{ ${k} }}`)}><code className="text-xs">{k}</code></DropdownItem>) : <DropdownItem onSelect={() => insert("{{ $json. }}")}><code className="text-xs">$json.field</code><span className="ml-auto text-[10px] text-muted-foreground">run to see fields</span></DropdownItem>}
              {(nodeKeys.length > 0 || nodeNames.length > 0) && <><DropdownSeparator /><DropdownLabel>Other nodes</DropdownLabel></>}
              {nodeKeys.length ? nodeKeys.map((k) => <DropdownItem key={k} onSelect={() => insert(`{{ ${k} }}`)}><code className="truncate text-xs">{k}</code></DropdownItem>)
                : nodeNames.slice(0, 10).map((n) => <DropdownItem key={n} onSelect={() => insert(`{{ $node[${JSON.stringify(n)}].json }}`)}><code className="truncate text-xs">$node[&quot;{n}&quot;].json</code></DropdownItem>)}
              <DropdownSeparator />
              <DropdownLabel>Workflow</DropdownLabel>
              {["$now", "$today", "$workflow.id", "$workflow.name", "$execution.id", "$vars.NAME", "$trigger", "$itemIndex"].map((k) => <DropdownItem key={k} onSelect={() => insert(`{{ ${k} }}`)}><code className="text-xs">{k}</code></DropdownItem>)}
              <DropdownSeparator />
              <DropdownLabel>Helpers</DropdownLabel>
              {HELPER_NAMES.map((h) => <DropdownItem key={h} onSelect={() => insert(`{{ ${h}() }}`)}><Plus className="h-3 w-3" /><code className="text-xs">{h}()</code></DropdownItem>)}
            </DropdownContent>
          </Dropdown>
        )}
        {focused && sugs.length > 0 && (
          <div role="listbox" data-testid="expr-suggestions" className="absolute left-0 right-0 top-full z-50 mt-1 max-h-56 overflow-y-auto rounded-lg border bg-popover p-1 shadow-lg">
            {sugs.map((s, i) => (
              <div key={`${s.label}-${i}`} role="option" aria-selected={i === sel} onMouseDown={(e) => { e.preventDefault(); accept(s); }} onMouseEnter={() => setSel(i)}
                className={cn("flex cursor-pointer items-center gap-2 rounded px-2 py-1 font-mono text-[11px]", i === sel && "bg-accent")}>
                <span className="font-medium">{s.label}</span>
                {s.detail && <span className="ml-auto truncate text-muted-foreground">{s.detail}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
      {showPreview && (
        <div data-testid="expr-preview" className={cn("scrollbar-thin max-h-40 overflow-auto whitespace-pre-wrap rounded-md px-2 py-1 font-mono text-[11px]",
          result!.ok ? (result!.warn ? "bg-amber-500/10 text-amber-700 dark:text-amber-400" : "bg-muted text-muted-foreground") : focused && unfinished ? "bg-muted text-muted-foreground" : "bg-destructive/10 text-destructive")}>
          {result!.ok
            ? (result!.warn ? result!.text : preview.hasData ? <>= {result!.text.slice(0, 2000) || "(empty)"}</> : <>Preview: execute the previous nodes to see real values. = {result!.text.slice(0, 200)}</>)
            : focused && unfinished ? <>Keep typing… ({result!.text})</> : result!.text}
        </div>
      )}
    </div>
  );
}
