import {
  NodeOperationError,
  type AiUsage,
  type ExecutionContext,
  type HttpRequestOptions,
  type HttpResponse,
  type Item,
  type NodeOutput,
  type StoredFileRef,
  type WebhookResponseInstruction,
} from "@ominiflow/node-sdk";
import { portIndex, type WorkflowDefinition, type WorkflowNode } from "./definition";
import { jsonErrorHint, looksLikeJsonTemplate, resolveDeep, resolveJsonTemplate, resolveTemplate, safeFn } from "./expression";
import { buildGraph, reachableFrom } from "./graph";
import type { NodeRegistry } from "./registry";

export type NodeRunStatus = "success" | "failed" | "skipped" | "waiting";

export interface NodeRunError {
  message: string;
  details?: unknown;
  stack?: string;
}

export interface NodeRunRecord {
  nodeId: string;
  nodeName: string;
  nodeType: string;
  status: NodeRunStatus;
  input: Item[][];
  outputs: Item[][];
  error?: NodeRunError;
  attempts: number;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
}

export interface EngineState {
  v: 1;
  startNodeId: string;
  triggerItems: Item[];
  completed: Record<string, { status: NodeRunStatus; outputs: Item[][] }>;
  waiting?: { nodeId: string; until: string | null; external?: boolean; outputs: Item[][] };
}

export interface EngineServices {
  getCredential(node: WorkflowNode, slot: string): Promise<Record<string, unknown>>;
  http(url: string, options: HttpRequestOptions & { signal?: AbortSignal }): Promise<HttpResponse>;
  reportAiUsage?(nodeId: string, usage: AiUsage): void;
  saveFile?(nodeId: string, data: Uint8Array, options: { name: string; mimeType: string }): Promise<StoredFileRef>;
  readFile?(idOrUrl: string): Promise<{ id: string; name: string; mimeType: string; size: number; data: Uint8Array }>;
  staticData?: Record<string, unknown>;
}

export interface EngineHooks {
  onNodeStart?(node: WorkflowNode, input: Item[][]): void | Promise<void>;
  onNodeFinish?(record: NodeRunRecord): void | Promise<void>;
  onLog?(level: "info" | "warn" | "error", message: string, nodeId?: string, data?: unknown): void;
  /** Polled between node batches; return true to stop the run. */
  isCancelled?(): boolean | Promise<boolean>;
}

export interface RunOptions {
  definition: WorkflowDefinition;
  registry: NodeRegistry;
  workflow: { id: string; name: string; workspaceId: string };
  execution: { id: string; isTest: boolean; mode: string };
  /** Trigger node to start from. Defaults to the first trigger. */
  startNodeId?: string;
  triggerItems?: Item[];
  triggerPayload?: Record<string, unknown> | null;
  /** Resume from a checkpoint. */
  state?: EngineState;
  /** Items to emit from the waiting node when resumed externally. */
  resumeItems?: Item[];
  services: EngineServices;
  hooks?: EngineHooks;
  signal?: AbortSignal;
  defaultNodeTimeoutMs?: number;
  maxParallel?: number;
  /** Override for tests: how retries sleep. */
  sleep?: (ms: number) => Promise<void>;
}

