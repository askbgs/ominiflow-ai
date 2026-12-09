"use client";
import { create } from "zustand";
import { addEdge, applyEdgeChanges, applyNodeChanges, type Connection, type EdgeChange, type NodeChange, type XYPosition } from "@xyflow/react";
import { autoLayout } from "@ominiflow/workflow-engine/src/graph";
import type { AnyNode, CatalogNode, FlowEdge, FlowNode, FlowNodeData, Issue, NodeRunInfo, WorkflowDefinition } from "./types";
import { toDefinition, toFlow, uid, uniqueName } from "./convert";

interface Snapshot {
  nodes: AnyNode[];
  edges: FlowEdge[];
  groups: WorkflowDefinition["groups"];
}

export interface RunState {
  executionId: string | null;
  status: string | null;
  error?: string | null;
  nodes: Record<string, NodeRunInfo>;
  data: Record<string, { input?: unknown[][]; output?: unknown[][]; error?: any }>;
  log: { at: number; level: string; message: string; nodeId?: string }[];
}

interface EditorState {
  workflowId: string;
  name: string;
  settings: Record<string, unknown>;
  groups: NonNullable<WorkflowDefinition["groups"]>;
  nodes: AnyNode[];
  edges: FlowEdge[];
  catalog: Map<string, CatalogNode>;
  issues: Issue[];
  dirty: boolean;
  readOnly: boolean;
  selectedId: string | null;
  /** When set, the config panel opens this node on its Output tab. */
  outputFocus: string | null;
  past: Snapshot[];
  future: Snapshot[];
  clipboard: { nodes: AnyNode[]; edges: FlowEdge[] } | null;
  lastCommit: number;
  run: RunState;
  load(id: string, name: string, def: WorkflowDefinition, catalog: CatalogNode[], readOnly: boolean): void;
  setCatalog(c: CatalogNode[]): void;
  replaceDefinition(def: WorkflowDefinition): void;
  commit(coalesce?: boolean): void;
  undo(): void;
  redo(): void;
  onNodesChange(c: NodeChange<AnyNode>[]): void;
  onEdgesChange(c: EdgeChange<FlowEdge>[]): void;
  onConnect(c: Connection): void;
  addNode(type: string, position?: XYPosition, connectFrom?: string | null, fromHandle?: string): string | null;
  addComment(position: XYPosition): void;
  updateNodeData(id: string, patch: Partial<FlowNodeData>): void;
  updateConfig(id: string, key: string, value: unknown): void;
  updateComment(id: string, text: string): void;
  select(id: string | null): void;
  showOutput(id: string): void;
  deleteSelected(): void;
  duplicateSelected(): void;
  copySelected(): void;
  paste(): void;
  selectAll(): void;
  groupSelected(label: string): void;
  setDisabled(ids: string[], disabled: boolean): void;
  disconnectNode(id: string): void;
  deleteNodes(ids: string[]): void;
  deleteEdge(id: string): void;
  insertOnEdge(edgeId: string, type: string): string | null;
  ungroupSelected(): void;
  layout(): void;
  setName(n: string): void;
  setSettings(s: Record<string, unknown>): void;
  setIssues(i: Issue[]): void;
  markSaved(): void;
  definition(): WorkflowDefinition;
  resetRun(executionId: string | null): void;
  patchRun(p: Partial<RunState>): void;
  setNodeRun(id: string, info: NodeRunInfo): void;
}

const emptyRun = (): RunState => ({ executionId: null, status: null, nodes: {}, data: {}, log: [] });

export function defaultConfig(def: CatalogNode): Record<string, unknown> {
  const cfg: Record<string, unknown> = {};
  for (const f of def.fields) if (f.default !== undefined && f.type !== "credential") cfg[f.name] = structuredClone(f.default);
  return cfg;
}

