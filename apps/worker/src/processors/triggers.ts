import { prisma } from "@ominiflow/database";
import { createExecution, loadCredentialData, nextRuns } from "@ominiflow/core";
import { getRegistry } from "@ominiflow/nodes";
import { redis, type TriggerJob } from "@ominiflow/queue";
import { createLogger, safeFetch } from "@ominiflow/shared";
import { workflowDefinitionSchema } from "@ominiflow/workflow-engine";

const log = createLogger("worker.triggers");

/**
 * Schedule ticks come from BullMQ job schedulers (one per Schedule row, keyed by id, so
 * restarts never create duplicates). A Redis SET NX per fire-minute guarantees a tick
 * cannot produce two executions even if a job is delivered twice.
 */
export async function processTrigger(job: TriggerJob, firedAt: number): Promise<void> {
  if (job.kind === "schedule") return runSchedule(job.scheduleId, firedAt);
  return runPoll(job.workflowId, job.nodeId);
}

async function runSchedule(scheduleId: string, firedAt: number) {
  const s = await prisma.schedule.findUnique({ where: { id: scheduleId }, include: { workflow: { include: { activeVersion: true } } } });
  if (!s || !s.enabled) return;
  const wf = s.workflow;
  if (wf.status !== "ACTIVE" || !wf.activeVersion || wf.deletedAt) return;
  const now = new Date();
  if (s.startAt && now < s.startAt) return;
  if (s.endAt && now > s.endAt) return;

  const minute = Math.floor(firedAt / 60_000);
  const lock = await redis().set(`omini:sched:${scheduleId}:${minute}`, "1", "EX", 3600, "NX");
  if (lock !== "OK") return log.warn("duplicate schedule tick suppressed", { scheduleId, minute });

  try {
    await createExecution({
      workspaceId: wf.workspaceId,
      workflowId: wf.id,
      versionId: wf.activeVersion.id,
      triggerType: "SCHEDULE",
      startNodeId: s.nodeId,
      triggerPayload: { scheduledAt: new Date(firedAt).toISOString(), timezone: s.timezone, cron: s.cron },
      triggerItems: [{ json: { timestamp: new Date(firedAt).toISOString(), timezone: s.timezone } }],
    });
  } catch (e) {
    log.error("schedule execution not created", { scheduleId, error: (e as Error).message });
  }
  await prisma.schedule.update({ where: { id: s.id }, data: { lastRunAt: now, nextRunAt: nextRuns(s.cron, s.timezone, 1)[0] } });
}

async function runPoll(workflowId: string, nodeId: string) {
  const wf = await prisma.workflow.findUnique({ where: { id: workflowId }, include: { activeVersion: true } });
  if (!wf || wf.status !== "ACTIVE" || !wf.activeVersion || wf.deletedAt) return;
  const def = workflowDefinitionSchema.parse(wf.activeVersion.definition);
  const node = def.nodes.find((n) => n.id === nodeId);
  if (!node) return;
  const nd = getRegistry().get(node.type, node.typeVersion);
  if (!nd?.poll) return;

  const lock = await redis().set(`omini:poll:${workflowId}:${nodeId}`, "1", "EX", 300, "NX");
  if (lock !== "OK") return; // a previous poll is still running

  try {
    const staticAll = (wf.staticData as Record<string, Record<string, unknown>>) ?? {};
    const staticData = { ...(staticAll[nodeId] ?? {}) };
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 120_000);
    const items = await nd
      .poll({
        config: node.config,
        staticData,
        signal: ac.signal,
        http: (url, o = {}) => safeFetch(url, { ...o, signal: ac.signal }),
        log: { info: (m) => log.info(m, { workflowId }), warn: (m) => log.warn(m, { workflowId }), error: (m) => log.error(m, { workflowId }) },
        getCredential: async (slot = "credential") => {
          const id = node.credentials?.[slot];
          if (!id) throw new Error(`No credential selected for "${node.name}"`);
          return loadCredentialData(wf.workspaceId, id) as any;
        },
      })
      .finally(() => clearTimeout(t));
    await prisma.workflow.update({ where: { id: wf.id }, data: { staticData: { ...staticAll, [nodeId]: staticData } as object } });
    if (items && items.length) {
      await createExecution({
        workspaceId: wf.workspaceId,
        workflowId: wf.id,
        versionId: wf.activeVersion.id,
        triggerType: "SCHEDULE",
        startNodeId: nodeId,
        triggerItems: items,
        triggerPayload: { polledAt: new Date().toISOString(), count: items.length },
      });
    }
  } catch (e) {
    log.error("poll failed", { workflowId, nodeId, error: (e as Error).message });
  } finally {
    await redis().del(`omini:poll:${workflowId}:${nodeId}`);
  }
}
