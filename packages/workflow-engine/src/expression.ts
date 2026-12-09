/**
 * Safe expression language for {{ ... }} templates.
 *
 * - Hand-written tokenizer + Pratt parser + tree-walking interpreter. No eval / Function.
 * - Only data reachable from the supplied scope is visible; there are no globals.
 * - Property access is limited to own properties of plain objects/arrays/strings,
 *   and prototype-related keys are rejected.
 * - Only whitelisted helper functions and string/array/number methods can be called.
 * - Evaluation is bounded by a step budget to prevent runaway expressions.
 */

export class ExpressionError extends Error {
  constructor(message: string, public readonly expression?: string) {
    super(message);
    this.name = "ExpressionError";
  }
}

// ------------------------------------------------------------------ tokenizer

type Tok =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "id"; v: string }
  | { t: "op"; v: string }
  | { t: "eof" };

const OPS = ["===", "!==", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "<", ">", "+", "-", "*", "/", "%", "!", "?", ":", ".", ",", "(", ")", "[", "]", "{", "}"];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = src.slice(i).match(/^(\d+\.?\d*(e[+-]?\d+)?|\.\d+)/i)!;
      out.push({ t: "num", v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      let s = "";
      while (j < src.length && src[j] !== c) {
        if (src[j] === "\\") {
          const n = src[j + 1];
          s += n === "n" ? "\n" : n === "t" ? "\t" : n === "r" ? "\r" : n;
          j += 2;
        } else s += src[j++];
      }
      if (j >= src.length) throw new ExpressionError("Unterminated string literal", src);
      out.push({ t: "str", v: s });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const m = src.slice(i).match(/^[A-Za-z_$][A-Za-z0-9_$]*/)!;
      out.push({ t: "id", v: m[0] });
      i += m[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new ExpressionError(`Unexpected character '${c}'`, src);
    out.push({ t: "op", v: op });
    i += op.length;
  }
  out.push({ t: "eof" });
  return out;
}

// ------------------------------------------------------------------ parser

type Node =
  | { k: "lit"; v: unknown }
  | { k: "id"; name: string }
  | { k: "member"; obj: Node; prop: Node; computed: boolean; optional: boolean }
  | { k: "call"; callee: Node; args: Node[] }
  | { k: "unary"; op: string; arg: Node }
  | { k: "bin"; op: string; l: Node; r: Node }
  | { k: "cond"; test: Node; then: Node; else: Node }
  | { k: "arr"; items: Node[] }
  | { k: "obj"; props: [string, Node][] };

const BIN_PREC: Record<string, number> = {
  "??": 2, "||": 3, "&&": 4,
  "==": 5, "!=": 5, "===": 5, "!==": 5,
  "<": 6, ">": 6, "<=": 6, ">=": 6,
  "+": 7, "-": 7, "*": 8, "/": 8, "%": 8,
};

class Parser {
  private p = 0;
  constructor(private toks: Tok[], private src: string) {}
  private peek() { return this.toks[this.p]; }
  private next() { return this.toks[this.p++]; }
  private isOp(v: string) { const t = this.peek(); return t.t === "op" && t.v === v; }
  private expect(v: string) {
    if (!this.isOp(v)) throw new ExpressionError(`Expected '${v}'`, this.src);
    this.p++;
  }
  parse(): Node {
    const n = this.expr(0);
    if (this.peek().t !== "eof") throw new ExpressionError("Unexpected token after expression", this.src);
    return n;
  }
  private expr(minPrec: number): Node {
    let left = this.unary();
    for (;;) {
      const t = this.peek();
      if (t.t === "op" && t.v === "?" && minPrec <= 1) {
        this.next();
        const then = this.expr(0);
        this.expect(":");
        const els = this.expr(1);
        left = { k: "cond", test: left, then, else: els };
        continue;
      }
      if (t.t !== "op" || !(t.v in BIN_PREC)) break;
      const prec = BIN_PREC[t.v];
      if (prec < minPrec) break;
      this.next();
      const right = this.expr(prec + 1);
      left = { k: "bin", op: t.v, l: left, r: right };
    }
    return left;
  }
  private unary(): Node {
    if (this.isOp("!") || this.isOp("-") || this.isOp("+")) {
      const op = (this.next() as { v: string }).v;
      return { k: "unary", op, arg: this.unary() };
    }
    return this.postfix(this.primary());
  }
  private postfix(node: Node): Node {
    for (;;) {
      if (this.isOp(".") || this.isOp("?.")) {
        const optional = (this.next() as { v: string }).v === "?.";
        if (optional && this.isOp("[")) {
          this.next();
          const prop = this.expr(0);
          this.expect("]");
          node = { k: "member", obj: node, prop, computed: true, optional };
          continue;
        }
        const id = this.next();
        if (id.t !== "id") throw new ExpressionError("Expected property name", this.src);
        node = { k: "member", obj: node, prop: { k: "lit", v: id.v }, computed: false, optional };
      } else if (this.isOp("[")) {
        this.next();
        const prop = this.expr(0);
        this.expect("]");
        node = { k: "member", obj: node, prop, computed: true, optional: false };
      } else if (this.isOp("(")) {
        this.next();
        const args: Node[] = [];
        if (!this.isOp(")")) {
          do args.push(this.expr(0)); while (this.isOp(",") && this.next());
        }
        this.expect(")");
        node = { k: "call", callee: node, args };
      } else return node;
    }
  }
  private primary(): Node {
    const t = this.next();
    if (t.t === "num" || t.t === "str") return { k: "lit", v: t.v };
    if (t.t === "id") {
      if (t.v === "true") return { k: "lit", v: true };
      if (t.v === "false") return { k: "lit", v: false };
      if (t.v === "null") return { k: "lit", v: null };
      if (t.v === "undefined") return { k: "lit", v: undefined };
      return { k: "id", name: t.v };
    }
    if (t.t === "op" && t.v === "(") {
      const e = this.expr(0);
      this.expect(")");
      return e;
    }
    if (t.t === "op" && t.v === "[") {
      const items: Node[] = [];
      if (!this.isOp("]")) do items.push(this.expr(0)); while (this.isOp(",") && this.next());
      this.expect("]");
      return { k: "arr", items };
    }
    if (t.t === "op" && t.v === "{") {
      const props: [string, Node][] = [];
      if (!this.isOp("}")) {
        do {
          const key = this.next();
          if (key.t !== "id" && key.t !== "str") throw new ExpressionError("Expected object key", this.src);
          this.expect(":");
          props.push([String(key.v), this.expr(0)]);
        } while (this.isOp(",") && this.next());
      }
      this.expect("}");
      return { k: "obj", props };
    }
    throw new ExpressionError("Unexpected token", this.src);
  }
}

// ------------------------------------------------------------------ interpreter

const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"]);

const STRING_METHODS = new Set(["toUpperCase", "toLowerCase", "trim", "trimStart", "trimEnd", "split", "includes", "startsWith", "endsWith", "replace", "replaceAll", "slice", "substring", "indexOf", "lastIndexOf", "padStart", "padEnd", "charAt", "toString", "concat", "repeat", "at"]);
const ARRAY_METHODS = new Set(["join", "includes", "slice", "indexOf", "lastIndexOf", "concat", "at", "toString"]);
const NUMBER_METHODS = new Set(["toFixed", "toString", "toPrecision"]);

/** Functions marked safe may be called from expressions. */
const SAFE_FNS = new WeakSet<Function>();
export function safeFn<T extends Function>(fn: T): T {
  SAFE_FNS.add(fn);
  return fn;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (v === null || typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

function getProp(obj: unknown, key: unknown): unknown {
  const k = typeof key === "number" ? key : String(key);
  if (typeof k === "string" && FORBIDDEN_KEYS.has(k)) throw new ExpressionError(`Access to '${k}' is not allowed`);
  if (obj === null || obj === undefined) return undefined;
  if (typeof obj === "string") {
    if (k === "length") return obj.length;
    if (typeof k === "number" || /^\d+$/.test(k)) return obj[Number(k)];
    return undefined;
  }
  if (Array.isArray(obj)) {
    if (k === "length") return obj.length;
    if (typeof k === "number" || /^-?\d+$/.test(String(k))) {
      const n = Number(k);
      return obj[n < 0 ? obj.length + n : n];
    }
    return undefined;
  }
  if (isPlainObject(obj)) {
    return Object.prototype.hasOwnProperty.call(obj, k) ? obj[k as string] : undefined;
  }
  return undefined;
}

export interface EvalOptions {
  maxSteps?: number;
}

function interpret(node: Node, scope: Record<string, unknown>, budget: { steps: number }): unknown {
  if (--budget.steps < 0) throw new ExpressionError("Expression too complex");
  switch (node.k) {
    case "lit":
      return node.v;
    case "id": {
      if (FORBIDDEN_KEYS.has(node.name)) throw new ExpressionError(`'${node.name}' is not allowed`);
      if (Object.prototype.hasOwnProperty.call(scope, node.name)) return scope[node.name];
      if (Object.prototype.hasOwnProperty.call(HELPERS, node.name)) return HELPERS[node.name];
      throw new ExpressionError(`Unknown identifier '${node.name}'`);
    }
    case "member": {
      const obj = interpret(node.obj, scope, budget);
      if (obj == null && node.optional) return undefined;
      const key = node.computed ? interpret(node.prop, scope, budget) : (node.prop as { v: unknown }).v;
      return getProp(obj, key);
    }
    case "call": {
      const args = node.args.map((a) => interpret(a, scope, budget));
      if (node.callee.k === "member") {
        const obj = interpret(node.callee.obj, scope, budget);
        const name = String(node.callee.computed ? interpret(node.callee.prop, scope, budget) : (node.callee.prop as { v: unknown }).v);
        if (typeof obj === "string" && STRING_METHODS.has(name)) {
          if ((name === "replace" || name === "replaceAll") && args.some((a) => typeof a !== "string"))
            throw new ExpressionError(`${name}() accepts string arguments only`);
          if (name === "repeat" && Number(args[0]) > 10_000) throw new ExpressionError("repeat() count too large");
          return (String.prototype as any)[name].apply(obj, args);
        }
        if (Array.isArray(obj) && ARRAY_METHODS.has(name)) return (Array.prototype as any)[name].apply(obj, args);
        if (typeof obj === "number" && NUMBER_METHODS.has(name)) return (Number.prototype as any)[name].apply(obj, args);
        const fn = getProp(obj, name);
        if (typeof fn === "function" && SAFE_FNS.has(fn)) return fn(...args);
        throw new ExpressionError(`'${name}' is not a callable function`);
      }
      const fn = interpret(node.callee, scope, budget);
      if (typeof fn === "function" && SAFE_FNS.has(fn)) return fn(...args);
      throw new ExpressionError("Expression is not a callable function");
    }
    case "unary": {
      const v = interpret(node.arg, scope, budget);
      if (node.op === "!") return !v;
      if (node.op === "-") return -(v as number);
      return +(v as number);
    }
    case "bin": {
      if (node.op === "&&") return interpret(node.l, scope, budget) && interpret(node.r, scope, budget);
      if (node.op === "||") return interpret(node.l, scope, budget) || interpret(node.r, scope, budget);
      if (node.op === "??") return interpret(node.l, scope, budget) ?? interpret(node.r, scope, budget);
      const l = interpret(node.l, scope, budget) as any;
      const r = interpret(node.r, scope, budget) as any;
      switch (node.op) {
        case "+": {
          const res = l + r;
          if (typeof res === "string" && res.length > 1_000_000) throw new ExpressionError("String too large");
          return res;
        }
        case "-": return l - r;
        case "*": return l * r;
        case "/": return l / r;
        case "%": return l % r;
        case "==": return l == r;
        case "!=": return l != r;
        case "===": return l === r;
        case "!==": return l !== r;
        case "<": return l < r;
        case ">": return l > r;
        case "<=": return l <= r;
        case ">=": return l >= r;
      }
      throw new ExpressionError(`Unknown operator ${node.op}`);
    }
    case "cond":
      return interpret(node.test, scope, budget) ? interpret(node.then, scope, budget) : interpret(node.else, scope, budget);
    case "arr":
      return node.items.map((i) => interpret(i, scope, budget));
    case "obj": {
      const o: Record<string, unknown> = {};
      for (const [k, v] of node.props) {
        if (FORBIDDEN_KEYS.has(k)) throw new ExpressionError(`Key '${k}' is not allowed`);
        o[k] = interpret(v, scope, budget);
      }
      return o;
    }
  }
}

// ------------------------------------------------------------------ helpers

const toDate = (v: unknown): Date => {
  if (v instanceof Date) return v;
  if (typeof v === "number") return new Date(v);
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw new ExpressionError(`Invalid date: ${String(v)}`);
  return d;
};

/** Format a date with tokens yyyy MM dd HH mm ss in an IANA timezone. */
export function formatDate(value: unknown, pattern = "yyyy-MM-dd HH:mm:ss", timeZone = "UTC"): string {
  const d = toDate(value);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, weekday: "short",
    }).formatToParts(d).map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return pattern
    .replace(/yyyy/g, parts.year)
    .replace(/MM/g, parts.month)
    .replace(/dd/g, parts.day)
    .replace(/HH/g, hour)
    .replace(/mm/g, parts.minute)
    .replace(/ss/g, parts.second)
    .replace(/EEE/g, parts.weekday);
}

const num = (v: unknown) => (typeof v === "number" ? v : Number(v));

export const HELPERS: Record<string, unknown> = Object.freeze({
  // strings
  upper: safeFn((s: unknown) => String(s ?? "").toUpperCase()),
  lower: safeFn((s: unknown) => String(s ?? "").toLowerCase()),
  trim: safeFn((s: unknown) => String(s ?? "").trim()),
  capitalize: safeFn((s: unknown) => { const x = String(s ?? ""); return x.charAt(0).toUpperCase() + x.slice(1); }),
  replace: safeFn((s: unknown, a: unknown, b: unknown) => String(s ?? "").split(String(a)).join(String(b ?? ""))),
  split: safeFn((s: unknown, sep: unknown = ",") => String(s ?? "").split(String(sep))),
  truncate: safeFn((s: unknown, n: unknown = 100) => { const x = String(s ?? ""); return x.length > num(n) ? x.slice(0, num(n)) + "…" : x; }),
  urlEncode: safeFn((s: unknown) => encodeURIComponent(String(s ?? ""))),
  base64Encode: safeFn((s: unknown) => Buffer.from(String(s ?? ""), "utf8").toString("base64")),
  base64Decode: safeFn((s: unknown) => Buffer.from(String(s ?? ""), "base64").toString("utf8")),
  // types
  toNumber: safeFn((v: unknown) => num(v)),
  toString: safeFn((v: unknown) => (typeof v === "object" ? JSON.stringify(v) : String(v ?? ""))),
  toBoolean: safeFn((v: unknown) => v === true || v === "true" || v === 1 || v === "1"),
  json: safeFn((v: unknown) => JSON.stringify(v)),
  parseJson: safeFn((v: unknown) => JSON.parse(String(v))),
  isEmpty: safeFn((v: unknown) => v == null || v === "" || (Array.isArray(v) && v.length === 0) || (isPlainObject(v) && Object.keys(v).length === 0)),
  ifEmpty: safeFn((v: unknown, d: unknown) => (v == null || v === "" ? d : v)),
  coalesce: safeFn((...vs: unknown[]) => vs.find((v) => v != null && v !== "")),
  typeOf: safeFn((v: unknown) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v)),
  // math
  round: safeFn((v: unknown, d: unknown = 0) => { const f = 10 ** num(d); return Math.round(num(v) * f) / f; }),
  floor: safeFn((v: unknown) => Math.floor(num(v))),
  ceil: safeFn((v: unknown) => Math.ceil(num(v))),
  abs: safeFn((v: unknown) => Math.abs(num(v))),
  min: safeFn((...v: unknown[]) => Math.min(...(Array.isArray(v[0]) ? (v[0] as unknown[]) : v).map(num))),
  max: safeFn((...v: unknown[]) => Math.max(...(Array.isArray(v[0]) ? (v[0] as unknown[]) : v).map(num))),
  random: safeFn(() => Math.random()),
  // arrays & objects
  length: safeFn((v: unknown) => (Array.isArray(v) || typeof v === "string" ? v.length : isPlainObject(v) ? Object.keys(v).length : 0)),
  first: safeFn((v: unknown) => (Array.isArray(v) ? v[0] : undefined)),
  last: safeFn((v: unknown) => (Array.isArray(v) ? v[v.length - 1] : undefined)),
  sum: safeFn((v: unknown) => (Array.isArray(v) ? v.reduce((a: number, b) => a + num(b), 0) : 0)),
  avg: safeFn((v: unknown) => (Array.isArray(v) && v.length ? v.reduce((a: number, b) => a + num(b), 0) / v.length : 0)),
  unique: safeFn((v: unknown) => (Array.isArray(v) ? [...new Set(v)] : [])),
  pluck: safeFn((v: unknown, key: unknown) => (Array.isArray(v) ? v.map((x) => getProp(x, key)) : [])),
  compact: safeFn((v: unknown) => (Array.isArray(v) ? v.filter((x) => x != null && x !== "") : [])),
  flatten: safeFn((v: unknown) => (Array.isArray(v) ? v.flat() : [])),
  keys: safeFn((v: unknown) => (isPlainObject(v) ? Object.keys(v) : [])),
  values: safeFn((v: unknown) => (isPlainObject(v) ? Object.values(v) : [])),
  get: safeFn((obj: unknown, path: unknown, dflt?: unknown) => {
    let cur: unknown = obj;
    for (const part of String(path).split(".").filter(Boolean)) cur = getProp(cur, part);
    return cur === undefined ? dflt : cur;
  }),
  // dates
  now: safeFn(() => new Date().toISOString()),
  formatDate: safeFn((d: unknown, p?: unknown, tz?: unknown) => formatDate(d, p ? String(p) : undefined, tz ? String(tz) : undefined)),
  toISO: safeFn((d: unknown) => toDate(d).toISOString()),
  timestamp: safeFn((d?: unknown) => (d === undefined ? Date.now() : toDate(d).getTime())),
  addMinutes: safeFn((d: unknown, n: unknown) => new Date(toDate(d).getTime() + num(n) * 60_000).toISOString()),
  addHours: safeFn((d: unknown, n: unknown) => new Date(toDate(d).getTime() + num(n) * 3_600_000).toISOString()),
  addDays: safeFn((d: unknown, n: unknown) => new Date(toDate(d).getTime() + num(n) * 86_400_000).toISOString()),
  diffDays: safeFn((a: unknown, b: unknown) => (toDate(a).getTime() - toDate(b).getTime()) / 86_400_000),
});

