/** Execution node input/output is `[port][item]`. Older records may hold a `{__truncated}` object instead: normalize. */
export function asPorts(v: unknown): unknown[][] {
  if (!Array.isArray(v)) return v && typeof v === "object" ? [[v]] : [];
  return v.map((p) => (Array.isArray(p) ? p : p === null || p === undefined ? [] : [p]));
}
