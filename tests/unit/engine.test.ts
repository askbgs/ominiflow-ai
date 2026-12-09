import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineNode, NodeOperationError } from "@ominiflow/node-sdk";
import { runWorkflow, validateWorkflow, type WorkflowDefinition, type NodeRunRecord } from "@ominiflow/workflow-engine";
import { createRegistry } from "@ominiflow/nodes";

const registry = createRegistry();
let flaky = 0;
registry.register(
  defineNode({
    type: "test.flaky",
    version: 1,
    name: "Flaky",
    description: "fails twice",
    category: "utility",
    icon: "X",
    inputs: [{ name: "main" }],
    outputs: [{ name: "main" }],
    fields: [],
    configSchema: z.object({}).passthrough(),
    async execute(ctx) {
      flaky++;
      if (flaky < 3) throw new NodeOperationError("temporary failure", undefined, true);
      return { outputs: [ctx.items] };
    },
  }),
);

const services = {
  getCredential: async () => ({}),
  http: async () => {
    throw new Error("no network in unit tests");
  },
};

const base = (def: WorkflowDefinition, extra: Partial<Parameters<typeof runWorkflow>[0]> = {}) =>
  runWorkflow({
    definition: def,
    registry,
    workflow: { id: "wf", name: "Test", workspaceId: "ws" },
    execution: { id: "ex", isTest: true, mode: "manual" },
    services,
    sleep: async () => undefined,
    ...extra,
  });

const n = (id: string, type: string, config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, typeVersion: 1, name: id, position: { x: 0, y: 0 }, config, ...extra });
const e = (source: string, target: string, sh = "out-0", th = "in-0") => ({ source, target, sourceHandle: sh, targetHandle: th });

