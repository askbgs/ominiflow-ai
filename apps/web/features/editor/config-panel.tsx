"use client";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Copy, ExternalLink, PanelLeftClose, PanelLeftOpen, Play, Radio, Square, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { Field, Input, Switch, Textarea } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { NodeIcon } from "@/components/node-icon";
import { isVisible, ParamInput } from "./param-fields";
import { DataView } from "./data-view";
import { InputMapper } from "./input-mapper";
import { useEditor } from "./store";
import type { FlowNode } from "./types";
import { asPorts } from "@/lib/client/ports";

export interface WebhookInfo { nodeId: string; path: string; method: string; isTest: boolean }

export function ConfigPanel({ webhooks, onTestStep, onListen, onStopListening, listening, onClose, mapperOpen, onToggleMapper }: {
  webhooks: WebhookInfo[];
  mapperOpen?: boolean;
  onToggleMapper?: () => void;
  onTestStep: (nodeId: string) => void;
  onListen: (opts?: { openFormFor?: string }) => void;
  onStopListening: () => void;
  listening: boolean;
  onClose: () => void;
}) {
  const selectedId = useEditor((s) => s.selectedId);
  const node = useEditor((s) => s.nodes.find((n) => n.id === s.selectedId && n.type === "omni")) as FlowNode | undefined;
  const def = useEditor((s) => (node ? s.catalog.get(node.data.type) : undefined));
  const update = useEditor((s) => s.updateNodeData);
  const updateConfig = useEditor((s) => s.updateConfig);
  const readOnly = useEditor((s) => s.readOnly);
  const run = useEditor((s) => (selectedId ? s.run.data[selectedId] : undefined));
  const runInfo = useEditor((s) => (selectedId ? s.run.nodes[selectedId] : undefined));
  const issues = useEditor(useShallow((s) => s.issues.filter((i) => i.nodeId === selectedId)));
  const deleteSelected = useEditor((s) => s.deleteSelected);
  const [port, setPort] = useState(0);
  const outputFocus = useEditor((s) => s.outputFocus);
  const [tab, setTab] = useState("params");
  // reset per node; jump to Output when a test event arrives for this node
  useEffect(() => {
    if (outputFocus && outputFocus === selectedId) {
      setTab("output");
      useEditor.setState({ outputFocus: null });
    } else setTab("params");
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (outputFocus && outputFocus === selectedId) {
      setTab("output");
      useEditor.setState({ outputFocus: null });
    }
  }, [outputFocus, selectedId]);
  if (!node || !selectedId) return null;
  const d = node.data;
  const base = typeof window !== "undefined" ? window.location.origin : "";
  const prod = webhooks.find((w) => w.nodeId === node.id && !w.isTest);
  const test = webhooks.find((w) => w.nodeId === node.id && w.isTest);
  const isForm = d.type === "trigger.form";
  const isHook = def?.trigger === "webhook" || def?.trigger === "email" || isForm;
  const copy = (t: string) => { navigator.clipboard.writeText(t); toast.success("Copied"); };
  const outputs = asPorts(run?.output);
  const inputs = asPorts(run?.input);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start gap-3 border-b p-4">
        <NodeIcon name={def?.icon ?? "Box"} color={def?.color} />
        <div className="min-w-0 flex-1">
          <Input id="node-name-input" className="h-8 font-semibold" value={d.name} disabled={readOnly} onChange={(e) => update(node.id, { name: e.target.value })} />
          <p className="mt-1 text-[11px] text-muted-foreground">{def?.description} · <code>{d.type}</code> v{d.typeVersion}</p>
        </div>
        {onToggleMapper && !def?.trigger && (
          <button onClick={onToggleMapper} className="hidden rounded p-1 text-muted-foreground hover:bg-accent lg:block" aria-label={mapperOpen ? "Hide input fields" : "Show input fields"} title={mapperOpen ? "Hide input fields" : "Show input fields (drag them into parameters)"}>
            {mapperOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
          </button>
        )}
        <button onClick={onClose} className="rounded p-1 text-muted-foreground hover:bg-accent" aria-label="Close panel"><X className="h-4 w-4" /></button>
      </div>
      {issues.length > 0 && (
        <div className="space-y-1 border-b bg-amber-500/5 px-4 py-2">{issues.map((i, k) => <p key={k} className={i.severity === "error" ? "text-[11px] text-destructive" : "text-[11px] text-amber-700"}>{i.message}</p>)}</div>
      )}
      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="mx-4 mt-3 self-start">
          <TabsTrigger value="params">Parameters</TabsTrigger>
          <TabsTrigger value="input">Input</TabsTrigger>
          <TabsTrigger value="output">Output{runInfo?.itemCount !== undefined ? ` (${runInfo.itemCount})` : ""}</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
          <TabsTrigger value="docs">Docs</TabsTrigger>
        </TabsList>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-4">
          <TabsContent value="params" className="space-y-4">
            {isHook && (
              <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-xs">
                <div className="font-medium">{isForm ? "Form URLs" : "Webhook URLs"}</div>
                {prod ? (
                  <div className="flex items-center gap-1"><Badge tone="success">Production</Badge><code className="flex-1 truncate">{isForm ? `${base}/form/${prod.path}` : `${base}/api/webhooks/${prod.path}`}</code>
                    <button onClick={() => copy(isForm ? `${base}/form/${prod.path}` : `${base}/api/webhooks/${prod.path}`)}><Copy className="h-3.5 w-3.5" /></button>
                    {isForm && <a href={`/form/${prod.path}`} target="_blank" rel="noreferrer"><ExternalLink className="h-3.5 w-3.5" /></a>}</div>
                ) : <p className="text-muted-foreground">Production URL is created when the workflow is published and activated.</p>}
                {test && (
                  <div className="flex items-center gap-1"><Badge tone="warning">Test</Badge><code className="flex-1 truncate">{isForm ? `${base}/form/test-${test.path}` : `${base}/api/webhooks/test/${test.path}`}</code>
                    <button onClick={() => copy(isForm ? `${base}/form/test-${test.path}` : `${base}/api/webhooks/test/${test.path}`)}><Copy className="h-3.5 w-3.5" /></button>
                    {isForm && listening && <a href={`/form/test-${test.path}`} target="_blank" rel="noreferrer"><ExternalLink className="h-3.5 w-3.5" /></a>}</div>
                )}
                {!readOnly && (listening ? (
                  <div className="flex items-center gap-2">
                    <span className="flex items-center gap-1.5 text-red-500"><Radio className="h-3.5 w-3.5 animate-pulse" /> {isForm ? "Waiting for a form submission…" : "Listening for a test event…"}</span>
                    <Button size="sm" variant="outline" onClick={onStopListening}><Square /> Stop listening</Button>
                  </div>
                ) : (
                  isForm
                    ? <Button size="sm" variant="outline" onClick={() => onListen({ openFormFor: node.id })}><ExternalLink /> Test form</Button>
                    : <Button size="sm" variant="outline" onClick={() => onListen()}><Radio /> Listen for test event</Button>
                ))}
              </div>
            )}
            {def ? def.fields.filter((fd) => isVisible(fd, d.config, def.fields)).map((fd) => (
              <fieldset key={fd.name} disabled={readOnly}>
                <ParamInput nodeId={node.id} field={fd} value={d.config[fd.name]} config={d.config} credentials={d.credentials}
                  onChange={(v) => updateConfig(node.id, fd.name, v)}
                  onCredential={(slot, id) => { const c = { ...(d.credentials ?? {}) }; if (id) c[slot] = id; else delete c[slot]; update(node.id, { credentials: c }); }} />
              </fieldset>
            )) : <p className="text-sm text-destructive">This node type is not installed.</p>}
            {def && def.fields.length === 0 && <p className="text-xs text-muted-foreground">This node has no parameters.</p>}
          </TabsContent>
          <TabsContent value="input">
            {def?.trigger ? (
              inputs.length ? inputs.map((p, i) => <DataView key={i} items={p as unknown[]} />) : <p className="text-xs text-muted-foreground">Triggers have no input — see the Output tab after a test event.</p>
            ) : <div className="-m-4"><InputMapper nodeId={node.id} onExecutePrevious={onTestStep} /></div>}
          </TabsContent>
          <TabsContent value="output">
            {run?.error && <pre className="mb-3 whitespace-pre-wrap rounded-lg bg-destructive/10 p-2 text-[11px] text-destructive">{run.error.message}{run.error.details ? `\n${JSON.stringify(run.error.details, null, 2)}` : ""}</pre>}
            {outputs.length > 1 && <div className="mb-2 flex gap-1">{outputs.map((o, i) => <button key={i} onClick={() => setPort(i)} className={`rounded px-2 py-0.5 text-[11px] ${port === i ? "bg-accent font-medium" : "text-muted-foreground"}`}>{def?.outputs[i]?.label ?? `Output ${i + 1}`} ({(o as unknown[])?.length ?? 0})</button>)}</div>}
            {outputs.length ? <DataView items={outputs[Math.min(port, outputs.length - 1)] as unknown[]} /> : <p className="text-xs text-muted-foreground">No output yet.</p>}
          </TabsContent>
          <TabsContent value="settings" className="space-y-4">
            <fieldset disabled={readOnly} className="space-y-4">
              <div className="flex items-center justify-between"><span className="text-xs font-medium">Disable node (pass data through)</span><Switch checked={Boolean(d.disabled)} onCheckedChange={(v) => update(node.id, { disabled: v })} /></div>
              <div className="flex items-center justify-between"><span className="text-xs font-medium">Retry on failure</span><Switch checked={Boolean(d.settings?.retryOnFail)} onCheckedChange={(v) => update(node.id, { settings: { ...d.settings, retryOnFail: v } })} /></div>
              {d.settings?.retryOnFail && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Max tries"><Input type="number" min={1} max={10} value={d.settings?.maxTries ?? 3} onChange={(e) => update(node.id, { settings: { ...d.settings, maxTries: Number(e.target.value) } })} /></Field>
                  <Field label="Backoff base (ms)" hint="Doubles each attempt"><Input type="number" min={0} value={d.settings?.retryBackoffMs ?? 1000} onChange={(e) => update(node.id, { settings: { ...d.settings, retryBackoffMs: Number(e.target.value) } })} /></Field>
                </div>
              )}
              <Field label="Node timeout (ms)" hint="Default 300000 (5 min)"><Input type="number" min={100} value={d.settings?.timeoutMs ?? ""} onChange={(e) => update(node.id, { settings: { ...d.settings, timeoutMs: e.target.value ? Number(e.target.value) : undefined } })} /></Field>
              <div className="flex items-center justify-between"><span className="text-xs font-medium">Continue on failure (output the error)</span><Switch checked={Boolean(d.settings?.continueOnFail)} onCheckedChange={(v) => update(node.id, { settings: { ...d.settings, continueOnFail: v } })} /></div>
              <Field label="Notes"><Textarea value={d.settings?.notes ?? ""} onChange={(e) => update(node.id, { settings: { ...d.settings, notes: e.target.value } })} /></Field>
            </fieldset>
          </TabsContent>
          <TabsContent value="docs" className="space-y-3 text-sm">
            <p>{def?.description}</p>
            {def?.docs && <p className="text-muted-foreground">{def.docs}</p>}
            <div className="text-xs text-muted-foreground"><div>Inputs: {def?.inputs.map((p) => p.label ?? p.name).join(", ") || "none (trigger)"}</div><div>Outputs: {def?.hasDynamicOutputs ? "one per rule + fallback" : def?.outputs.map((p) => p.label ?? p.name).join(", ") || "none"}</div></div>
            <div className="rounded-lg bg-muted p-3 text-xs"><p className="font-medium">Expressions</p><p className="mt-1 text-muted-foreground">Use <code>{"{{ $json.field }}"}</code> for the current item, <code>{'{{ $node["Name"].json.id }}'}</code> for other nodes, and helpers like <code>{"{{ upper($json.name) }}"}</code>. Click the <code>{"{ }"}</code> icon on a field to insert variables.</p></div>
          </TabsContent>
        </div>
      </Tabs>
      {!readOnly && (
        <div className="flex gap-2 border-t p-3">
          <Button size="sm" variant="navy" className="flex-1" onClick={() => onTestStep(node.id)}><Play /> Test step</Button>
          <Button size="icon-sm" variant="ghost" className="h-8 w-8" onClick={deleteSelected} aria-label="Delete node"><Trash2 /></Button>
        </div>
      )}
    </div>
  );
}
