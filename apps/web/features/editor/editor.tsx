"use client";
import "@xyflow/react/dist/style.css";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Background, BackgroundVariant, Controls, MiniMap, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import {
  ArrowRight, ClipboardPaste, Copy, CopyPlus, Eye, EyeOff, Maximize2, Pencil, Plus, Radio, Scissors, Settings, SquareDashedMousePointer, Trash2, Unlink,
  AlertTriangle, ArrowLeft, Download, FileJson, Group, History, LayoutGrid, Loader2, MoreHorizontal, PanelLeft, Play, Redo2, Rocket, Save, Search, Settings2, Sparkles, StickyNote, Square, Undo2, Ungroup,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { Input, Switch } from "@/components/ui/input";
import { Dropdown, DropdownContent, DropdownItem, DropdownSeparator, DropdownTrigger } from "@/components/ui/dropdown";
import { StatusBadge } from "@/components/status";
import { api, errorMessages } from "@/lib/client/api";
import { useWorkspace } from "@/lib/client/session";
import { cn } from "@/lib/utils";
import { AiPanel } from "./ai-panel";
import { CanvasNode, CommentCard, outputsFor } from "./canvas-node";
import { ContextMenu, NodePicker, type MenuEntry } from "./context-menu";
import { ThemeIconButton } from "@/components/theme-toggle";
import { useTheme } from "@/lib/client/theme";
import { ConfigPanel, type WebhookInfo } from "./config-panel";
import { InputMapper } from "./input-mapper";
import { ImportJsonDialog, VersionsDialog, WorkflowSettingsDialog } from "./dialogs";
import { NodeLibrary } from "./node-library";
import { useEditor } from "./store";
import { useRun } from "./use-run";
import type { CatalogNode, FlowNode, Issue, WorkflowDefinition } from "./types";

const nodeTypes = { omni: CanvasNode, comment: CommentCard };

/** True when focus is on the canvas (or nowhere), so canvas shortcuts don't hijack buttons. */
function onCanvas(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return !t || t === document.body || Boolean(t.closest?.(".react-flow"));
}

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement;
  return t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

function EditorInner({ workflowId }: { workflowId: string }) {
  const { path, ws, can } = useWorkspace();
  const qc = useQueryClient();
  const rf = useReactFlow();
  const st = useEditor();
  const { nodes, edges, onNodesChange, onEdgesChange, onConnect, readOnly } = st;
  const [panel, setPanel] = useState<"config" | "ai" | null>(null);
  // n8n-style INPUT column beside the parameters (remembered per browser)
  const [mapperPref, setMapperPrefState] = useState(true);
  useEffect(() => { try { const v = localStorage.getItem("omini:mapper"); if (v !== null) setMapperPrefState(v === "1"); } catch { /* storage unavailable */ } }, []);
  const setMapperPref = (v: boolean) => { setMapperPrefState(v); try { localStorage.setItem("omini:mapper", v ? "1" : "0"); } catch { /* ignore */ } };
  const selectedHasInput = useEditor((s) => Boolean(s.selectedId && s.edges.some((e) => e.target === s.selectedId)));
  const showMapper = panel === "config" && mapperPref && selectedHasInput;
  const [showLibrary, setShowLibrary] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [listening, setListening] = useState(false);
  const [dialog, setDialog] = useState<"versions" | "settings" | "import" | null>(null);
  const [search, setSearch] = useState("");
  const [meta, setMeta] = useState<{ status: string; activeVersion: { version: number } | null; webhooks: WebhookInfo[] } | null>(null);
  const loaded = useRef(false);
  const { track } = useRun(path);
  const { resolved: colorMode } = useTheme();
  const [menu, setMenu] = useState<{ kind: "node" | "pane" | "edge" | "selection"; x: number; y: number; id?: string } | null>(null);
  const [picker, setPicker] = useState<{ x: number; y: number; title: string; mode: "after" | "here" | "edge"; id?: string; handle?: string; flow?: { x: number; y: number } } | null>(null);

  const catalogQ = useQuery({ queryKey: ["nodes", ws.id], queryFn: () => api(path("/nodes")), staleTime: Infinity });
  const wfQ = useQuery({ queryKey: ["workflow", workflowId], queryFn: () => api(path(`/workflows/${workflowId}`)), refetchOnMount: "always" });

  useEffect(() => {
    if (!wfQ.data || !catalogQ.data || loaded.current) return;
    loaded.current = true;
    const w = wfQ.data.workflow;
    useEditor.getState().load(w.id, w.name, w.draft as WorkflowDefinition, catalogQ.data.nodes as CatalogNode[], !can("EDITOR"));
    useEditor.getState().setIssues(wfQ.data.issues);
    setMeta({ status: w.status, activeVersion: w.activeVersion, webhooks: wfQ.data.webhooks });
    setTimeout(() => rf.fitView({ padding: 0.3, maxZoom: 1.1 }), 50);
  }, [wfQ.data, catalogQ.data, can, rf]);

  const refreshMeta = useCallback(async () => {
    const r = await api(path(`/workflows/${workflowId}`));
    setMeta({ status: r.workflow.status, activeVersion: r.workflow.activeVersion, webhooks: r.webhooks });
    return r;
  }, [path, workflowId]);

  // Warn before leaving with unsaved changes
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (useEditor.getState().dirty) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  const save = useCallback(async (silent = false) => {
    const s = useEditor.getState();
    if (s.readOnly) return true;
    setSaving(true);
    try {
      const r = await api(path(`/workflows/${workflowId}`), { method: "PATCH", body: { name: s.name, definition: s.definition() } });
      s.setIssues(r.issues as Issue[]);
      s.markSaved();
      qc.invalidateQueries({ queryKey: ["workflows", ws.id] });
      if (!silent) toast.success("Saved");
      return true;
    } catch (e) {
      toast.error(errorMessages(e).join("\n"));
      return false;
    } finally {
      setSaving(false);
    }
  }, [path, workflowId, qc, ws.id]);

  const runTest = useCallback(async (untilNodeId?: string) => {
    if (!(await save(true))) return;
    setTesting(true);
    try {
      const r = await api(path(`/workflows/${workflowId}/test`), { body: { untilNodeId } });
      track(r.executionId);
    } catch (e) {
      toast.error(errorMessages(e).join("\n"));
    } finally {
      setTesting(false);
    }
  }, [save, path, workflowId, track]);

  const listenCtl = useRef<AbortController | null>(null);

  const stopListening = useCallback(async () => {
    listenCtl.current?.abort();
    listenCtl.current = null;
    setListening(false);
    try {
      await api(path(`/workflows/${workflowId}/test-webhook`), { method: "DELETE" });
      toast.info("Stopped listening for test events");
    } catch (e) {
      toast.error(errorMessages(e).join("\n"));
    }
  }, [path, workflowId]);

  const listen = useCallback(async (opts?: { openFormFor?: string }) => {
    // Open the tab synchronously (inside the click) so pop-up blockers allow it.
    const formTab = opts?.openFormFor ? window.open("about:blank", "_blank") : null;
    if (!(await save(true))) {
      formTab?.close();
      return;
    }
    const ctl = new AbortController();
    listenCtl.current?.abort();
    listenCtl.current = ctl;
    try {
      const r = await api(path(`/workflows/${workflowId}/test-webhook`), { method: "POST" });
      setListening(true);
      await refreshMeta();
      const form = opts?.openFormFor ? r.webhooks.find((h: any) => h.nodeId === opts.openFormFor) : null;
      if (form && formTab) {
        formTab.location.href = form.url;
        toast.info("Test form opened in a new tab — submit it to run the workflow");
      } else {
        formTab?.close();
        toast.info(`Listening for 2 minutes — send a request to ${r.webhooks[0]?.url ?? "the test URL"}`);
      }
      const deadline = Date.now() + 120_000;
      while (Date.now() < deadline && !ctl.signal.aborted) {
        const p = await api(path(`/workflows/${workflowId}/test-webhook`), { signal: ctl.signal });
        if (p.executionId) {
          track(p.executionId);
          if (p.nodeId) {
            // n8n-style: focus the trigger and show what it received
            useEditor.getState().showOutput(p.nodeId);
            setPanel("config");
          }
          toast.success(form ? "Form submitted — running the workflow" : "Test event received");
          break;
        }
        if (!p.listening) break;
      }
    } catch (e) {
      if (!ctl.signal.aborted) toast.error(errorMessages(e).join("\n"));
    } finally {
      if (listenCtl.current === ctl) listenCtl.current = null;
      setListening(false);
    }
  }, [save, path, workflowId, refreshMeta, track]);

  // leaving the editor stops the listener
  useEffect(() => () => listenCtl.current?.abort(), []);

  const publish = async () => {
    if (!(await save(true))) return;
    try {
      const r = await api(path(`/workflows/${workflowId}/publish`), { body: {} });
      toast.success(`Published version ${r.version.version}${meta?.status === "ACTIVE" ? " — now live" : ""}`);
      await refreshMeta();
    } catch (e) {
      toast.error(errorMessages(e).join("\n"), { duration: 8000 });
    }
  };

  const toggleActive = async (active: boolean) => {
    try {
      if (active && (!meta?.activeVersion || useEditor.getState().dirty)) await publish();
      await api(path(`/workflows/${workflowId}/activate`), { body: { active } });
      toast.success(active ? "Workflow is active" : "Workflow deactivated");
      await refreshMeta();
    } catch (e) {
      toast.error(errorMessages(e).join("\n"));
    }
  };

  const addAtCenter = useCallback((type: string) => {
    const s = useEditor.getState();
    const sel = s.selectedId && s.nodes.find((n) => n.id === s.selectedId && n.type === "omni") ? s.selectedId : null;
    const pos = sel ? undefined : rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2.5 });
    const id = s.addNode(type, pos, sel);
    if (id) {
      setPanel("config");
      const n = useEditor.getState().nodes.find((x) => x.id === id);
      if (n) setTimeout(() => rf.setCenter(n.position.x + 115, n.position.y + 40, { zoom: Math.max(0.6, Math.min(1, rf.getZoom())), duration: 250 }), 30);
    }
  }, [rf]);

  const openNode = useCallback((id: string) => {
    useEditor.getState().select(id);
    setPanel("config");
  }, []);

  const rename = useCallback((id: string) => {
    openNode(id);
    setTimeout(() => {
      const el = document.getElementById("node-name-input") as HTMLInputElement | null;
      el?.focus();
      el?.select();
    }, 80);
  }, [openNode]);

  const focusNode = useCallback((id: string) => {
    const n = useEditor.getState().nodes.find((x) => x.id === id);
    if (n) setTimeout(() => rf.setCenter(n.position.x + 115, n.position.y + 40, { zoom: Math.max(0.6, Math.min(1, rf.getZoom())), duration: 250 }), 30);
  }, [rf]);

  const pickNode = useCallback((type: string) => {
    if (!picker) return;
    const s = useEditor.getState();
    let id: string | null = null;
    if (picker.mode === "after" && picker.id) id = s.addNode(type, undefined, picker.id, picker.handle ?? "out-0");
    else if (picker.mode === "edge" && picker.id) id = s.insertOnEdge(picker.id, type);
    else id = s.addNode(type, picker.flow, null);
    if (id) {
      setPanel("config");
      focusNode(id);
    }
  }, [picker, focusNode]);

  /** Build the right-click menu for the current target. */
  const menuEntries = (): MenuEntry[] => {
    if (!menu) return [];
    const s = useEditor.getState();
    const at = { x: menu.x, y: menu.y };
    const selectedIds = s.nodes.filter((n) => n.selected).map((n) => n.id);
    if (menu.kind === "edge") {
      return readOnly ? [] : [
        { label: "Insert node here…", icon: Plus, onSelect: () => setPicker({ ...at, title: "Insert into connection", mode: "edge", id: menu.id }) },
        { kind: "separator" },
        { label: "Delete connection", icon: Scissors, danger: true, onSelect: () => s.deleteEdge(menu.id!) },
      ];
    }
    if (menu.kind === "pane") {
      const flow = rf.screenToFlowPosition(at);
      return [
        ...(!readOnly ? [
          { label: "Add node here…", icon: Plus, shortcut: "", onSelect: () => setPicker({ ...at, title: "Add node", mode: "here", flow: { x: flow.x - 115, y: flow.y - 30 } }) },
          { label: "Add sticky note", icon: StickyNote, onSelect: () => s.addComment(flow) },
          { label: "Paste", icon: ClipboardPaste, shortcut: "Ctrl+V", disabled: !s.clipboard, onSelect: () => s.paste() },
          { kind: "separator" as const },
        ] : []),
        { label: "Select all", icon: SquareDashedMousePointer, shortcut: "Ctrl+A", onSelect: () => s.selectAll() },
        ...(!readOnly ? [{ label: "Auto-layout", icon: LayoutGrid, onSelect: () => { s.layout(); setTimeout(() => rf.fitView({ padding: 0.25, duration: 300 }), 30); } }] : []),
        { label: "Fit to view", icon: Maximize2, onSelect: () => rf.fitView({ padding: 0.25, duration: 300 }) },
        { kind: "separator" },
        { label: "Workflow settings", icon: Settings, onSelect: () => setDialog("settings") },
      ];
    }
    if (menu.kind === "selection" || (menu.kind === "node" && selectedIds.length > 1 && selectedIds.includes(menu.id!))) {
      const ids = selectedIds;
      const flowIds = ids.filter((id) => s.nodes.find((n) => n.id === id)?.type === "omni");
      const allDisabled = flowIds.every((id) => (s.nodes.find((n) => n.id === id) as FlowNode)?.data.disabled);
      return readOnly ? [] : [
        { kind: "label", label: `${ids.length} nodes selected` },
        { label: "Copy", icon: Copy, shortcut: "Ctrl+C", onSelect: () => s.copySelected() },
        { label: "Duplicate", icon: CopyPlus, shortcut: "Ctrl+D", onSelect: () => s.duplicateSelected() },
        { label: allDisabled ? "Enable all" : "Disable all", icon: allDisabled ? Eye : EyeOff, onSelect: () => s.setDisabled(flowIds, !allDisabled) },
        { label: "Group…", icon: Group, onSelect: () => { const l = prompt("Group label"); if (l) s.groupSelected(l); } },
        { label: "Ungroup", icon: Ungroup, onSelect: () => s.ungroupSelected() },
        { kind: "separator" },
        { label: `Delete ${ids.length} nodes`, icon: Trash2, shortcut: "Del", danger: true, onSelect: () => { s.deleteNodes(ids); setPanel(null); } },
      ];
    }
    // single node
    const node = s.nodes.find((n) => n.id === menu.id);
    if (!node) return [];
    if (node.type === "comment") {
      return readOnly ? [] : [
        { label: "Duplicate note", icon: CopyPlus, onSelect: () => { s.select(node.id); s.duplicateSelected(); } },
        { label: "Delete note", icon: Trash2, danger: true, onSelect: () => s.deleteNodes([node.id]) },
      ];
    }
    const d = (node as FlowNode).data;
    const def = s.catalog.get(d.type);
    const outputs = def ? outputsFor(def.outputs, def.hasDynamicOutputs, d.config) : [];
    const hasEdges = s.edges.some((e) => e.source === node.id || e.target === node.id);
    const addAfter: MenuEntry[] = outputs.length <= 1
      ? [{ label: "Add node after…", icon: ArrowRight, disabled: outputs.length === 0, onSelect: () => setPicker({ ...at, title: `Add after "${d.name}"`, mode: "after", id: node.id, handle: "out-0" }) }]
      : outputs.map((o, i) => ({ label: `Add node to "${o.label ?? o.name}"…`, icon: ArrowRight, onSelect: () => setPicker({ ...at, title: `Add to "${o.label ?? o.name}" output of "${d.name}"`, mode: "after" as const, id: node.id, handle: `out-${i}` }) }));
    return [
      { kind: "label", label: d.name },
      { label: readOnly ? "Inspect" : "Open settings", icon: Settings2, shortcut: "Enter", onSelect: () => openNode(node.id) },
      ...(!readOnly ? [
        { label: "Rename", icon: Pencil, shortcut: "F2", onSelect: () => rename(node.id) },
        { label: "Test step", icon: Play, onSelect: () => runTest(node.id) },
        { kind: "separator" as const },
        ...addAfter,
        { kind: "separator" as const },
        { label: "Copy", icon: Copy, shortcut: "Ctrl+C", onSelect: () => { s.select(node.id); s.copySelected(); } },
        { label: "Duplicate", icon: CopyPlus, shortcut: "Ctrl+D", onSelect: () => { s.select(node.id); s.duplicateSelected(); } },
        { label: d.disabled ? "Enable node" : "Disable node", icon: d.disabled ? Eye : EyeOff, onSelect: () => s.setDisabled([node.id], !d.disabled) },
        { label: "Disconnect all", icon: Unlink, disabled: !hasEdges, onSelect: () => s.disconnectNode(node.id) },
        ...(d.groupId ? [{ label: "Remove from group", icon: Ungroup, onSelect: () => { s.select(node.id); s.ungroupSelected(); } }] : []),
        { kind: "separator" as const },
        { label: "Delete", icon: Trash2, shortcut: "Del", danger: true, onSelect: () => { s.deleteNodes([node.id]); setPanel((p) => (p === "config" ? null : p)); } },
      ] : []),
    ];
  };

  // Keyboard shortcuts
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const s = useEditor.getState();
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); save(); return; }
      if (isTyping(e)) return;
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); s.undo(); }
      else if (mod && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) { e.preventDefault(); s.redo(); }
      else if (mod && e.key.toLowerCase() === "c") s.copySelected();
      else if (mod && e.key.toLowerCase() === "v") s.paste();
      else if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); s.duplicateSelected(); }
      else if (mod && e.key.toLowerCase() === "a") { e.preventDefault(); s.selectAll(); }
      else if (mod && e.key === "Enter") { e.preventDefault(); runTest(); }
      else if (e.key === "Delete" || e.key === "Backspace") { s.deleteSelected(); setPanel((p) => (p === "config" ? null : p)); }
      else if (e.key === "Escape") { s.select(null); setPanel((p) => (p === "config" ? null : p)); }
      else if ((e.key === "F2" || e.key === "Enter") && s.selectedId && onCanvas(e)) {
        e.preventDefault();
        if (e.key === "F2" && !s.readOnly) rename(s.selectedId);
        else openNode(s.selectedId);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [save, runTest, rename, openNode]);

  const doSearch = () => {
    const q = search.toLowerCase();
    const hits = nodes.filter((n) => n.type === "omni" && `${(n as FlowNode).data.name} ${(n as FlowNode).data.type}`.toLowerCase().includes(q));
    if (!hits.length) return toast.info("No matching nodes");
    useEditor.setState((s) => ({ nodes: s.nodes.map((n) => ({ ...n, selected: hits.some((h) => h.id === n.id) })) }));
    rf.fitView({ nodes: hits.map((h) => ({ id: h.id })), padding: 0.5, maxZoom: 1.2, duration: 300 });
  };

  const errors = st.issues.filter((i) => i.severity === "error");
  const warnings = st.issues.filter((i) => i.severity === "warning");
  const minimapColor = useMemo(() => (n: any) => (n.type === "comment" ? "#fde68a" : st.catalog.get(n.data?.type)?.color ?? "#94a3b8"), [st.catalog]);

  if (wfQ.error) return <div className="p-10 text-sm text-destructive">{(wfQ.error as Error).message}</div>;
  if (!loaded.current && (!wfQ.data || !catalogQ.data)) return <div className="flex h-screen items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;

  return (
    <div className="flex h-screen flex-col">
      {/* Toolbar */}
      <header className="flex flex-wrap items-center gap-2 border-b bg-card px-3 py-2">
        <Link href="/workflows" className="rounded-md p-1.5 hover:bg-accent" aria-label="Back"><ArrowLeft className="h-4 w-4" /></Link>
        <button className="hidden rounded-md p-1.5 hover:bg-accent lg:block" onClick={() => setShowLibrary((v) => !v)} aria-label="Toggle node library"><PanelLeft className="h-4 w-4" /></button>
        <Input className="h-8 w-56 border-transparent font-semibold shadow-none hover:border-input" value={st.name} disabled={readOnly} onChange={(e) => st.setName(e.target.value)} />
        {meta && <StatusBadge status={meta.status} />}
        {meta?.activeVersion && <span className="text-[11px] text-muted-foreground">v{meta.activeVersion.version} live</span>}
        <span className="text-[11px] text-muted-foreground">{saving ? "Saving…" : st.dirty ? "Unsaved changes" : "Saved"}</span>
        <div className="mx-1 h-5 w-px bg-border" />
        <Button size="icon-sm" variant="ghost" disabled={!st.past.length || readOnly} onClick={st.undo} title="Undo (Ctrl+Z)"><Undo2 /></Button>
        <Button size="icon-sm" variant="ghost" disabled={!st.future.length || readOnly} onClick={st.redo} title="Redo (Ctrl+Shift+Z)"><Redo2 /></Button>
        <div className="relative hidden md:block">
          <Search className="absolute left-2 top-2 h-3.5 w-3.5 text-muted-foreground" />
          <Input className="h-8 w-40 pl-7 text-xs" placeholder="Find node…" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && doSearch()} />
        </div>
        {(errors.length > 0 || warnings.length > 0) && (
          <Dropdown>
            <DropdownTrigger className={cn("flex items-center gap-1 rounded-md px-2 py-1 text-xs", errors.length ? "bg-destructive/10 text-destructive" : "bg-amber-500/10 text-amber-700")}>
              <AlertTriangle className="h-3.5 w-3.5" /> {errors.length} error{errors.length === 1 ? "" : "s"} · {warnings.length} warning{warnings.length === 1 ? "" : "s"}
            </DropdownTrigger>
            <DropdownContent align="start" className="max-h-80 w-96 overflow-y-auto">
              {st.issues.map((i, k) => <DropdownItem key={k} onSelect={() => { if (i.nodeId) { st.select(i.nodeId); setPanel("config"); rf.fitView({ nodes: [{ id: i.nodeId }], maxZoom: 1.2, duration: 300 }); } }}><span className={i.severity === "error" ? "text-destructive" : "text-amber-700"}>{i.message}</span></DropdownItem>)}
            </DropdownContent>
          </Dropdown>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {listening && (
            <div className="flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-2 py-1 text-xs text-red-500">
              <Radio className="h-3.5 w-3.5 animate-pulse" /> Listening
              <button className="ml-1 font-medium underline-offset-2 hover:underline" onClick={stopListening}>Stop</button>
            </div>
          )}
          {st.run.status && (
            <Link href={st.run.executionId ? `/executions/${st.run.executionId}` : "#"} className="flex items-center gap-1.5"><StatusBadge status={st.run.status} /></Link>
          )}
          <Button size="sm" variant={panel === "ai" ? "secondary" : "outline"} onClick={() => setPanel((p) => (p === "ai" ? null : "ai"))}><Sparkles className="text-violet-500" /> AI</Button>
          {!readOnly && <Button size="sm" variant="outline" loading={saving} onClick={() => save()}><Save /> Save</Button>}
          {!readOnly && <Button size="sm" variant="success" loading={testing || st.run.status === "RUNNING" || st.run.status === "QUEUED"} onClick={() => runTest()}><Play /> Test workflow</Button>}
          {!readOnly && <Button size="sm" variant="navy" onClick={publish}><Rocket /> Publish</Button>}
          {!readOnly && meta && <div className="flex items-center gap-1.5 rounded-lg border px-2 py-1"><span className="text-xs">Active</span><Switch checked={meta.status === "ACTIVE"} onCheckedChange={toggleActive} /></div>}
          <ThemeIconButton />
          <Dropdown>
            <DropdownTrigger className="rounded-md p-1.5 hover:bg-accent" aria-label="More"><MoreHorizontal className="h-4 w-4" /></DropdownTrigger>
            <DropdownContent>
              <DropdownItem onSelect={() => setDialog("settings")}><Settings2 /> Workflow settings</DropdownItem>
              <DropdownItem onSelect={() => setDialog("versions")}><History /> Version history</DropdownItem>
              <DropdownSeparator />
              {!readOnly && <DropdownItem onSelect={st.layout}><LayoutGrid /> Auto-layout</DropdownItem>}
              {!readOnly && <DropdownItem onSelect={() => st.addComment(rf.screenToFlowPosition({ x: window.innerWidth / 2, y: 160 }))}><StickyNote /> Add comment</DropdownItem>}
              {!readOnly && <DropdownItem onSelect={() => { const l = prompt("Group label"); if (l) st.groupSelected(l); }}><Group /> Group selected nodes</DropdownItem>}
              {!readOnly && <DropdownItem onSelect={st.ungroupSelected}><Ungroup /> Ungroup selected</DropdownItem>}
              <DropdownSeparator />
              <DropdownItem onSelect={() => (window.location.href = path(`/workflows/${workflowId}/export`))}><Download /> Export JSON</DropdownItem>
              {!readOnly && <DropdownItem onSelect={() => setDialog("import")}><FileJson /> Import JSON into canvas</DropdownItem>}
              {st.run.status === "RUNNING" && st.run.executionId && <DropdownItem danger onSelect={() => api(path(`/executions/${st.run.executionId}/cancel`), { method: "POST" }).then(() => toast.success("Cancelling…"))}><Square /> Stop execution</DropdownItem>}
            </DropdownContent>
          </Dropdown>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {showLibrary && !readOnly && <aside className="hidden w-72 shrink-0 border-r bg-card lg:block"><NodeLibrary onAdd={addAtCenter} /></aside>}
        <div className="relative min-w-0 flex-1" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }}
          onDrop={(e) => {
            const type = e.dataTransfer.getData("application/ominiflow-node");
            if (!type) return;
            e.preventDefault();
            const id = useEditor.getState().addNode(type, rf.screenToFlowPosition({ x: e.clientX - 115, y: e.clientY - 30 }), null);
            if (id) setPanel("config");
          }}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, n) => { if (n.type === "omni") { st.select(n.id); setPanel("config"); } }}
            onPaneClick={() => { st.select(null); setPanel((p) => (p === "config" ? null : p)); }}
            onNodeContextMenu={(e, n) => {
              e.preventDefault();
              if (!n.selected) st.select(n.id);
              setMenu({ kind: "node", x: e.clientX, y: e.clientY, id: n.id });
            }}
            onSelectionContextMenu={(e) => { e.preventDefault(); setMenu({ kind: "selection", x: e.clientX, y: e.clientY }); }}
            onEdgeContextMenu={(e, edge) => { e.preventDefault(); setMenu({ kind: "edge", x: e.clientX, y: e.clientY, id: edge.id }); }}
            onPaneContextMenu={(e) => { e.preventDefault(); setMenu({ kind: "pane", x: e.clientX, y: e.clientY }); }}
            colorMode={colorMode}
            deleteKeyCode={null}
            selectionKeyCode="Shift"
            multiSelectionKeyCode={["Meta", "Control", "Shift"]}
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            defaultEdgeOptions={{ type: "smoothstep", animated: false, style: { stroke: "#94a3b8" } }}
            connectionLineStyle={{ stroke: "#2563eb", strokeWidth: 2 }}
            proOptions={{ hideAttribution: true }}
            snapToGrid
            snapGrid={[10, 10]}
            minZoom={0.15}
            maxZoom={2}
            className="canvas-bg"
          >
            <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="hsl(var(--border))" />
            <Controls showInteractive={false} position="bottom-left" />
            <MiniMap pannable zoomable nodeColor={minimapColor} position="bottom-right" className="!bg-card" />
          </ReactFlow>
          {nodes.length === 0 && !readOnly && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="pointer-events-auto max-w-sm rounded-2xl border bg-card/95 p-6 text-center shadow-soft">
                <h3 className="font-semibold">Start building</h3>
                <p className="mt-1 text-sm text-muted-foreground">Drag a trigger from the library, or describe your automation to the AI assistant.</p>
                <div className="mt-4 flex justify-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => addAtCenter("trigger.manual")}>Add manual trigger</Button>
                  <Button size="sm" onClick={() => setPanel("ai")}><Sparkles /> Ask AI</Button>
                </div>
              </div>
            </div>
          )}
          {st.run.status && (
            <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full border bg-card px-4 py-1.5 text-xs shadow-soft">
              <StatusBadge status={st.run.status} />
              <span className="text-muted-foreground">{Object.values(st.run.nodes).filter((n) => n.status === "success").length} nodes succeeded</span>
              {st.run.error && <span className="max-w-xs truncate text-destructive">{st.run.error}</span>}
              {st.run.executionId && <Link className="text-primary" href={`/executions/${st.run.executionId}`}>Details →</Link>}
            </div>
          )}
        </div>
        {panel && (
          <aside className={cn("flex w-full shrink-0 border-l bg-card max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:shadow-2xl", showMapper ? "max-w-[420px] lg:max-w-[780px]" : "max-w-[420px]")}>
            {showMapper && <InputMapper nodeId={st.selectedId!} onExecutePrevious={(id) => runTest(id)} className="hidden w-[360px] shrink-0 border-r lg:flex" />}
            <div className="min-w-0 flex-1">
              {panel === "ai" ? <AiPanel onClose={() => setPanel(null)} /> : (
                <ConfigPanel webhooks={meta?.webhooks ?? []} listening={listening} onListen={(o) => listen(o)} onStopListening={stopListening} onTestStep={(id) => runTest(id)} onClose={() => { setPanel(null); st.select(null); }}
                  mapperOpen={mapperPref} onToggleMapper={() => setMapperPref(!mapperPref)} />
              )}
            </div>
          </aside>
        )}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} entries={menuEntries()} onClose={() => setMenu(null)} />}
      {picker && <NodePicker x={picker.x} y={picker.y} title={picker.title} excludeTriggers={picker.mode !== "here"} onPick={pickNode} onClose={() => setPicker(null)} />}
      <VersionsDialog open={dialog === "versions"} onOpenChange={(o) => !o && setDialog(null)} path={path} workflowId={workflowId} onRestored={(draft) => { st.replaceDefinition(draft); st.markSaved(); refreshMeta(); }} />
      {dialog === "settings" && <WorkflowSettingsDialog open onOpenChange={(o) => !o && setDialog(null)} />}
      <ImportJsonDialog open={dialog === "import"} onOpenChange={(o) => !o && setDialog(null)} />
      {readOnly && <div className="absolute left-1/2 top-14 -translate-x-1/2"><Badge tone="warning">View only — you have viewer access</Badge></div>}
    </div>
  );
}

export function WorkflowEditor({ workflowId }: { workflowId: string }) {
  return (
    <ReactFlowProvider>
      <EditorInner workflowId={workflowId} />
    </ReactFlowProvider>
  );
}
