"use client";
import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { AlertTriangle, CheckCircle2, CircleSlash, Loader2, PauseCircle, XCircle, Zap } from "lucide-react";
import { NodeIcon } from "@/components/node-icon";
import { cn } from "@/lib/utils";
import { useEditor } from "./store";
import type { CommentNode, FlowNode } from "./types";

export function outputsFor(catalogOutputs: { name: string; label?: string }[], dynamic: boolean, config: Record<string, unknown>) {
  if (!dynamic) return catalogOutputs;
  const rules = Array.isArray(config.rules) ? (config.rules as { label?: string }[]) : [];
  return [...rules.map((r, i) => ({ name: `rule${i}`, label: r.label || `Rule ${i + 1}` })), { name: "fallback", label: "Fallback" }];
}

export const CanvasNode = memo(function CanvasNode({ id, data, selected }: NodeProps<FlowNode>) {
  const def = useEditor((s) => s.catalog.get(data.type));
  const run = useEditor((s) => s.run.nodes[id]);
  const issue = useEditor((s) => s.issues.find((i) => i.nodeId === id && i.severity === "error"));
  const group = useEditor((s) => (data.groupId ? s.groups.find((g) => g.id === data.groupId) : undefined));
  const outputs = def ? outputsFor(def.outputs, def.hasDynamicOutputs, data.config) : [{ name: "main" }];
  const inputs = def?.inputs ?? [{ name: "main" }];
  const rows = Math.max(outputs.length, inputs.length, 1);
  const status = run?.status;
  return (
    <div
      className={cn(
        "group relative w-[230px] rounded-xl border bg-card shadow-soft transition-shadow",
        selected ? "border-primary ring-2 ring-primary/30" : "border-border",
        status === "running" && "animate-pulseRing border-blue-500",
        status === "success" && "border-emerald-500",
        status === "failed" && "border-red-500",
        status === "waiting" && "border-amber-500",
        data.disabled && "opacity-50",
      )}
      style={{ minHeight: 44 + rows * 22 }}
    >
      {group && <div className="absolute -top-5 left-1 rounded px-1.5 text-[10px] font-medium text-white" style={{ background: group.color }}>{group.label}</div>}
      {group && <div className="absolute inset-x-0 top-0 h-1 rounded-t-xl" style={{ background: group.color }} />}
      <div className="flex items-center gap-2.5 p-3">
        <NodeIcon name={def?.icon ?? "Box"} color={def?.color} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 truncate text-[13px] font-semibold leading-tight">
            {def?.trigger && <Zap className="h-3 w-3 shrink-0 text-amber-500" />}
            <span className="truncate">{data.name}</span>
          </div>
          <div className="truncate text-[11px] text-muted-foreground">{def ? def.description : `Unknown node ${data.type}`}</div>
        </div>
        <div className="shrink-0">
          {status === "running" && <Loader2 className="h-4 w-4 animate-spin text-blue-500" />}
          {status === "success" && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
          {status === "failed" && <XCircle className="h-4 w-4 text-red-500" />}
          {status === "waiting" && <PauseCircle className="h-4 w-4 text-amber-500" />}
          {status === "skipped" && <CircleSlash className="h-4 w-4 text-muted-foreground" />}
          {!status && issue && <span title={issue.message}><AlertTriangle className="h-4 w-4 text-amber-500" /></span>}
        </div>
      </div>
      {run && run.status !== "running" && (
        <div className="absolute -bottom-5 left-2 text-[10px] text-muted-foreground">
          {run.status === "failed" ? <span className="text-red-500">{run.error?.slice(0, 40)}</span> : `${run.itemCount ?? 0} item${run.itemCount === 1 ? "" : "s"}${run.durationMs !== undefined ? ` · ${run.durationMs}ms` : ""}`}
        </div>
      )}
      {!def?.trigger && inputs.map((p, i) => (
        <Handle key={`in-${i}`} id={`in-${i}`} type="target" position={Position.Left} style={{ top: `${((i + 1) / (inputs.length + 1)) * 100}%` }} title={p.label ?? p.name} />
      ))}
      {inputs.length > 1 && inputs.map((p, i) => (
        <span key={`inl-${i}`} className="pointer-events-none absolute left-2 text-[9px] text-muted-foreground" style={{ top: `calc(${((i + 1) / (inputs.length + 1)) * 100}% + 4px)` }}>{p.label ?? p.name}</span>
      ))}
      {outputs.map((p, i) => (
        <div key={`out-${i}`}>
          <Handle id={`out-${i}`} type="source" position={Position.Right} style={{ top: `${((i + 1) / (outputs.length + 1)) * 100}%` }} title={p.label ?? p.name} />
          {outputs.length > 1 && <span className="pointer-events-none absolute right-3 text-[9px] font-medium text-muted-foreground" style={{ top: `calc(${((i + 1) / (outputs.length + 1)) * 100}% - 6px)` }}>{p.label ?? p.name}</span>}
        </div>
      ))}
    </div>
  );
});

export const CommentCard = memo(function CommentCard({ id, data, selected }: NodeProps<CommentNode>) {
  const update = useEditor((s) => s.updateComment);
  const readOnly = useEditor((s) => s.readOnly);
  return (
    <div className={cn("rounded-lg border border-amber-300/60 bg-amber-50 p-2 shadow-sm dark:bg-amber-500/10", selected && "ring-2 ring-amber-400")}>
      <textarea
        className="nodrag h-24 w-full resize-y bg-transparent text-xs text-amber-950 outline-none dark:text-amber-100"
        value={data.text}
        readOnly={readOnly}
        onChange={(e) => update(id, e.target.value)}
      />
    </div>
  );
});
