import { describe, expect, it } from "vitest";
import { evaluateExpression, ExpressionError, resolveTemplate, checkTemplateSyntax, safeFn, resolveJsonTemplate, looksLikeJsonTemplate } from "@ominiflow/workflow-engine";

const scope = {
  $json: { customer: { name: "Ada", email: "ada@example.com", tags: ["vip", "b2b"] }, total: 42, items: [1, 2, 3] },
  $node: { "HTTP Request": { json: { id: 7 } } },
  $workflow: { id: "wf-1" },
  $execution: { id: "ex-1" },
  $now: "2026-12-08T09:30:00.000Z",
};

describe("expression language", () => {
  it("resolves paths and node references", () => {
    expect(resolveTemplate("{{ $json.customer.name }}", scope)).toBe("Ada");
    expect(resolveTemplate('{{ $node["HTTP Request"].json.id }}', scope)).toBe(7);
    expect(resolveTemplate("{{ $workflow.id }}/{{ $execution.id }}", scope)).toBe("wf-1/ex-1");
    expect(resolveTemplate("{{ $json.customer.tags[1] }}", scope)).toBe("b2b");
    expect(resolveTemplate("{{ $json.items[-1] }}", scope)).toBe(3);
  });

  it("keeps raw types for single expressions and stringifies in templates", () => {
    expect(resolveTemplate("{{ $json.total }}", scope)).toBe(42);
    expect(resolveTemplate("Total: {{ $json.total }}", scope)).toBe("Total: 42");
    expect(resolveTemplate("{{ $json.customer.tags }}", scope)).toEqual(["vip", "b2b"]);
    expect(resolveTemplate("x={{ $json.missing }}", scope)).toBe("x=");
  });

  it("supports operators, ternary, nullish and literals", () => {
    expect(evaluateExpression("$json.total > 40 && $json.total < 50", scope)).toBe(true);
    expect(evaluateExpression("$json.total >= 100 ? 'big' : 'small'", scope)).toBe("small");
    expect(evaluateExpression("$json.nope ?? 'fallback'", scope)).toBe("fallback");
    expect(evaluateExpression("($json.total + 8) * 2 % 7", scope)).toBe(2);
    expect(evaluateExpression("[1, 'a', {b: 2}]", scope)).toEqual([1, "a", { b: 2 }]);
    expect(evaluateExpression("$json?.customer?.missing?.deep", scope)).toBeUndefined();
  });

  it("supports helpers and whitelisted methods", () => {
    expect(evaluateExpression("upper($json.customer.name)", scope)).toBe("ADA");
    expect(evaluateExpression("$json.customer.email.split('@')[1]", scope)).toBe("example.com");
    expect(evaluateExpression("$json.customer.tags.join(', ')", scope)).toBe("vip, b2b");
    expect(evaluateExpression("sum($json.items)", scope)).toBe(6);
    expect(evaluateExpression("formatDate($now, 'yyyy-MM-dd HH:mm', 'Asia/Colombo')", scope)).toBe("2026-12-08 15:00");
    expect(evaluateExpression("round(10 / 3, 2)", scope)).toBe(3.33);
    expect(evaluateExpression("get($json, 'customer.name')", scope)).toBe("Ada");
  });

  it("blocks prototype access, globals and arbitrary calls", () => {
    expect(() => evaluateExpression("$json.constructor", scope)).toThrow(ExpressionError);
    expect(() => evaluateExpression("$json['__proto__']", scope)).toThrow(ExpressionError);
    expect(() => evaluateExpression("process.env", scope)).toThrow(/Unknown identifier/);
    expect(() => evaluateExpression("globalThis", scope)).toThrow(/Unknown identifier/);
    expect(() => evaluateExpression("require('fs')", scope)).toThrow();
    expect(() => evaluateExpression("$json.customer.name.constructor('return process')()", scope)).toThrow();
    expect(() => evaluateExpression("''.big()", scope)).toThrow(/not a callable/);
    expect(evaluateExpression("$json.toString", scope)).toBeUndefined();
  });

  it("only calls functions explicitly marked safe", () => {
    const evil = () => "pwned";
    expect(() => evaluateExpression("$fn()", { $fn: evil })).toThrow(/callable/);
    expect(evaluateExpression("$fn()", { $fn: safeFn(() => "ok") })).toBe("ok");
  });

  it("bounds runaway expressions", () => {
    const big = Array.from({ length: 3000 }, () => "1").join(" + ");
    expect(() => evaluateExpression(big, scope, { maxSteps: 1000 })).toThrow(/too complex/);
    expect(() => evaluateExpression("'a'.repeat(1000000)", scope)).toThrow();
  });

  it("validates syntax", () => {
    expect(checkTemplateSyntax("{{ $json.a + }}")).toBeTruthy();
    expect(checkTemplateSyntax("{{ $json.a ")).toMatch(/closing/);
    expect(checkTemplateSyntax("ok {{ $json['a}}b'] }}")).toBeNull();
  });
});

describe("JSON templates (n8n-style JSON fields)", () => {
  const scope = { $json: { name: 'Gowry "G"', n: 3, tags: ["a", "b"], image: { url: "https://x/y.png" }, empty: null }, $node: {} };
  it("inserts values as JSON outside strings and as text inside strings", () => {
    expect(resolveJsonTemplate('{"name": {{ $json.name }}, "count": {{ $json.n }}, "tags": {{ $json.tags }}, "img": {{ $json.image }}}', scope)).toEqual({ name: 'Gowry "G"', count: 3, tags: ["a", "b"], img: { url: "https://x/y.png" } });
    expect(resolveJsonTemplate('{"msg": "Hi {{ $json.name }}, see {{ $json.image.url }}"}', scope)).toEqual({ msg: 'Hi Gowry "G", see https://x/y.png' });
    expect(resolveJsonTemplate('[{{ $json.n }}, "{{ $json.missing }}", {{ $json.missing }}]', scope)).toEqual([3, "", null]);
  });
  it("reports where the JSON is broken", () => {
    expect(() => resolveJsonTemplate('{"a": {{ $json.n }},}', scope)).toThrow(/Invalid JSON.*line 1/);
  });
  it("only treats object/array text as JSON", () => {
    expect(looksLikeJsonTemplate("{{ $json }}")).toBe(false);
    expect(looksLikeJsonTemplate(' {"a": 1}')).toBe(true);
    expect(looksLikeJsonTemplate("[1]")).toBe(true);
    expect(looksLikeJsonTemplate("hello")).toBe(false);
  });
});