export interface RunResult {
  status: "success" | "failed" | "waiting" | "cancelled";
  state: EngineState;
  error?: NodeRunError & { nodeId?: string; nodeName?: string };
  waitUntil?: Date | null;
  webhookResponse?: WebhookResponseInstruction;
  nodesExecuted: number;
  lastOutput: Item[];
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const toJsonSafe = (outputs: Item[][]): Item[][] =>
  JSON.parse(
    JSON.stringify(outputs, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  ) as Item[][];

function errorOf(e: unknown): NodeRunError {
  if (e instanceof NodeOperationError) return { message: e.message, details: e.details, stack: e.stack };
  if (e instanceof Error) return { message: e.message, stack: e.stack };
  return { message: String(e) };
}

export async function runWorkflow(opts: RunOptions): Promise<RunResult> {
  const { definition: def, registry, services, hooks = {} } = opts;
  const sleep = opts.sleep ?? defaultSleep;
  const graph = buildGraph(def);
  const byId = new Map(def.nodes.map((n) => [n.id, n]));

  const startNodeId =
    opts.state?.startNodeId ??
    opts.startNodeId ??
    def.nodes.find((n) => registry.get(n.type, n.typeVersion)?.trigger && !n.disabled)?.id;
  if (!startNodeId || !byId.has(startNodeId)) {
    throw new Error("Workflow has no trigger node to start from");
  }

  const state: EngineState = opts.state
    ? structuredClone(opts.state)
    : { v: 1, startNodeId, triggerItems: opts.triggerItems ?? [{ json: {} }], completed: {} };

  // Resume: the waiting node completes now.
  if (state.waiting) {
    const w = state.waiting;
    state.completed[w.nodeId] = {
      status: "success",
      outputs: opts.resumeItems ? [opts.resumeItems] : w.outputs,
    };
    delete state.waiting;
  }

  const reachable = reachableFrom(graph, startNodeId);
  const order = def.nodes.filter((n) => reachable.has(n.id)).map((n) => n.id);
  let nodesExecuted = 0;
  let lastOutput: Item[] = [];
  let webhookResponse: WebhookResponseInstruction | undefined;
  const parallel = def.settings?.parallelBranches !== false;
  const maxParallel = Math.max(1, opts.maxParallel ?? 4);

  const nodeRefs = (): Record<string, unknown> => {
    const refs: Record<string, unknown> = {};
    for (const [id, rec] of Object.entries(state.completed)) {
      const n = byId.get(id);
      if (!n) continue;
      const items = rec.outputs.find((o) => o && o.length) ?? [];
      refs[n.name] = {
        json: items[0]?.json ?? {},
        items: items.map((i) => i.json),
        outputs: rec.outputs.map((o) => (o ?? []).map((i) => i.json)),
        status: rec.status,
      };
    }
    return refs;
  };

  const now = new Date();
  const baseScope = {
    $workflow: { id: opts.workflow.id, name: opts.workflow.name },
    $execution: { id: opts.execution.id, mode: opts.execution.mode, isTest: opts.execution.isTest },
    $vars: { ...(def.settings?.variables ?? {}) },
    $trigger: opts.triggerPayload ?? {},
    $now: now.toISOString(),
    $today: now.toISOString().slice(0, 10),
  };

  const runNode = async (node: WorkflowNode): Promise<NodeRunRecord> => {
    const nd = registry.get(node.type, node.typeVersion);
    const started = new Date();
    const base = { nodeId: node.id, nodeName: node.name, nodeType: node.type, attempts: 0, startedAt: started.toISOString() };
    const finish = (r: Omit<NodeRunRecord, keyof typeof base | "finishedAt" | "durationMs"> & { attempts?: number }): NodeRunRecord => {
      const f = new Date();
      return { ...base, ...r, attempts: r.attempts ?? base.attempts, finishedAt: f.toISOString(), durationMs: f.getTime() - started.getTime() };
    };

    if (!nd) {
      return finish({ status: "failed", input: [], outputs: [], error: { message: `Node type ${node.type} v${node.typeVersion} is not installed` } });
    }
    const jsonFields = new Set(nd.fields.filter((f) => f.type === "json").map((f) => f.name));
    const parseJsonField = (name: string, text: string) => {
      try {
        return JSON.parse(text);
      } catch (e) {
        throw new NodeOperationError(`"${nd.fields.find((f) => f.name === name)?.label ?? name}" is not valid JSON: ${jsonErrorHint(text, e as Error)}`);
      }
    };

    // Gather inputs per port from completed upstream nodes.
    const inputs: Item[][] = nd.trigger ? [state.triggerItems] : nd.inputs.map(() => []);
    if (!nd.trigger) {
      for (const e of graph.incoming.get(node.id) ?? []) {
        const src = state.completed[e.source];
        if (!src) continue;
        const items = src.outputs[portIndex(e.sourceHandle)] ?? [];
        const tp = portIndex(e.targetHandle);
        if (!inputs[tp]) inputs[tp] = [];
        inputs[tp].push(...items);
      }
    }
    const items = inputs[0] ?? [];

    if (!nd.trigger && inputs.every((p) => p.length === 0)) {
      return finish({ status: "skipped", input: inputs, outputs: [] });
    }
    if (node.disabled) {
      return finish({ status: "success", input: inputs, outputs: [items] });
    }

    await hooks.onNodeStart?.(node, inputs);
    // Field defaults apply to any field the stored config leaves out (AI-generated, imported, older workflows).
    const config: Record<string, unknown> = { ...node.config };
    for (const f of nd.fields) {
      if (f.default !== undefined && f.type !== "credential" && config[f.name] === undefined) config[f.name] = structuredClone(f.default);
    }
    const refs = nodeRefs();
    const scopeFor = (i: number) => {
      const item = items[i] ?? items[0];
      return {
        ...baseScope,
        $node: refs,
        $json: item?.json ?? {},
        $item: item ?? { json: {} },
        $itemIndex: i,
        $input: {
          item: item?.json ?? {},
          all: safeFn(() => items.map((x) => x.json)),
          first: safeFn(() => items[0]?.json),
          last: safeFn(() => items[items.length - 1]?.json),
          count: items.length,
        },
        $items: items.map((x) => x.json),
      };
    };

    const settings = node.settings ?? {};
    const maxTries = settings.retryOnFail ? settings.maxTries ?? 3 : 1;
    const timeoutMs = settings.timeoutMs ?? opts.defaultNodeTimeoutMs ?? 300_000;
    const secrets: string[] = [];
    let lastErr: NodeRunError | undefined;

    for (let attempt = 1; attempt <= maxTries; attempt++) {
      base.attempts = attempt;
      if (opts.signal?.aborted) return finish({ status: "failed", input: inputs, outputs: [], error: { message: "Execution aborted" } });
      const ac = new AbortController();
      const onAbort = () => ac.abort(opts.signal?.reason);
      opts.signal?.addEventListener("abort", onAbort, { once: true });
      let timer: NodeJS.Timeout | undefined;
      try {
        const ctx: ExecutionContext = {
          workflow: opts.workflow,
          execution: opts.execution,
          node: { id: node.id, name: node.name, type: node.type },
          inputs,
          items,
          rawConfig: config,
          param: <T,>(name: string, itemIndex = 0) => {
            const v = config[name];
            // JSON fields typed as text with {{ }} inside → real JSON, not a string
            if (looksLikeJsonTemplate(v) && jsonFields.has(name)) return (v.includes("{{") ? resolveJsonTemplate(v, scopeFor(itemIndex)) : parseJsonField(name, v)) as T;
            return resolveDeep(v, scopeFor(itemIndex)) as T;
          },
          evaluate: (expr: string, itemIndex = 0) => resolveTemplate(expr, scopeFor(itemIndex)),
          getCredential: async <T,>(slot = "credential") => {
            const data = await services.getCredential(node, slot);
            for (const v of Object.values(data)) if (typeof v === "string" && v.length >= 4) secrets.push(v);
            return data as T;
          },
          hasCredential: (slot = "credential") => Boolean(node.credentials?.[slot]),
          http: (url, o) => services.http(url, { ...o, signal: ac.signal }),
          reportAiUsage: (u) => services.reportAiUsage?.(node.id, u),
          saveFile: async (data, o) => {
            if (!services.saveFile) throw new NodeOperationError("File storage is not available in this environment");
            return services.saveFile(node.id, data, o);
          },
          readFile: async (idOrUrl) => {
            if (!services.readFile) throw new NodeOperationError("File storage is not available in this environment");
            return services.readFile(idOrUrl);
          },
          staticData: services.staticData ?? {},
          trigger: opts.triggerPayload ?? null,
          log: {
            info: (m, d) => hooks.onLog?.("info", m, node.id, d),
            warn: (m, d) => hooks.onLog?.("warn", m, node.id, d),
            error: (m, d) => hooks.onLog?.("error", m, node.id, d),
          },
          signal: ac.signal,
          resumed: false,
        };
        const result = await Promise.race<NodeOutput>([
          nd.execute(ctx),
          new Promise<never>((_, rej) => {
            timer = setTimeout(() => {
              ac.abort();
              rej(new NodeOperationError(`Node timed out after ${timeoutMs}ms`, undefined, true));
            }, timeoutMs);
          }),
        ]);
        const outputs = toJsonSafe(result.outputs ?? []);
        if (result.webhookResponse && !webhookResponse) webhookResponse = result.webhookResponse;
        if (result.wait) {
          state.waiting = { nodeId: node.id, until: result.wait.until ? result.wait.until.toISOString() : null, external: result.wait.external, outputs };
          return finish({ status: "waiting", input: inputs, outputs });
        }
        return finish({ status: "success", input: inputs, outputs });
      } catch (e) {
        lastErr = errorOf(e);
        if (secrets.length) for (const s of secrets) lastErr.message = lastErr.message.split(s).join("[REDACTED]");
        hooks.onLog?.("warn", `Attempt ${attempt}/${maxTries} failed: ${lastErr.message}`, node.id);
        if (attempt < maxTries && !opts.signal?.aborted) {
          await sleep((settings.retryBackoffMs ?? 1000) * 2 ** (attempt - 1));
        }
      } finally {
        clearTimeout(timer);
        opts.signal?.removeEventListener("abort", onAbort);
      }
    }

    if (settings.continueOnFail) {
      return finish({
        status: "success",
        input: inputs,
        outputs: [items.length ? items.map((it, i) => ({ json: { ...it.json, error: lastErr!.message }, pairedItem: i })) : [{ json: { error: lastErr!.message } }]],
        error: lastErr,
      });
    }
    return finish({ status: "failed", input: inputs, outputs: [], error: lastErr });
  };

  for (;;) {
    if (opts.signal?.aborted || (await hooks.isCancelled?.())) {
      return { status: "cancelled", state, nodesExecuted, lastOutput, webhookResponse };
    }
    const ready = order.filter((id) => {
      if (state.completed[id]) return false;
      return (graph.incoming.get(id) ?? []).every((e) => !reachable.has(e.source) || state.completed[e.source]);
    });
    if (ready.length === 0) break;

    const batch = parallel ? ready.slice(0, maxParallel) : ready.slice(0, 1);
    const records = await Promise.all(batch.map((id) => runNode(byId.get(id)!)));

    let failed: NodeRunRecord | undefined;
    for (const rec of records) {
      if (rec.status !== "skipped") nodesExecuted++;
      await hooks.onNodeFinish?.(rec);
      if (rec.status === "failed") {
        failed ??= rec;
        state.completed[rec.nodeId] = { status: "failed", outputs: [] };
      } else if (rec.status !== "waiting") {
        state.completed[rec.nodeId] = { status: rec.status, outputs: rec.outputs };
        if (rec.status === "success") lastOutput = rec.outputs.find((o) => o?.length) ?? [];
      }
    }
    if (failed) {
      return {
        status: "failed",
        state,
        error: { ...failed.error!, nodeId: failed.nodeId, nodeName: failed.nodeName },
        nodesExecuted,
        lastOutput,
        webhookResponse,
      };
    }
    const waiting = state.waiting as EngineState["waiting"];
    if (waiting) {
      return {
        status: "waiting",
        state,
        waitUntil: waiting.until ? new Date(waiting.until) : null,
        nodesExecuted,
        lastOutput,
        webhookResponse,
      };
    }
  }

  return { status: "success", state, nodesExecuted, lastOutput, webhookResponse };
}
