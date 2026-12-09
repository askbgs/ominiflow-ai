"use client";
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, GripVertical, Play, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NodeIcon } from "@/components/node-icon";
import { asPorts } from "@/lib/client/ports";
import { cn } from "@/lib/utils";
import { DataView } from "./data-view";
import { activeTarget, ancestorsOf, buildSchema, isLegacyStub, DRAG_MIME, nodeBase, primaryParent, token, type FieldType, type SchemaField } from "./mapping";
import { useEditor } from "./store";
import type { FlowNode } from "./types";

const TYPE_BADGE: Record<FieldType, { label: string; cls: string }> = {
  string: { label: "Aa", cls: "text-emerald-600 dark:text-emerald-400" },
  number: { label: "#", cls: "text-sky-600 dark:text-sky-400" },
  boolean: { label: "◐", cls: "text-amber-600 dark:text-amber-400" },
  object: { label: "{ }", cls: "text-violet-600 dark:text-violet-400" },
  array: { label: "[ ]", cls: "text-pink-600 dark:text-pink-400" },
  null: { label: "∅", cls: "text-muted-foreground" },
};

function insertExpression(expr: string) {
  const t = activeTarget();
  if (t) {
    t.insert(token(expr));
    return;
  }
  navigator.clipboard?.writeText(token(expr)).catch(() => undefined);
  toast.message("Copied — click into a parameter first to insert directly", { description: token(expr) });
}

function matches(f: SchemaField, q: string): boolean {
  return !q || f.key.toLowerCase().includes(q) || (f.children ?? []).some((c) => matches(c, q));
}

function FieldRow({ f, base, depth, q }: { f: SchemaField; base: string; depth: number; q: string }) {
  const [open, setOpen] = useState(depth < 1);
  if (!matches(f, q)) return null;
  const expr = `${base}${f.path}`;
  const kids = f.children?.length ? f.children : null;
  const b = TYPE_BADGE[f.type];
  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        draggable
        data-testid="schema-field"
        data-expr={expr}
        title={`Drag onto a parameter, or click to insert\n${token(expr)}`}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", token(expr));
          e.dataTransfer.setData(DRAG_MIME, token(expr));
          e.dataTransfer.effectAllowed = "copy";
        }}
        onClick={() => insertExpression(expr)}
        onKeyDown={(e) => e.key === "Enter" && insertExpression(expr)}
        className="group flex cursor-grab items-center gap-1.5 rounded-md py-1 pr-2 text-[12px] hover:bg-accent active:cursor-grabbing"
        style={{ paddingLeft: 4 + depth * 14 }}
      >
        {kids ? (
          <button type="button" aria-label={open ? "Collapse" : "Expand"} className="rounded p-0.5 text-muted-foreground hover:bg-background" onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
            {open || q ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          </button>
        ) : <GripVertical className="h-3 w-3 shrink-0 text-muted-foreground/40 group-hover:text-muted-foreground" />}
        <span className={cn("w-6 shrink-0 text-center font-mono text-[10px] font-semibold", b.cls)}>{b.label}</span>
        <span className="shrink-0 rounded bg-muted px-1.5 py-px font-medium">{f.key}</span>
        {f.sample !== undefined && <span className="min-w-0 truncate text-muted-foreground">{f.sample}</span>}
      </div>
      {kids && (open || q) && kids.map((c) => <FieldRow key={c.path} f={c} base={base} depth={depth + 1} q={q} />)}
    </div>
  );
}

