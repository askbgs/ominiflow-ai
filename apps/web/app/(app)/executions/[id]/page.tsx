"use client";
import "@xyflow/react/dist/style.css";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Background, BackgroundVariant, Controls, ReactFlow, ReactFlowProvider } from "@xyflow/react";
import { Ban, Copy, Download, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, PageHeader, Skeleton } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StatusBadge } from "@/components/status";
import { CanvasNode, CommentCard } from "@/features/editor/canvas-node";
import { DataView } from "@/features/editor/data-view";
import { useEditor } from "@/features/editor/store";
import { applyExecution } from "@/features/editor/use-run";
import { api, errorMessages } from "@/lib/client/api";
import { useWorkspace } from "@/lib/client/session";
import { useTheme } from "@/lib/client/theme";
import { formatDuration } from "@/lib/utils";
import { asPorts } from "@/lib/client/ports";

const nodeTypes = { omni: CanvasNode, comment: CommentCard };

export default function ExecutionDetail() {
  const { id } = useParams<{ id: string }>();
  const { path, ws, can } = useWorkspace();
  const router = useRouter();
  const catalog = useQuery({ queryKey: ["nodes", ws.id], queryFn: () => api(path("/nodes")), staleTime: Infinity });
  const q = useQuery({ queryKey: ["execution", id], queryFn: () => api(path(`/executions/${id}`)), refetchInterval: (qq) => (["RUNNING", "QUEUED"].includes(qq.state.data?.execution?.status) ? 1500 : false) });
  const exe = q.data?.execution;
  const [selected, setSelected] = useState<string | null>(null);
  const { resolved: colorMode } = useTheme();
  const loadedFor = useRef<string | null>(null);
  const flowNodes = useEditor((s) => s.nodes);
  const flowEdges = useEditor((s) => s.edges);

  useEffect(() => {
    if (!exe || !catalog.data) return;
    if (loadedFor.current !== exe.id && exe.definition) {
      loadedFor.current = exe.id;
      useEditor.getState().load(exe.workflowId, exe.workflow.name, exe.definition, catalog.data.nodes, true);
    }
    applyExecution(exe);
  }, [exe, catalog.data]);

  useEffect(() => {
    const es = new EventSource(path(`/executions/${id}/stream`));
    es.onmessage = (m) => { const e = JSON.parse(m.data); if (e.type?.startsWith("execution.") || e.type === "node.finished") q.refetch(); };
    return () => es.close();
  }, [id, path]); // eslint-disable-line react-hooks/exhaustive-deps

  const nodeRec = exe?.nodes.find((n: any) => n.nodeId === selected) ?? null;
  const timeline = useMemo(() => {
    if (!exe?.nodes.length) return [];
    const t0 = Math.min(...exe.nodes.filter((n: any) => n.startedAt).map((n: any) => new Date(n.startedAt).getTime()));
    const total = Math.max(1, ...exe.nodes.map((n: any) => (n.finishedAt ? new Date(n.finishedAt).getTime() - t0 : 0)));
    return exe.nodes.map((n: any) => ({ ...n, left: n.startedAt ? ((new Date(n.startedAt).getTime() - t0) / total) * 100 : 0, width: Math.max(1.5, ((n.durationMs ?? 0) / total) * 100) }));
  }, [exe]);

  if (!exe) return <Skeleton className="h-96" />;
  const act = async (fn: () => Promise<any>, msg: string) => { try { const r = await fn(); toast.success(msg); return r; } catch (e) { toast.error(errorMessages(e).join(" ")); } };

  return (
    <>
      <PageHeader
        title={`Execution ${exe.id.slice(0, 8)}`}
        description={`${exe.workflow.name} · ${exe.triggerType.toLowerCase()}${exe.isTest ? " (test)" : ""}${exe.version ? ` · version ${exe.version.version}` : " · draft"} · attempt ${exe.attempt}`}
        actions={<>
          <StatusBadge status={exe.status} />
          <Button variant="outline" size="sm" asChild><Link href={`/workflows/${exe.workflowId}`}>Open workflow</Link></Button>
          <Button variant="outline" size="sm" onClick={() => (window.location.href = path(`/executions/${exe.id}/download`))}><Download /> Download</Button>
          {can("EDITOR") && ["RUNNING", "QUEUED", "WAITING"].includes(exe.status) && <Button variant="destructive" size="sm" onClick={() => act(() => api(path(`/executions/${exe.id}/cancel`), { method: "POST" }), "Cancel requested").then(() => q.refetch())}><Ban /> Cancel</Button>}
          {can("EDITOR") && ["FAILED", "CANCELLED", "SUCCESS"].includes(exe.status) && <Button size="sm" onClick={async () => { const r = await act(() => api(path(`/executions/${exe.id}/retry`), { method: "POST" }), "Retry queued"); if (r) router.push(`/executions/${r.executionId}`); }}><RotateCcw /> Retry</Button>}
        </>}
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        {[["Started", exe.startedAt ? new Date(exe.startedAt).toLocaleString() : "—"], ["Duration", formatDuration(exe.durationMs)], ["Nodes executed", exe.nodesExecuted], ["Finished", exe.finishedAt ? new Date(exe.finishedAt).toLocaleString() : "—"]].map(([k, v]) => (
          <Card key={k as string} className="p-4"><div className="text-[11px] text-muted-foreground">{k}</div><div className="mt-1 text-sm font-medium">{v}</div></Card>
        ))}
      </div>
      {exe.error && <Card className="mb-4 border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"><b>{exe.error.nodeName ? `${exe.error.nodeName}: ` : ""}</b>{exe.error.message}{exe.error.stack && <details className="mt-2"><summary className="cursor-pointer text-xs">Stack trace</summary><pre className="mt-1 whitespace-pre-wrap text-[11px]">{exe.error.stack}</pre></details>}</Card>}
      {exe.waiting && (
        <Card className="mb-4 border-amber-400/50 bg-amber-500/5 p-4 text-sm">
          Waiting at <b>{exe.waiting.nodeId}</b>{exe.waiting.until ? ` until ${new Date(exe.waiting.until).toLocaleString()}` : ""}.
          {exe.waiting.resumeUrl && <div className="mt-2 flex items-center gap-2"><code className="flex-1 truncate rounded bg-muted px-2 py-1 text-xs">{exe.waiting.resumeUrl}</code><Button size="sm" variant="outline" onClick={() => { navigator.clipboard.writeText(exe.waiting.resumeUrl); toast.success("Resume URL copied"); }}><Copy /> Copy</Button>
            <Button size="sm" onClick={() => act(() => fetch(`${exe.waiting.resumeUrl}&approved=true`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), "Resumed")}>Resume (approve)</Button></div>}
        </Card>
      )}
      <div className="grid gap-4 xl:grid-cols-[1fr_420px]">
        <Card className="h-[480px] overflow-hidden">
          <ReactFlowProvider>
            <ReactFlow colorMode={colorMode} nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: 0.3 }} nodesDraggable={false} nodesConnectable={false} proOptions={{ hideAttribution: true }}
              onNodeClick={(_, n) => setSelected(n.id)} defaultEdgeOptions={{ type: "smoothstep", style: { stroke: "#94a3b8" } }}>
              <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="hsl(var(--border))" />
              <Controls showInteractive={false} />
            </ReactFlow>
          </ReactFlowProvider>
        </Card>
        <Card className="max-h-[480px] overflow-y-auto">
          {nodeRec ? (
            <>
              <CardHeader><CardTitle className="flex items-center gap-2">{nodeRec.nodeName} <StatusBadge status={nodeRec.status} /></CardTitle><p className="text-xs text-muted-foreground">{nodeRec.nodeType} · {formatDuration(nodeRec.durationMs)} · {nodeRec.attempts} attempt(s)</p></CardHeader>
              <CardContent>
                {nodeRec.error && <pre className="mb-3 whitespace-pre-wrap rounded-lg bg-destructive/10 p-2 text-[11px] text-destructive">{nodeRec.error.message}{nodeRec.error.details ? `\n${JSON.stringify(nodeRec.error.details, null, 2)}` : ""}{nodeRec.error.stack ? `\n\n${nodeRec.error.stack}` : ""}</pre>}
                <Tabs defaultValue="output">
                  <TabsList><TabsTrigger value="input">Input</TabsTrigger><TabsTrigger value="output">Output</TabsTrigger></TabsList>
                  <TabsContent value="input" className="mt-3">{asPorts(nodeRec.input).map((p, i) => <DataView key={i} items={p} />)}{!asPorts(nodeRec.input).length && <p className="text-xs text-muted-foreground">No input</p>}</TabsContent>
                  <TabsContent value="output" className="mt-3">{asPorts(nodeRec.output).map((p, i, all) => <div key={i} className="mb-2">{all.length > 1 && <div className="mb-1 text-[11px] font-medium">Output {i + 1}</div>}<DataView items={p} /></div>)}{!asPorts(nodeRec.output).length && <p className="text-xs text-muted-foreground">No output</p>}</TabsContent>
                </Tabs>
              </CardContent>
            </>
          ) : (
            <CardContent className="p-5 text-sm text-muted-foreground">Select a node on the canvas to inspect its input and output data.
              <div className="mt-4"><div className="mb-1 text-xs font-medium text-foreground">Trigger payload</div><DataView items={exe.triggerPayload ? [exe.triggerPayload] : []} /></div>
            </CardContent>
          )}
        </Card>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Timeline</CardTitle></CardHeader>
          <CardContent className="space-y-1.5">
            {timeline.map((n: any) => (
              <button key={n.nodeId} onClick={() => setSelected(n.nodeId)} className="grid w-full grid-cols-[140px_1fr_60px] items-center gap-2 text-left text-xs hover:bg-accent/40">
                <span className="truncate">{n.nodeName}</span>
                <div className="relative h-3 rounded bg-muted"><div className={`absolute h-3 rounded ${n.status === "FAILED" ? "bg-red-500" : n.status === "SKIPPED" ? "bg-slate-300" : n.status === "WAITING" ? "bg-amber-400" : "bg-emerald-500"}`} style={{ left: `${n.left}%`, width: `${n.width}%` }} /></div>
                <span className="text-right text-muted-foreground">{formatDuration(n.durationMs)}</span>
              </button>
            ))}
            {!timeline.length && <p className="text-xs text-muted-foreground">No nodes have run yet.</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Logs</CardTitle></CardHeader>
          <CardContent className="max-h-72 space-y-1 overflow-y-auto font-mono text-[11px]">
            {exe.logs.map((l: any) => <div key={l.id} className={l.level === "error" ? "text-destructive" : l.level === "warn" ? "text-amber-700" : ""}><span className="text-muted-foreground">{new Date(l.createdAt).toLocaleTimeString()}</span> [{l.level}] {l.nodeId ? `${l.nodeId}: ` : ""}{l.message}</div>)}
            {!exe.logs.length && <p className="text-muted-foreground">No log entries.</p>}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
