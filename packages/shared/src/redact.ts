const SENSITIVE_KEY = /pass(word)?|secret|token|api[-_]?key|authorization|cookie|private[-_]?key|client[-_]?secret|credential/i;

/**
 * Deep-copy a value with sensitive-looking keys masked and any known secret
 * strings replaced. Used before persisting execution data and logs.
 */
export function redact(value: unknown, secrets: string[] = [], depth = 0): unknown {
  if (depth > 20) return "[depth limit]";
  if (typeof value === "string") {
    let out = value;
    for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join("[REDACTED]");
    return out;
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, secrets, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) && (typeof v === "string" || typeof v === "number") ? "[REDACTED]" : redact(v, secrets, depth + 1);
    }
    return out;
  }
  return value;
}

/** Collect string leaves of a credential object so they can be scrubbed from logs. */
export function secretStrings(data: Record<string, unknown>): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string" && v.length >= 4) out.push(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(data);
  return out;
}

/** Truncate large payloads stored in execution history. */
const fmtBytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} chars`);

function shrink(v: unknown, maxStr: number, maxArr: number, depth: number): unknown {
  if (typeof v === "string") return v.length > maxStr ? `${v.slice(0, Math.min(120, maxStr))}… [${fmtBytes(v.length)} not stored]` : v;
  if (Array.isArray(v)) {
    const out = v.slice(0, maxArr).map((x) => shrink(x, maxStr, maxArr, depth + 1));
    if (v.length > maxArr) out.push(`… ${v.length - maxArr} more items not stored`);
    return out;
  }
  if (v && typeof v === "object") {
    if (depth > 30) return "[nested too deep]";
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = shrink(x, maxStr, maxArr, depth + 1);
    return out;
  }
  return v;
}

/**
 * Keep stored data under `maxBytes` while preserving its shape: long strings (base64, HTML…) are shortened first,
 * then long arrays — so `image.url` etc. stay mappable in the editor. Only as a last resort is a preview stub stored.
 */
export function truncateForStorage(value: unknown, maxBytes = 512 * 1024): unknown {
  const s = JSON.stringify(value ?? null);
  if (s.length <= maxBytes) return value;
  for (const [maxStr, maxArr] of [[8192, 1000], [2048, 200], [512, 50], [128, 10]] as const) {
    const r = shrink(value, maxStr, maxArr, 0);
    if (JSON.stringify(r ?? null).length <= maxBytes) {
      if (r && typeof r === "object" && !Array.isArray(r)) (r as Record<string, unknown>).__truncated = true;
      return r;
    }
  }
  return { __truncated: true, bytes: s.length, preview: s.slice(0, 2000) };
}