function NodeSection({ id, name, type, items, base, isPrimary, defaultOpen, q }: { id: string; name: string; type: string; items: unknown[] | null; base: string; isPrimary: boolean; defaultOpen: boolean; q: string }) {
  const def = useEditor((s) => s.catalog.get(type));
  const [open, setOpen] = useState(defaultOpen);
  const [view, setView] = useState<"schema" | "json">("schema");
  const schema = useMemo(() => (items && !isLegacyStub(items) ? buildSchema(items) : []), [items]);
  return (
    <div className="rounded-lg border" data-testid={`mapper-node-${id}`}>
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-2 py-1.5 text-left">
        {open ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
        <NodeIcon name={def?.icon ?? "Box"} color={def?.color} size="sm" className="h-6 w-6" />
        <span className="min-w-0 flex-1 truncate text-xs font-semibold">{name}</span>
        {isPrimary && <span className="rounded bg-primary/10 px-1.5 text-[10px] font-medium text-primary">$json</span>}
        <span className="text-[10px] text-muted-foreground">{items ? `${items.length} item${items.length === 1 ? "" : "s"}` : "no data"}</span>
      </button>
      {open && (
        <div className="border-t px-1 py-1.5">
          {!items ? (
            <p className="px-2 py-1 text-[11px] text-muted-foreground">Not executed yet — execute the previous nodes to see its fields.</p>
          ) : (
            <>
              <div className="mb-1 flex gap-1 px-1 text-[10px]">
                {(["schema", "json"] as const).map((m) => <button key={m} type="button" onClick={() => setView(m)} className={cn("rounded px-1.5 py-0.5", view === m ? "bg-accent font-medium" : "text-muted-foreground")}>{m === "schema" ? "Schema" : "JSON"}</button>)}
                <code className="ml-auto truncate text-muted-foreground" title="Expression prefix for this node">{base}</code>
              </div>
              {isLegacyStub(items) && <p className="mx-1 mb-1 rounded-md bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-700 dark:text-amber-400">This output was too large and was saved only as a preview. Re-execute the previous nodes to see its fields (large values such as base64 are now shortened instead).</p>}
              {view === "json" ? <DataView items={items} /> : schema.length ? schema.map((f) => <FieldRow key={f.path} f={f} base={base} depth={0} q={q} />) : isLegacyStub(items) ? null : <p className="px-2 text-[11px] text-muted-foreground">Items have no fields.</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** n8n-style INPUT panel: every upstream node's fields, ready to drag or click into parameters. */
export function InputMapper({ nodeId, onExecutePrevious, className }: { nodeId: string; onExecutePrevious?: (untilNodeId: string) => void; className?: string }) {
  const edges = useEditor((s) => s.edges);
  const runData = useEditor((s) => s.run.data);
  const running = useEditor((s) => s.run.status === "RUNNING" || s.run.status === "QUEUED");
  const allNodes = useEditor((s) => s.nodes);
  const nodes = useMemo(() => allNodes.filter((n) => n.type === "omni").map((n) => ({ id: n.id, name: (n as FlowNode).data.name, type: (n as FlowNode).data.type })), [allNodes]);
  const [q, setQ] = useState("");
  const ancestors = useMemo(() => ancestorsOf(nodeId, edges), [nodeId, edges]);
  const primary = useMemo(() => primaryParent(nodeId, edges), [nodeId, edges]);
  if (!ancestors.length) {
    return <div className={cn("p-4 text-xs text-muted-foreground", className)}>This node has no input. Connect a node before it to map its fields here.</div>;
  }
  const sections = ancestors.map((a) => {
    const n = nodes.find((x) => x.id === a.id);
    const ports = asPorts(runData[a.id]?.output);
    const port = primary?.id === a.id ? primary.port : Math.max(0, ports.findIndex((p) => p.length));
    const items = ports.length ? ports[port] ?? ports.find((p) => p.length) ?? [] : null;
    return { ...a, name: n?.name ?? a.id, type: n?.type ?? "", items, isPrimary: primary?.id === a.id };
  });
  const anyData = sections.some((s) => s.items);
  const firstParent = sections.find((s) => s.direct)!;
  return (
    <div className={cn("flex h-full flex-col", className)} data-testid="input-mapper">
      <div className="flex items-center gap-2 border-b px-3 py-2.5">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Input</span>
        <div className="relative ml-auto w-40">
          <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search fields" className="h-7 pl-6 text-xs" />
        </div>
      </div>
      <div className="scrollbar-thin min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {!anyData && (
          <div className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
            <p className="mb-2">No input data yet. Execute the previous nodes to see their fields, then drag them into the parameters.</p>
            {onExecutePrevious && <Button size="sm" disabled={running} onClick={() => onExecutePrevious(firstParent.id)}><Play /> Execute previous nodes</Button>}
          </div>
        )}
        {anyData && <p className="px-1 text-[11px] text-muted-foreground">Drag a field onto a parameter, or click it to insert at the cursor.</p>}
        {sections.map((s, i) => (
          <NodeSection key={s.id} id={s.id} name={s.name} type={s.type} items={s.items} isPrimary={s.isPrimary} base={s.isPrimary ? "$json" : nodeBase(s.name)} defaultOpen={i === 0 || s.isPrimary} q={q.trim().toLowerCase()} />
        ))}
        {anyData && onExecutePrevious && <Button size="sm" variant="ghost" className="w-full text-xs" disabled={running} onClick={() => onExecutePrevious(firstParent.id)}><Play /> Re-execute previous nodes</Button>}
      </div>
    </div>
  );
}