describe("workflow engine", () => {
  it("runs a linear workflow and passes data with expressions", async () => {
    const def = {
      nodes: [
        n("start", "trigger.manual", { sampleData: [{ name: "ada", qty: 2 }, { name: "bob", qty: 5 }] }),
        n("set", "data.set", { fields: [{ name: "upper", value: "{{ upper($json.name) }}" }, { name: "double", value: "{{ $json.qty * 2 }}", type: "number" }] }),
      ],
      edges: [e("start", "set")],
    };
    const r = await base(def);
    expect(r.status).toBe("success");
    expect(r.lastOutput.map((i) => i.json)).toEqual([
      { name: "ada", qty: 2, upper: "ADA", double: 4 },
      { name: "bob", qty: 5, upper: "BOB", double: 10 },
    ]);
  });

  it("branches with IF and skips the empty branch", async () => {
    const records: NodeRunRecord[] = [];
    const def = {
      nodes: [
        n("start", "trigger.manual", { sampleData: [{ v: 10 }, { v: 1 }] }),
        n("if", "logic.if", { conditions: { combinator: "and", conditions: [{ left: "{{ $json.v }}", operator: "gt", right: 5 }] } }),
        n("big", "data.set", { fields: [{ name: "size", value: "big" }] }),
        n("small", "data.set", { fields: [{ name: "size", value: "small" }] }),
        n("none", "logic.noop"),
        n("filter", "logic.filter", { conditions: { conditions: [{ left: "{{ $json.v }}", operator: "gt", right: 100 }] } }),
      ],
      edges: [e("start", "if"), e("if", "big", "out-0"), e("if", "small", "out-1"), e("start", "filter"), e("filter", "none")],
    };
    const r = await base(def, { hooks: { onNodeFinish: (rec) => void records.push(rec) } });
    expect(r.status).toBe("success");
    const by = Object.fromEntries(records.map((x) => [x.nodeId, x]));
    expect(by.big.outputs[0].map((i) => i.json.v)).toEqual([10]);
    expect(by.small.outputs[0].map((i) => i.json.v)).toEqual([1]);
    expect(by.none.status).toBe("skipped");
  });

  it("merges branches, references other nodes and switches", async () => {
    const def = {
      nodes: [
        n("start", "trigger.manual", { sampleData: { id: 1, score: 55 } }),
        n("a", "data.set", { fields: [{ name: "from", value: "a" }], keepOnlySet: true }),
        n("b", "data.set", { fields: [{ name: "fromStart", value: '{{ $node["start"].json.id }}' }], keepOnlySet: true }),
        n("m", "logic.merge", { mode: "position" }),
        n("sw", "logic.switch", { rules: [{ left: '{{ $node["start"].json.score }}', operator: "gte", right: 80 }, { left: '{{ $node["start"].json.score }}', operator: "gte", right: 50 }] }),
        n("hot", "logic.noop"),
        n("warm", "logic.noop"),
        n("cold", "logic.noop"),
      ],
      edges: [e("start", "a"), e("start", "b"), e("a", "m", "out-0", "in-0"), e("b", "m", "out-0", "in-1"), e("m", "sw"), e("sw", "hot", "out-0"), e("sw", "warm", "out-1"), e("sw", "cold", "out-2")],
    };
    expect(validateWorkflow(def, registry).ok).toBe(true);
    const seen: Record<string, NodeRunRecord> = {};
    const r = await base(def, { hooks: { onNodeFinish: (rec) => void (seen[rec.nodeId] = rec) } });
    expect(r.status).toBe("success");
    expect(seen.m.outputs[0][0].json).toEqual({ from: "a", fromStart: 1 });
    expect(seen.warm.status).toBe("success");
    expect(seen.hot.status).toBe("skipped");
    expect(seen.cold.status).toBe("skipped");
  });

  it("loops over arrays, batches and aggregates", async () => {
    const def = {
      nodes: [
        n("start", "trigger.manual", { sampleData: { orders: [{ total: 5 }, { total: 7 }, { total: 9 }] } }),
        n("loop", "logic.loop", { field: "orders" }),
        n("batch", "logic.splitInBatches", { batchSize: 2 }),
        n("agg", "data.aggregate", { operation: "sum", field: "total", outputField: "revenue" }),
      ],
      edges: [e("start", "loop"), e("loop", "agg"), e("loop", "batch")],
    };
    const seen: Record<string, NodeRunRecord> = {};
    const r = await base(def, { hooks: { onNodeFinish: (rec) => void (seen[rec.nodeId] = rec) } });
    expect(r.status).toBe("success");
    expect(seen.loop.outputs[0]).toHaveLength(3);
    expect(seen.batch.outputs[0].map((i) => (i.json.items as unknown[]).length)).toEqual([2, 1]);
    expect(seen.agg.outputs[0][0].json.revenue).toBe(21);
  });

  it("retries with backoff then succeeds", async () => {
    flaky = 0;
    const def = {
      nodes: [n("start", "trigger.manual"), n("f", "test.flaky", {}, { settings: { retryOnFail: true, maxTries: 3, retryBackoffMs: 10 } })],
      edges: [e("start", "f")],
    };
    const r = await base(def);
    expect(r.status).toBe("success");
    expect(flaky).toBe(3);
  });

  it("fails on errors, or continues when continueOnFail is set", async () => {
    const def = {
      nodes: [n("start", "trigger.manual"), n("stop", "logic.stopAndError", { message: "Bad input {{ $workflow.id }}" })],
      edges: [e("start", "stop")],
    };
    const r = await base(def);
    expect(r.status).toBe("failed");
    expect(r.error?.message).toBe("Bad input wf");
    expect(r.error?.nodeName).toBe("stop");

    const def2 = { ...def, nodes: [def.nodes[0], { ...def.nodes[1], settings: { continueOnFail: true } }] };
    const r2 = await base(def2);
    expect(r2.status).toBe("success");
    expect(r2.lastOutput[0].json.error).toBe("Bad input wf");
  });

  it("enforces node timeouts", async () => {
    const def = {
      nodes: [n("start", "trigger.manual"), n("d", "logic.delay", { ms: 5000 }, { settings: { timeoutMs: 100 } })],
      edges: [e("start", "d")],
    };
    const r = await base(def);
    expect(r.status).toBe("failed");
    expect(r.error?.message).toMatch(/timed out/);
  });

  it("persists wait state and resumes from checkpoint", async () => {
    const def = {
      nodes: [
        n("start", "trigger.manual", { sampleData: { x: 1 } }),
        n("w", "logic.wait", { mode: "duration", amount: 2, unit: "hours" }),
        n("after", "data.set", { fields: [{ name: "resumed", value: true, type: "boolean" }] }),
      ],
      edges: [e("start", "w"), e("w", "after")],
    };
    const first = await base(def);
    expect(first.status).toBe("waiting");
    expect(first.waitUntil!.getTime()).toBeGreaterThan(Date.now() + 3_500_000);
    const snapshot = JSON.parse(JSON.stringify(first.state)); // must survive persistence
    const second = await base(def, { state: snapshot });
    expect(second.status).toBe("success");
    expect(second.lastOutput[0].json).toEqual({ x: 1, resumed: true });
  });

  it("resumes external waits with the provided payload", async () => {
    const def = {
      nodes: [n("start", "trigger.manual"), n("w", "logic.wait", { mode: "webhook" }), n("if", "logic.if", { conditions: { conditions: [{ left: "{{ $json.approved }}", operator: "isTrue" }] } })],
      edges: [e("start", "w"), e("w", "if")],
    };
    const first = await base(def);
    expect(first.status).toBe("waiting");
    expect(first.state.waiting?.external).toBe(true);
    const seen: Record<string, NodeRunRecord> = {};
    const r = await base(def, { state: first.state, resumeItems: [{ json: { approved: true } }], hooks: { onNodeFinish: (rec) => void (seen[rec.nodeId] = rec) } });
    expect(r.status).toBe("success");
    expect(seen.if.outputs[0]).toHaveLength(1);
  });

  it("supports cancellation between nodes", async () => {
    const def = { nodes: [n("start", "trigger.manual"), n("a", "logic.noop"), n("b", "logic.noop")], edges: [e("start", "a"), e("a", "b")] };
    let calls = 0;
    const r = await base(def, { hooks: { isCancelled: () => ++calls > 1 } });
    expect(r.status).toBe("cancelled");
  });

  it("passes disabled nodes through", async () => {
    const def = {
      nodes: [n("start", "trigger.manual", { sampleData: { a: 1 } }), n("stop", "logic.stopAndError", { message: "x" }, { disabled: true })],
      edges: [e("start", "stop")],
    };
    const r = await base(def);
    expect(r.status).toBe("success");
    expect(r.lastOutput[0].json).toEqual({ a: 1 });
  });

  it("parses CSV, JSON and XML", async () => {
    const def = {
      nodes: [
        n("start", "trigger.manual", { sampleData: { csv: 'name,city\n"Smith, J",Colombo\nAda,"Trinco"', js: '{"k":[1,2]}', xml: "<rss><item><t>A</t></item><item><t>B</t></item></rss>" } }),
        n("csv", "data.csv", { field: "csv" }),
        n("pj", "data.parseJson", { field: "js", target: "parsed" }),
        n("xml", "data.xml", { field: "xml", target: "doc" }),
      ],
      edges: [e("start", "csv"), e("start", "pj"), e("start", "xml")],
    };
    const seen: Record<string, NodeRunRecord> = {};
    await base(def, { hooks: { onNodeFinish: (rec) => void (seen[rec.nodeId] = rec) } });
    expect(seen.csv.outputs[0].map((i) => i.json)).toEqual([{ name: "Smith, J", city: "Colombo" }, { name: "Ada", city: "Trinco" }]);
    expect(seen.pj.outputs[0][0].json.parsed).toEqual({ k: [1, 2] });
    expect((seen.xml.outputs[0][0].json.doc as any).rss.item[1].t).toBe("B");
  });
});

