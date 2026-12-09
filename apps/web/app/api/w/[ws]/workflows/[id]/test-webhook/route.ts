import { AppError, ensureWebhook } from "@ominiflow/core";
import { getRegistry } from "@ominiflow/nodes";
import { channels, createRedis, publish, redis } from "@ominiflow/queue";
import { workflowDefinitionSchema } from "@ominiflow/workflow-engine";
import { workspaceRoute } from "@/lib/server/api";
import { appUrl } from "@/lib/server/mail";
import { getWorkflow } from "@/lib/server/services/workflows";

export const dynamic = "force-dynamic";
const listenKey = (workflowId: string) => `omini:testlisten:${workflowId}`;

/** Start listening for one test event on the test webhook URLs (2 minutes). */
export const POST = workspaceRoute<{ ws: string; id: string }>({ role: "EDITOR" }, async ({ workspace, params }) => {
  const wf = await getWorkflow(workspace.id, params.id);
  const def = workflowDefinitionSchema.parse(wf.draft);
  const reg = getRegistry();
  const hooks = [];
  for (const n of def.nodes) {
    const kind = reg.get(n.type, n.typeVersion)?.trigger;
    if (kind === "webhook" || kind === "email" || kind === "form") {
      const h = await ensureWebhook(workspace.id, wf.id, n, true);
      hooks.push({
        nodeId: n.id,
        nodeName: n.name,
        kind,
        method: h.method,
        url: kind === "form" ? `${appUrl()}/form/test-${h.path}` : `${process.env.WEBHOOK_BASE_URL || appUrl()}/api/webhooks/test/${h.path}`,
      });
    }
  }
  if (!hooks.length) throw new AppError("This workflow has no webhook, form or email trigger", 400, "no_webhook");
  await redis().set(listenKey(wf.id), "1", "EX", 120);
  return { listening: true, expiresInSec: 120, webhooks: hooks };
});

/** Long-poll: resolves with the execution id when a test event arrives (or times out after 25 s). */
export const GET = workspaceRoute<{ ws: string; id: string }>({}, async ({ workspace, params }) => {
  const wf = await getWorkflow(workspace.id, params.id);
  const sub = createRedis();
  try {
    const result = await new Promise<{ executionId: string | null; nodeId: string | null }>((resolve) => {
      const none = { executionId: null, nodeId: null };
      const t = setTimeout(() => resolve(none), 25_000);
      sub.on("message", (_c, msg) => {
        clearTimeout(t);
        const m = JSON.parse(msg); // { stopped: true } → no execution
        resolve({ executionId: m.executionId ?? null, nodeId: m.nodeId ?? null });
      });
      sub.subscribe(channels.testWebhook(wf.id)).catch(() => resolve(none));
    });
    const listening = (await redis().exists(listenKey(wf.id))) === 1;
    return { ...result, listening };
  } finally {
    sub.disconnect();
  }
});

export const DELETE = workspaceRoute<{ ws: string; id: string }>({ role: "EDITOR" }, async ({ workspace, params }) => {
  const wf = await getWorkflow(workspace.id, params.id);
  await redis().del(listenKey(wf.id));
  // wake up any pending long-poll so the editor stops immediately
  await publish(channels.testWebhook(wf.id), { stopped: true });
  return { listening: false };
});