export const HELPER_NAMES = Object.keys(HELPERS);

// ------------------------------------------------------------------ public API

const cache = new Map<string, Node>();
function compile(expr: string): Node {
  let ast = cache.get(expr);
  if (!ast) {
    ast = new Parser(tokenize(expr), expr).parse();
    if (cache.size > 5000) cache.clear();
    cache.set(expr, ast);
  }
  return ast;
}

export function evaluateExpression(expr: string, scope: Record<string, unknown>, opts: EvalOptions = {}): unknown {
  try {
    return interpret(compile(expr.trim()), scope, { steps: opts.maxSteps ?? 10_000 });
  } catch (e) {
    if (e instanceof ExpressionError) throw new ExpressionError(e.message, expr);
    throw new ExpressionError((e as Error).message, expr);
  }
}

export interface TemplateSegment {
  text?: string;
  expr?: string;
}

/** Split "Hello {{ $json.name }}!" into text and expression segments. */
/** Index of the `}}` closing the `{{` at `start` (string literals inside the expression are skipped). */
export function findTemplateEnd(input: string, start: number): number {
  let j = start + 2;
  let quote: string | null = null;
  for (; j < input.length; j++) {
    const c = input[j];
    if (quote) { if (c === "\\") j++; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "}" && input[j + 1] === "}") return j;
  }
  throw new ExpressionError("Missing closing '}}'", input);
}