export const useEditor = create<EditorState>((set, get) => {
  const snap = (): Snapshot => ({ nodes: get().nodes, edges: get().edges, groups: get().groups });
  const mutate = (fn: (s: EditorState) => Partial<EditorState>, commit = true, coalesce = false) => {
    if (get().readOnly) return;
    if (commit) get().commit(coalesce);
    set((s) => ({ ...fn(s), dirty: true }));
  };
  return {
    workflowId: "",
    name: "",
    settings: {},
    groups: [],
    nodes: [],
    edges: [],
    catalog: new Map(),
    issues: [],
    dirty: false,
    readOnly: false,
    selectedId: null,
    outputFocus: null,
    past: [],
    future: [],
    clipboard: null,
    lastCommit: 0,
    run: emptyRun(),

    load(id, name, def, catalog, readOnly) {
      const { nodes, edges } = toFlow(def);
      set({ workflowId: id, name, settings: def.settings ?? {}, groups: def.groups ?? [], nodes, edges, catalog: new Map(catalog.map((c) => [c.type, c])), dirty: false, readOnly, past: [], future: [], selectedId: null, run: emptyRun() });
    },
    setCatalog(c) {
      set({ catalog: new Map(c.map((x) => [x.type, x])) });
    },
    replaceDefinition(def) {
      mutate(() => ({ ...toFlow(def), groups: def.groups ?? [], settings: def.settings ?? get().settings, selectedId: null }));
    },
    commit(coalesce = false) {
      const now = Date.now();
      if (coalesce && now - get().lastCommit < 1000) return;
      set((s) => ({ past: [...s.past.slice(-99), snap()], future: [], lastCommit: now }));
    },
    undo() {
      const { past } = get();
      if (!past.length) return;
      const prev = past[past.length - 1];
      set((s) => ({ ...prev, past: s.past.slice(0, -1), future: [snap(), ...s.future], dirty: true }));
    },
    redo() {
      const { future } = get();
      if (!future.length) return;
      const next = future[0];
      set((s) => ({ ...next, future: s.future.slice(1), past: [...s.past, snap()], dirty: true }));
    },
    onNodesChange(changes) {
      if (get().readOnly) {
        set((s) => ({ nodes: applyNodeChanges(changes.filter((c) => c.type === "select" || c.type === "dimensions"), s.nodes) }));
        return;
      }
      const structural = changes.some((c) => c.type === "remove" || c.type === "add");
      const moved = changes.some((c) => c.type === "position" && c.dragging);
      if (structural) get().commit();
      if (moved) get().commit(true);
      set((s) => ({ nodes: applyNodeChanges(changes, s.nodes), dirty: s.dirty || structural || changes.some((c) => c.type === "position") }));
      const sel = changes.find((c) => c.type === "select" && c.selected);
      if (sel && "id" in sel) set({ selectedId: sel.id });
    },
    onEdgesChange(changes) {
      if (get().readOnly) return;
      if (changes.some((c) => c.type === "remove")) get().commit();
      set((s) => ({ edges: applyEdgeChanges(changes, s.edges), dirty: s.dirty || changes.some((c) => c.type === "remove") }));
    },
    onConnect(c) {
      if (!c.source || !c.target || c.source === c.target) return;
      mutate((s) => ({ edges: addEdge({ ...c, id: uid("e") }, s.edges.filter((e) => !(e.target === c.target && e.targetHandle === c.targetHandle && e.source === c.source && e.sourceHandle === c.sourceHandle))) }));
    },
    addNode(type, position, connectFrom, fromHandle = "out-0") {
      const def = get().catalog.get(type);
      if (!def || get().readOnly) return null;
      const names = new Set(get().nodes.filter((n) => n.type === "omni").map((n) => (n as FlowNode).data.name));
      const id = uid();
      const from = connectFrom ? (get().nodes.find((n) => n.id === connectFrom) as FlowNode | undefined) : undefined;
      const portOffset = Number(fromHandle.split("-")[1] ?? 0) * 130;
      const pos = { ...(position ?? (from ? { x: from.position.x + 280, y: from.position.y + portOffset } : { x: 120 + get().nodes.length * 30, y: 160 + get().nodes.length * 20 })) };
      // find a free slot so nodes never land on top of each other
      for (let guard = 0; guard < 50 && get().nodes.some((n) => Math.abs(n.position.x - pos.x) < 200 && Math.abs(n.position.y - pos.y) < 90); guard++) pos.y += 120;
      const node: FlowNode = { id, type: "omni", position: pos, data: { type, typeVersion: def.version, name: uniqueName(def.name, names), config: defaultConfig(def) }, selected: true };
      mutate((s) => {
        let edges = s.edges;
        if (from && !def.trigger) {
          const fromDef = s.catalog.get(from.data.type);
          if (fromDef && (fromDef.outputs.length || fromDef.hasDynamicOutputs)) edges = addEdge({ id: uid("e"), source: from.id, sourceHandle: fromHandle, target: id, targetHandle: "in-0" }, edges);
        }
        return { nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), node], edges, selectedId: id };
      });
      try {
        const recent = JSON.parse(localStorage.getItem("omni:recentNodes") ?? "[]").filter((t: string) => t !== type);
        localStorage.setItem("omni:recentNodes", JSON.stringify([type, ...recent].slice(0, 8)));
      } catch {
        /* storage unavailable */
      }
      return id;
    },
    addComment(position) {
      mutate((s) => ({ nodes: [...s.nodes, { id: `comment:${uid("c")}`, type: "comment", position, data: { text: "Add a note…" }, style: { width: 220 }, zIndex: -1 } as AnyNode] }));
    },
    updateNodeData(id, patch) {
      mutate((s) => ({ nodes: s.nodes.map((n) => (n.id === id && n.type === "omni" ? { ...n, data: { ...(n as FlowNode).data, ...patch } } : n)) }), true, true);
    },
    updateConfig(id, key, value) {
      mutate((s) => ({ nodes: s.nodes.map((n) => (n.id === id && n.type === "omni" ? { ...n, data: { ...(n as FlowNode).data, config: { ...(n as FlowNode).data.config, [key]: value } } } : n)) }), true, true);
    },
    updateComment(id, text) {
      mutate((s) => ({ nodes: s.nodes.map((n) => (n.id === id && n.type === "comment" ? { ...n, data: { ...n.data, text } } : n)) }), true, true);
    },
    showOutput(id) {
      set((s) => ({ selectedId: id, outputFocus: id, nodes: s.nodes.map((n) => ({ ...n, selected: n.id === id })) }));
    },
    select(id) {
      set((s) => ({ selectedId: id, nodes: s.nodes.map((n) => ({ ...n, selected: n.id === id })) }));
    },
    deleteSelected() {
      const ids = new Set(get().nodes.filter((n) => n.selected).map((n) => n.id));
      const edgeSel = get().edges.some((e) => e.selected);
      if (!ids.size && !edgeSel) return;
      mutate((s) => ({ nodes: s.nodes.filter((n) => !ids.has(n.id)), edges: s.edges.filter((e) => !e.selected && !ids.has(e.source) && !ids.has(e.target)), selectedId: null }));
    },
    duplicateSelected() {
      get().copySelected();
      get().paste();
    },
    copySelected() {
      const nodes = get().nodes.filter((n) => n.selected);
      if (!nodes.length) return;
      const ids = new Set(nodes.map((n) => n.id));
      const clip = { nodes: structuredClone(nodes), edges: structuredClone(get().edges.filter((e) => ids.has(e.source) && ids.has(e.target))) };
      set({ clipboard: clip });
      try {
        navigator.clipboard?.writeText(JSON.stringify({ ominiflow: "clipboard", ...clip }));
      } catch {
        /* clipboard permission denied */
      }
    },
    paste() {
      const clip = get().clipboard;
      if (!clip || get().readOnly) return;
      const map = new Map<string, string>();
      const names = new Set(get().nodes.filter((n) => n.type === "omni").map((n) => (n as FlowNode).data.name));
      const nodes = clip.nodes.map((n) => {
        const id = n.type === "comment" ? `comment:${uid("c")}` : uid();
        map.set(n.id, id);
        const copy = { ...structuredClone(n), id, selected: true, position: { x: n.position.x + 40, y: n.position.y + 40 } } as AnyNode;
        if (copy.type === "omni") {
          copy.data = { ...copy.data, name: uniqueName((copy as FlowNode).data.name, names) };
          names.add((copy as FlowNode).data.name);
        }
        return copy;
      });
      const edges = clip.edges.map((e) => ({ ...e, id: uid("e"), source: map.get(e.source)!, target: map.get(e.target)!, selected: false }));
      mutate((s) => ({ nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), ...nodes], edges: [...s.edges, ...edges] }));
      set({ clipboard: { nodes: nodes.map((n) => ({ ...n, selected: false })), edges } });
    },
    selectAll() {
      set((s) => ({ nodes: s.nodes.map((n) => ({ ...n, selected: true })) }));
    },
    groupSelected(label) {
      const ids = new Set(get().nodes.filter((n) => n.selected && n.type === "omni").map((n) => n.id));
      if (!ids.size) return;
      const colors = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6"];
      const g = { id: uid("g"), label, color: colors[get().groups.length % colors.length] };
      mutate((s) => ({ groups: [...s.groups, g], nodes: s.nodes.map((n) => (ids.has(n.id) ? { ...n, data: { ...n.data, groupId: g.id } } : n)) as AnyNode[] }));
    },
    setDisabled(ids, disabled) {
      const set = new Set(ids);
      mutate((s) => ({ nodes: s.nodes.map((n) => (set.has(n.id) && n.type === "omni" ? { ...n, data: { ...(n as FlowNode).data, disabled } } : n)) as AnyNode[] }));
    },
    disconnectNode(id) {
      if (!get().edges.some((e) => e.source === id || e.target === id)) return;
      mutate((s) => ({ edges: s.edges.filter((e) => e.source !== id && e.target !== id) }));
    },
    deleteNodes(ids) {
      const set = new Set(ids);
      mutate((s) => ({ nodes: s.nodes.filter((n) => !set.has(n.id)), edges: s.edges.filter((e) => !set.has(e.source) && !set.has(e.target)), selectedId: s.selectedId && set.has(s.selectedId) ? null : s.selectedId }));
    },
    deleteEdge(id) {
      mutate((s) => ({ edges: s.edges.filter((e) => e.id !== id) }));
    },
    insertOnEdge(edgeId, type) {
      const s0 = get();
      const edge = s0.edges.find((e) => e.id === edgeId);
      const def = s0.catalog.get(type);
      if (!edge || !def || def.trigger || s0.readOnly) return null;
      const src = s0.nodes.find((n) => n.id === edge.source);
      const dst = s0.nodes.find((n) => n.id === edge.target);
      if (!src || !dst) return null;
      get().commit();
      const names = new Set(s0.nodes.filter((n) => n.type === "omni").map((n) => (n as FlowNode).data.name));
      const id = uid();
      const node: FlowNode = {
        id,
        type: "omni",
        position: { x: (src.position.x + dst.position.x) / 2, y: (src.position.y + dst.position.y) / 2 + 90 },
        data: { type, typeVersion: def.version, name: uniqueName(def.name, names), config: defaultConfig(def) },
        selected: true,
      };
      set((s) => ({
        nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), node],
        edges: [
          ...s.edges.filter((e) => e.id !== edgeId),
          { id: uid("e"), source: edge.source, sourceHandle: edge.sourceHandle ?? "out-0", target: id, targetHandle: "in-0" },
          ...(def.outputs.length || def.hasDynamicOutputs ? [{ id: uid("e"), source: id, sourceHandle: "out-0", target: edge.target, targetHandle: edge.targetHandle ?? "in-0" }] : []),
        ],
        selectedId: id,
        dirty: true,
      }));
      return id;
    },
    ungroupSelected() {
      mutate((s) => ({ nodes: s.nodes.map((n) => (n.selected && n.type === "omni" ? { ...n, data: { ...n.data, groupId: undefined } } : n)) as AnyNode[] }));
    },
    layout() {
      const def = get().definition();
      const laid = autoLayout(def as any);
      const pos = new Map(laid.nodes.map((n) => [n.id, n.position]));
      mutate((s) => ({ nodes: s.nodes.map((n) => (pos.has(n.id) ? { ...n, position: pos.get(n.id)! } : n)) }));
    },
    setName(name) {
      set({ name, dirty: true });
    },
    setSettings(settings) {
      mutate(() => ({ settings }));
    },
    setIssues(issues) {
      set({ issues });
    },
    markSaved() {
      set({ dirty: false });
    },
    definition() {
      const s = get();
      return toDefinition(s.nodes, s.edges, { settings: s.settings, groups: s.groups, name: s.name });
    },
    resetRun(executionId) {
      set({ run: { ...emptyRun(), executionId, status: executionId ? "QUEUED" : null } });
    },
    patchRun(p) {
      set((s) => ({ run: { ...s.run, ...p } }));
    },
    setNodeRun(id, info) {
      set((s) => ({ run: { ...s.run, nodes: { ...s.run.nodes, [id]: info } } }));
    },
  };
});
