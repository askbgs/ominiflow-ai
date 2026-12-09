import { prisma, type ExecutionStatus } from "@ominiflow/database";
import { assertAiQuota, loadCredentialData, readFile, recordUsage, saveFile } from "@ominiflow/core";
import { getRegistry } from "@ominiflow/nodes";
import { channels, enqueueResume, isCancelRequested, publish, redis, type ExecutionJob } from "@ominiflow/queue";
import { createLogger, redact, safeFetch, secretStrings, truncateForStorage } from "@ominiflow/shared";
import { runWorkflow, workflowDefinitionSchema, type EngineState, type NodeRunRecord, type RunResult } from "@ominiflow/workflow-engine";

const log = createLogger("worker.execution");
const TERMINAL: ExecutionStatus[] = ["SUCCESS", "FAILED", "CANCELLED"];
const DEFAULT_TIMEOUT = Number(process.env.EXECUTION_TIMEOUT_MS ?? 15 * 60_000);

/**
 * Execute (or resume) one execution. Idempotent: terminal executions are ignored, and a
 * job retried after a worker crash continues from the last persisted node checkpoint.
 */
export async function processExecution(job: ExecutionJob): Promise<void> {
  const exe = await prisma.execution.findUnique({
    where: { id: job.executionId },
    include: { workflow: true, version: true },
  });
  if (!exe) return log.warn("execution not found", { executionId: job.executionId });
  if (TERMINAL.includes(exe.status)) return;
  if (job.kind === "resume" && exe.status !== "WAITING") return; // stale timer / duplicate resume

  const publishEvt = (evt: Record<string, unknown>) =>
    Promise.all([publish(channels.execution(exe.id), evt), publish(channels.workspace(exe.workspaceId), evt)]).catch(() => undefined);

  const finalize = async (status: ExecutionStatus, data: Record<string, unknown> = {}) => {
    const finishedAt = new Date();
    const started = exe.startedAt ?? finishedAt;
    await prisma.execution.update({
      where: { id: exe.id },
      data: { status, finishedAt, durationMs: finishedAt.getTime() - started.getTime(), waitUntil: null, ...data },
    });
    await publishEvt({ type: "execution.finished", executionId: exe.id, workflowId: exe.workflowId, status, error: (data.error as any)?.message });
  };

  if (job.kind === "resume" && job.timeout) {
    return finalize("FAILED", { error: { message: "Wait timed out before the execution was resumed" } });
  }

  const parsed = workflowDefinitionSchema.safeParse(exe.version?.definition ?? exe.draftDefinition);
  if (!parsed.success) return finalize("FAILED", { error: { message: "Stored workflow definition is invalid", details: parsed.error.flatten() } });
  const def = parsed.data;
  const registry = getRegistry();

  // Plan enforcement for AI nodes at run time
  if (def.nodes.some((n) => !n.disabled && registry.get(n.type, n.typeVersion)?.requiresFeature === "ai")) {
    try {
      await assertAiQuota(exe.workspaceId);
    } catch (e) {
      return finalize("FAILED", { error: { message: (e as Error).message } });
    }
  }

  const rawState = (exe.state ?? {}) as Partial<EngineState> & { startNodeId?: string | null };
  const hasCheckpoint = Boolean(rawState.completed && Object.keys(rawState.completed).length);
  const startedAt = exe.startedAt ?? new Date();
  await prisma.execution.update({ where: { id: exe.id }, data: { status: "RUNNING", startedAt } });
  exe.startedAt = startedAt;
  await publishEvt({ type: "execution.started", executionId: exe.id, workflowId: exe.workflowId });

  const secrets: string[] = [];
  let aiTokens = 0;
  const staticData = { ...((exe.workflow.staticData as Record<string, unknown>) ?? {}) };
  const staticBefore = JSON.stringify(staticData);
  const ac = new AbortController();
  const timeoutMs = def.settings?.executionTimeoutMs ?? DEFAULT_TIMEOUT;
  const timer = setTimeout(() => ac.abort(new Error(`Execution timed out after ${timeoutMs}ms`)), timeoutMs);
  let checkpoint: EngineState | null = null;
  const completedSoFar: EngineState["completed"] = { ...(rawState.completed ?? {}) };

  const saveNode = async (rec: NodeRunRecord) => {
    // Truncate per item (never the whole array) so history keeps its [port][item] shape.
    const clean = (ports: unknown[][]) =>
      ports.map((p) => {
        const items = (p ?? []).slice(0, 1000).map((j) => truncateForStorage(redact(j, secrets), 256 * 1024));
        if ((p ?? []).length > 1000) items.push({ __truncated: true, note: `${p.length - 1000} more items not stored` });
        return items;
      });
    const statusMap = { success: "SUCCESS", failed: "FAILED", skipped: "SKIPPED", waiting: "WAITING" } as const;
    const data = {
      nodeName: rec.nodeName,
      nodeType: rec.nodeType,
      status: statusMap[rec.status],
      input: clean(rec.input.map((p) => p.map((i) => i.json))) as object,
      output: clean(rec.outputs.map((p) => (p ?? []).map((i) => i.json))) as object,
      error: rec.error ? (redact(rec.error, secrets) as object) : undefined,
      attempts: rec.attempts,
      startedAt: new Date(rec.startedAt),
      finishedAt: new Date(rec.finishedAt),
      durationMs: rec.durationMs,
    };
    await prisma.executionNode.upsert({
      where: { executionId_nodeId: { executionId: exe.id, nodeId: rec.nodeId } },
      update: data,
      create: { executionId: exe.id, nodeId: rec.nodeId, ...data },
    });
  };

  let result: RunResult;
  try {
    result = await runWorkflow({
      definition: def,
      registry,
      workflow: { id: exe.workflowId, name: exe.workflow.name, workspaceId: exe.workspaceId },
      execution: { id: exe.id, isTest: exe.isTest, mode: exe.triggerType.toLowerCase() },
      startNodeId: rawState.startNodeId ?? undefined,
      triggerItems: rawState.triggerItems,
      triggerPayload: (exe.triggerPayload as Record<string, unknown>) ?? null,
      state: hasCheckpoint || rawState.waiting ? (rawState as EngineState) : undefined,
      resumeItems: job.kind === "resume" && job.external ? (job.resumeItems ?? [{ json: {} }]) : undefined,
      signal: ac.signal,
      maxParallel: 4,
      services: {
        async getCredential(node, slot) {
          const id = node.credentials?.[slot];
          if (!id) throw new Error(`No credential selected for "${node.name}"`);
          const data = await loadCredentialData(exe.workspaceId, id);
          secrets.push(...secretStrings(data));
          return data;
        },
        http: (url, o) => safeFetch(url, { method: o.method, headers: o.headers, body: o.body, timeoutMs: o.timeoutMs, maxRedirects: o.maxRedirects, maxResponseBytes: o.maxResponseBytes, responseEncoding: o.responseEncoding, signal: o.signal }),
        reportAiUsage(nodeId, u) {
          aiTokens += u.inputTokens + u.outputTokens;
          recordUsage(exe.workspaceId, "AI_TOKENS", u.inputTokens + u.outputTokens, exe.id, { nodeId, provider: u.provider, model: u.model }).catch(() => undefined);
        },
        staticData,
        readFile: (idOrUrl) => readFile(exe.workspaceId, idOrUrl),
        saveFile: async (nodeId, data, o) => {
          const f = await saveFile({ workspaceId: exe.workspaceId, executionId: exe.id, name: o.name, mimeType: o.mimeType, data });
          return { id: f.id, url: f.url, name: f.name, mimeType: f.mimeType, size: f.size };
        },
      },
      hooks: {
        async onNodeStart(node) {
          await prisma.executionNode.upsert({
            where: { executionId_nodeId: { executionId: exe.id, nodeId: node.id } },
            update: { status: "RUNNING", startedAt: new Date(), finishedAt: null, error: undefined },
            create: { executionId: exe.id, nodeId: node.id, nodeName: node.name, nodeType: node.type, status: "RUNNING", startedAt: new Date() },
          });
          await publishEvt({ type: "node.started", executionId: exe.id, nodeId: node.id });
        },
        async onNodeFinish(rec) {
          await saveNode(rec);
          if (rec.status !== "failed" && rec.status !== "waiting") completedSoFar[rec.nodeId] = { status: rec.status, outputs: rec.outputs };
          // checkpoint after every node so a crashed worker resumes instead of re-running side effects
          checkpoint = {
            v: 1,
            startNodeId: rawState.startNodeId ?? def.nodes.find((n) => registry.get(n.type, n.typeVersion)?.trigger)?.id ?? "",
            triggerItems: rawState.triggerItems ?? [{ json: {} }],
            completed: completedSoFar,
          };
          await prisma.execution.update({ where: { id: exe.id }, data: { state: truncateForStorage(checkpoint, 5 * 1024 * 1024) as object } });
          await publishEvt({
            type: "node.finished",
            executionId: exe.id,
            nodeId: rec.nodeId,
            status: rec.status,
            durationMs: rec.durationMs,
            itemCount: rec.outputs.reduce((a, p) => a + (p?.length ?? 0), 0),
            error: rec.error?.message,
          });
        },
        onLog(level, message, nodeId, data) {
          prisma.executionLog
            .create({ data: { executionId: exe.id, level, message: String(redact(message, secrets)), nodeId, data: data ? (redact(data, secrets) as object) : undefined } })
            .catch(() => undefined);
          publishEvt({ type: "log", executionId: exe.id, level, message, nodeId });
        },
        isCancelled: () => isCancelRequested(exe.id),
      },
    });
  } catch (e) {
    clearTimeout(timer);
    log.error("engine crashed", { executionId: exe.id, error: (e as Error).message });
    return finalize("FAILED", { error: { message: (e as Error).message } });
  } finally {
    clearTimeout(timer);
  }

  if (JSON.stringify(staticData) !== staticBefore) {
    await prisma.workflow.update({ where: { id: exe.workflowId }, data: { staticData: staticData as object } });
  }

  const nodesExecuted = exe.nodesExecuted + result.nodesExecuted;
  const state = truncateForStorage(result.state, 5 * 1024 * 1024) as object;

  // Sync webhook responses
  if (result.webhookResponse || result.status !== "waiting") {
    const resp = result.webhookResponse ?? {
      status: result.status === "success" ? 200 : 500,
      body: result.status === "success" ? result.lastOutput.map((i) => i.json).slice(0, 100) : { error: result.error?.message ?? result.status },
    };
    const safe = redact(resp, secrets);
    await redis().set(`omini:whresp:${exe.id}`, JSON.stringify(safe), "EX", 300);
    await publish(channels.webhookResponse(exe.id), safe);
  }

  switch (result.status) {
    case "success":
      await finalize("SUCCESS", { state, nodesExecuted });
      break;
    case "cancelled":
      await finalize("CANCELLED", { state, nodesExecuted, error: { message: "Cancelled by user" } });
      break;
    case "failed":
      await finalize("FAILED", { state, nodesExecuted, error: redact(result.error, secrets) as object });
      break;
    case "waiting": {
      const seq = Object.keys(result.state.completed).length;
      const w = result.state.waiting!;
      await prisma.execution.update({ where: { id: exe.id }, data: { status: "WAITING", state, nodesExecuted, waitUntil: result.waitUntil ?? null } });
      if (w.external) {
        if (result.waitUntil) await enqueueResume(exe.id, { at: result.waitUntil, timeout: true, seq });
      } else {
        await enqueueResume(exe.id, { at: result.waitUntil ?? new Date(), seq });
      }
      await publishEvt({ type: "execution.waiting", executionId: exe.id, workflowId: exe.workflowId, waitUntil: result.waitUntil, external: Boolean(w.external) });
      break;
    }
  }
  log.info("execution processed", { executionId: exe.id, status: result.status, nodesExecuted, aiTokens });
}