describe("workflow validation", () => {
  it("detects unknown nodes, cycles, bad ports and missing triggers", () => {
    const v = validateWorkflow(
      {
        nodes: [n("a", "logic.noop"), n("b", "logic.noop"), n("c", "does.notExist")],
        edges: [e("a", "b"), e("b", "a"), e("a", "b", "out-3")],
      },
      registry,
      { mode: "publish" },
    );
    expect(v.ok).toBe(false);
    const codes = v.issues.map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(["unknown_node", "cycle", "bad_port", "no_trigger"]));
    expect(v.unknownNodeTypes).toEqual(["does.notExist"]);
  });

  it("reports missing credentials and invalid expressions", () => {
    const v = validateWorkflow(
      {
        nodes: [n("t", "trigger.manual"), n("db", "db.postgres", { operation: "select", table: "users" }), n("s", "data.set", { fields: [{ name: "x", value: "{{ $json. }}" }] })],
        edges: [e("t", "db"), e("db", "s")],
      },
      registry,
      { mode: "publish" },
    );
    expect(v.missingCredentials).toHaveLength(1);
    expect(v.issues.some((i) => i.code === "expression")).toBe(true);
  });

  it("allows expressions where typed numbers are expected", () => {
    const v = validateWorkflow({ nodes: [n("t", "trigger.manual"), n("d", "logic.delay", { ms: "{{ $json.wait }}" })], edges: [e("t", "d")] }, registry);
    expect(v.issues.filter((i) => i.severity === "error")).toEqual([]);
  });
});

describe("JSON parameters with {{ }} values", () => {
  it("JSON Transform builds real JSON from a template typed as text", async () => {
    const { createRegistry } = await import("@ominiflow/nodes");
    const { runWorkflow } = await import("@ominiflow/workflow-engine");
    const seen: Record<string, any> = {};
    const r = await runWorkflow({
      definition: {
        nodes: [
          { id: "t", type: "trigger.manual", typeVersion: 1, name: "t", position: { x: 0, y: 0 }, config: { sampleData: { customer: { name: 'Ada "A"', tags: ["vip"] }, total: 42 } } },
          { id: "j", type: "data.jsonTransform", typeVersion: 1, name: "j", position: { x: 0, y: 0 }, config: { template: '{\n  "who": {{ $json.customer.name }},\n  "total": {{ $json.total }},\n  "tags": {{ $json.customer.tags }},\n  "msg": "Hi {{ $json.customer.name }}, you owe {{ $json.total }}"\n}' } },
        ],
        edges: [{ source: "t", target: "j", sourceHandle: "out-0", targetHandle: "in-0" }],
      },
      registry: createRegistry(),
      workflow: { id: "wf", name: "w", workspaceId: "ws" },
      execution: { id: "ex", isTest: true, mode: "manual" },
      services: { getCredential: async () => ({}), http: async () => { throw new Error("no http"); } },
      hooks: { onNodeFinish: (rec) => void (seen[rec.nodeId] = rec) },
      sleep: async () => undefined,
    });
    expect(r.status).toBe("success");
    expect(seen.j.outputs[0][0].json).toEqual({ who: 'Ada "A"', total: 42, tags: ["vip"], msg: 'Hi Ada "A", you owe 42' });
  });
});