export function parseTemplate(input: string): TemplateSegment[] {
  const segs: TemplateSegment[] = [];
  let i = 0;
  while (i < input.length) {
    const start = input.indexOf("{{", i);
    if (start === -1) { segs.push({ text: input.slice(i) }); break; }
    if (start > i) segs.push({ text: input.slice(i, start) });
    const j = findTemplateEnd(input, start);
    segs.push({ expr: input.slice(start + 2, j) });
    i = j + 2;
  }
  return segs;
}

export const hasExpression = (v: unknown): v is string => typeof v === "string" && v.includes("{{");

/**
 * Resolve a template string. A string that is exactly one {{ expression }}
 * returns the raw value (object, number…); otherwise results are concatenated.
 */
export function resolveTemplate(input: string, scope: Record<string, unknown>): unknown {
  if (!hasExpression(input)) return input;
  const segs = parseTemplate(input);
  if (segs.length === 1 && segs[0].expr !== undefined) return evaluateExpression(segs[0].expr, scope);
  return segs
    .map((s) => {
      if (s.text !== undefined) return s.text;
      const v = evaluateExpression(s.expr!, scope);
      return v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    })
    .join("");
}

/** Deep-resolve every string in a config value. */
export function resolveDeep(value: unknown, scope: Record<string, unknown>): unknown {
  if (typeof value === "string") return resolveTemplate(value, scope);
  if (Array.isArray(value)) return value.map((v) => resolveDeep(v, scope));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = resolveDeep(v, scope);
    return out;
  }
  return value;
}

