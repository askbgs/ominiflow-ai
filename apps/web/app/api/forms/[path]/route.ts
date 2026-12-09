import { NextResponse, type NextRequest } from "next/server";
import { AppError, createExecution } from "@ominiflow/core";
import { channels, publish, rateLimit, redis } from "@ominiflow/queue";
import { clientIp } from "@/lib/server/api";
import { resolveHook } from "@/lib/server/webhooks";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ path: string }> };

async function load(path: string) {
  const isTest = path.startsWith("test-");
  const r = await resolveHook(isTest ? path.slice(5) : path, isTest);
  if (r.node.type !== "trigger.form") throw new AppError("Form not found", 404);
  return { ...r, isTest };
}

const err = (e: unknown) =>
  e instanceof AppError ? NextResponse.json({ error: e.message }, { status: e.status }) : (console.error(e), NextResponse.json({ error: "Internal error" }, { status: 500 }));

export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    const { node } = await load((await params).path);
    const c = node.config as Record<string, any>;
    return NextResponse.json({ title: c.title, description: c.description ?? "", fields: c.formFields ?? [], successMessage: c.successMessage ?? "Thanks!" });
  } catch (e) {
    return err(e);
  }
}

export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const rl = await rateLimit(`form:${clientIp(req)}`, 20, 60);
    if (!rl.allowed) throw new AppError("Too many submissions, try again in a minute", 429);
    const { node, wf, def, isTest } = await load((await params).path);
    const c = node.config as Record<string, any>;
    const input = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const values: Record<string, unknown> = {};
    const errors: Record<string, string> = {};
    for (const f of (c.formFields ?? []) as { name: string; label: string; type: string; required?: boolean; options?: string[] }[]) {
      let v = input[f.name];
      if (typeof v === "string") v = v.trim().slice(0, 10_000);
      if ((v === undefined || v === "") && f.required) errors[f.name] = `${f.label} is required`;
      else if (v !== undefined && v !== "") {
        if (f.type === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v))) errors[f.name] = "Enter a valid email";
        if (f.type === "number" && Number.isNaN(Number(v))) errors[f.name] = "Enter a number";
        if (f.type === "select" && f.options && !f.options.includes(String(v))) errors[f.name] = "Choose one of the options";
        values[f.name] = f.type === "number" ? Number(v) : v;
      }
    }
    if (Object.keys(errors).length) return NextResponse.json({ error: "Please fix the highlighted fields", fields: errors }, { status: 400 });
    const payload = { ...values, submittedAt: new Date().toISOString() };
    const exe = await createExecution({
      workspaceId: wf.workspaceId,
      workflowId: wf.id,
      versionId: isTest ? null : wf.activeVersionId,
      draftDefinition: isTest ? { ...def, name: wf.name } : undefined,
      isTest,
      triggerType: "FORM",
      startNodeId: node.id,
      triggerPayload: payload,
      triggerItems: [{ json: payload }],
    });
    if (isTest) {
      // One test event per "listen", like n8n: stop listening and hand the run to the editor.
      await redis().del(`omini:testlisten:${wf.id}`);
      await publish(channels.testWebhook(wf.id), { executionId: exe.id, nodeId: node.id });
    }
    return NextResponse.json({ ok: true, message: c.successMessage ?? "Thanks!", executionId: exe.id });
  } catch (e) {
    return err(e);
  }
}