/** Syntax check without evaluating — used by the editor and validators. */
export function checkTemplateSyntax(input: string): string | null {
  try {
    for (const s of parseTemplate(input)) if (s.expr !== undefined) compile(s.expr.trim());
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** True for JSON text (object/array literal) as opposed to a lone `{{ expression }}`. */
export const looksLikeJsonTemplate = (v: unknown): v is string => typeof v === "string" && /^\s*(\[|\{(?!\{))/.test(v);

/**
 * Resolve `{{ }}` inside JSON text, n8n-style, then parse it:
 *  - inside a JSON string  ("Hi {{ $json.name }}")  → the value is inserted as escaped text
 *  - outside a string      ({"n": {{ $json.n }}})    → the value is inserted as JSON (strings get quotes, objects stay objects)
 */
export function resolveJsonTemplate(input: string, scope: Record<string, unknown>, opts: EvalOptions = {}): unknown {
  let out = "";
  let inStr = false;
  let i = 0;
  while (i < input.length) {
    if (input[i] === "{" && input[i + 1] === "{") {
      const end = findTemplateEnd(input, i);
      const v = evaluateExpression(input.slice(i + 2, end), scope, opts);
      if (inStr) out += JSON.stringify(v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)).slice(1, -1);
      else out += v === undefined ? "null" : JSON.stringify(v) ?? "null";
      i = end + 2;
      continue;
    }
    const c = input[i];
    if (inStr) {
      if (c === "\\") { out += c + (input[i + 1] ?? ""); i += 2; continue; }
      if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    out += c;
    i++;
  }
  try {
    return JSON.parse(out);
  } catch (e) {
    throw new ExpressionError(`Invalid JSON: ${jsonErrorHint(out, e as Error)}`, input);
  }
}

/** "Unexpected token } in JSON at position 12" → adds line/column and a snippet. */
export function jsonErrorHint(text: string, e: Error): string {
  const m = /position (\d+)/.exec(e.message);
  const msg = e.message.replace(/^JSON\.parse: /, "").replace(/ in JSON at position \d+.*$/, "");
  if (!m) return msg;
  const pos = Number(m[1]);
  const before = text.slice(0, pos);
  const line = before.split("\n").length;
  const col = pos - before.lastIndexOf("\n");
  return `${msg} (line ${line}, column ${col}, near "${text.slice(Math.max(0, pos - 12), pos + 12).replace(/\s+/g, " ")}")`;
}
