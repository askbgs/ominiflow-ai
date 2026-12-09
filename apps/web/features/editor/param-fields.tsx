"use client";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Switch, Textarea } from "@/components/ui/input";
import { CredentialDialog } from "@/features/credentials/credential-dialog";
import { api } from "@/lib/client/api";
import { useWorkspace } from "@/lib/client/session";
import { ExpressionInput } from "./expression-input";
import { useEditor } from "./store";
import type { ParamField } from "./types";

export const OPERATORS = [
  ["equals", "is equal to"], ["notEquals", "is not equal to"], ["contains", "contains"], ["notContains", "does not contain"],
  ["startsWith", "starts with"], ["endsWith", "ends with"], ["gt", ">"], ["gte", ">="], ["lt", "<"], ["lte", "<="],
  ["isEmpty", "is empty"], ["isNotEmpty", "is not empty"], ["isTrue", "is true"], ["isFalse", "is false"], ["regex", "matches regex"],
];
const UNARY = new Set(["isEmpty", "isNotEmpty", "isTrue", "isFalse"]);
const TIMEZONES: string[] = typeof Intl !== "undefined" && "supportedValuesOf" in Intl ? (Intl as any).supportedValuesOf("timeZone") : ["Asia/Colombo", "UTC"];

type Col = { key: string; label: string; kind?: "expr" | "text" | "select" | "bool" | "csv"; options?: string[][]; width?: string };
/** Structured row editors for list-type parameters. */
const LIST_COLUMNS: Record<string, Col[]> = {
  rules: [{ key: "left", label: "Value", kind: "expr" }, { key: "operator", label: "Operator", kind: "select", options: OPERATORS }, { key: "right", label: "Compare to", kind: "expr" }, { key: "label", label: "Output label", kind: "text" }],
  operations: [{ key: "op", label: "Action", kind: "select", options: [["set", "Set"], ["rename", "Rename"], ["copy", "Copy"], ["remove", "Remove"]] }, { key: "field", label: "Field", kind: "text" }, { key: "value", label: "Value", kind: "expr" }, { key: "to", label: "Target field", kind: "text" }],
  mappings: [{ key: "from", label: "From path", kind: "text" }, { key: "to", label: "To path", kind: "text" }, { key: "default", label: "Default", kind: "text" }],
  where: [{ key: "column", label: "Column", kind: "text" }, { key: "operator", label: "Op", kind: "select", options: ["=", "!=", "<", "<=", ">", ">=", "LIKE", "ILIKE", "IS NULL", "IS NOT NULL"].map((o) => [o, o]) }, { key: "value", label: "Value", kind: "expr" }],
  tools: [{ key: "name", label: "Tool name", kind: "text" }, { key: "description", label: "What it does", kind: "text" }, { key: "method", label: "Method", kind: "select", options: [["GET", "GET"], ["POST", "POST"]] }, { key: "url", label: "URL", kind: "text" }],
  formFields: [{ key: "label", label: "Label", kind: "text" }, { key: "name", label: "Key", kind: "text" }, { key: "type", label: "Type", kind: "select", options: ["text", "email", "number", "textarea", "select"].map((o) => [o, o]) }, { key: "required", label: "Required", kind: "bool" }, { key: "options", label: "Options (comma)", kind: "csv" }],
  fields: [{ key: "name", label: "Field (dot path)", kind: "text" }, { key: "value", label: "Value", kind: "expr" }, { key: "type", label: "Type", kind: "select", options: ["auto", "string", "number", "boolean", "json"].map((o) => [o, o]) }],
  keyValue: [{ key: "key", label: "Key", kind: "text" }, { key: "value", label: "Value", kind: "expr" }],
};

function RowsEditor({ nodeId, cols, value, onChange, addLabel }: { nodeId: string; cols: Col[]; value: Record<string, unknown>[]; onChange: (v: Record<string, unknown>[]) => void; addLabel?: string }) {
  const rows = Array.isArray(value) ? value : [];
  const set = (i: number, key: string, v: unknown) => onChange(rows.map((r, j) => (j === i ? { ...r, [key]: v } : r)));
  return (
    <div className="space-y-2">
      {rows.map((row, i) => (
        <div key={i} className="space-y-1.5 rounded-lg border bg-muted/30 p-2">
          {cols.map((c) => (
            <div key={c.key} className="grid grid-cols-[90px_1fr] items-center gap-2">
              <span className="text-[11px] text-muted-foreground">{c.label}</span>
              {c.kind === "select" ? (
                <NativeSelect className="h-8 text-xs" value={String(row[c.key] ?? c.options?.[0]?.[0] ?? "")} onChange={(e) => set(i, c.key, e.target.value)}>{c.options!.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</NativeSelect>
              ) : c.kind === "bool" ? (
                <Switch checked={Boolean(row[c.key])} onCheckedChange={(v) => set(i, c.key, v)} />
              ) : c.kind === "csv" ? (
                <Input className="h-8 text-xs" value={Array.isArray(row[c.key]) ? (row[c.key] as string[]).join(", ") : ""} onChange={(e) => set(i, c.key, e.target.value.split(",").map((s) => s.trim()).filter(Boolean))} />
              ) : c.kind === "expr" ? (
                (c.key === "right" && UNARY.has(String(row.operator))) ? <span className="text-[11px] text-muted-foreground">—</span> :
                <ExpressionInput nodeId={nodeId} value={row[c.key] === undefined || row[c.key] === null ? "" : typeof row[c.key] === "object" ? JSON.stringify(row[c.key]) : String(row[c.key])} onChange={(v) => set(i, c.key, v)} />
              ) : (
                <Input className="h-8 text-xs" value={String(row[c.key] ?? "")} onChange={(e) => set(i, c.key, e.target.value)} />
              )}
            </div>
          ))}
          <div className="flex justify-end"><Button size="icon-sm" variant="ghost" onClick={() => onChange(rows.filter((_, j) => j !== i))} aria-label="Remove row"><Trash2 /></Button></div>
        </div>
      ))}
      <Button size="sm" variant="outline" onClick={() => onChange([...rows, Object.fromEntries(cols.map((c) => [c.key, c.kind === "select" ? c.options![0][0] : c.kind === "bool" ? false : c.kind === "csv" ? [] : ""]))])}><Plus /> {addLabel ?? "Add"}</Button>
    </div>
  );
}

function JsonField({ nodeId, value, onChange, allowExpressions }: { nodeId: string; value: unknown; onChange: (v: unknown) => void; allowExpressions: boolean }) {
  const initial = typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value, null, 2);
  const [text, setText] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setText(typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value, null, 2));
  }, [nodeId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="space-y-1">
      <ExpressionInput nodeId={nodeId} multiline mono allowExpressions={allowExpressions} value={text} onChange={(t) => {
        setText(t);
        if (!t.trim()) { setErr(null); return onChange(undefined); }
        if (t.trim().startsWith("{{") && t.trim().endsWith("}}")) { setErr(null); return onChange(t); }
        try { onChange(JSON.parse(t)); setErr(null); } catch { if (t.includes("{{")) { onChange(t); setErr(null); } else setErr("Invalid JSON"); }
      }} />
      {err && <p className="text-[11px] text-destructive">{err}</p>}
    </div>
  );
}

function ConditionsField({ nodeId, value, onChange }: { nodeId: string; value: any; onChange: (v: unknown) => void }) {
  const v = value && typeof value === "object" ? value : { combinator: "and", conditions: [] };
  return (
    <div className="space-y-2">
      <RowsEditor nodeId={nodeId} cols={LIST_COLUMNS.rules.slice(0, 3)} value={v.conditions ?? []} onChange={(conditions) => onChange({ ...v, conditions })} addLabel="Add condition" />
      {(v.conditions?.length ?? 0) > 1 && (
        <NativeSelect className="h-8 w-48 text-xs" value={v.combinator ?? "and"} onChange={(e) => onChange({ ...v, combinator: e.target.value })}>
          <option value="and">All conditions (AND)</option><option value="or">Any condition (OR)</option>
        </NativeSelect>
      )}
    </div>
  );
}

const GOOGLE_SERVICE_BY_NODE: Record<string, string[]> = {
  "google.sheets": ["sheets"], "google.sheetsTrigger": ["sheets"],
  "google.drive": ["drive"], "google.driveTrigger": ["drive"],
  "google.gmail": ["gmail"], "google.gmailTrigger": ["gmail"],
  "google.calendar": ["calendar"],
};

function CredentialField({ field, value, onChange, nodeId }: { field: ParamField; value?: string; onChange: (id: string | undefined) => void; nodeId: string }) {
  const { path, ws, can } = useWorkspace();
  const nodeType = useEditor((s) => (s.nodes.find((n) => n.id === nodeId)?.data as { type?: string } | undefined)?.type ?? "");
  const q = useQuery({ queryKey: ["credentials", ws.id], queryFn: () => api(path("/credentials")) });
  const [open, setOpen] = useState(false);
  const updateConfig = useEditor((s) => s.updateConfig);
  const hasProviderSelect = useEditor((s) => Boolean(s.catalog.get(nodeType)?.fields.some((f) => f.name === "provider" && f.type === "select")));
  const options = (q.data?.credentials ?? []).filter((c: any) => !field.credentialTypes?.length || field.credentialTypes.includes(c.type));
  const pick = (id: string | undefined, list = options) => {
    onChange(id);
    // Picking an OpenAI/Anthropic/Gemini key switches the node's provider to match, so the model list follows.
    const t = id ? list.find((c: any) => c.id === id)?.type : undefined;
    if (t && PROVIDER_FOR_CRED[t] && hasProviderSelect) updateConfig(nodeId, "provider", PROVIDER_FOR_CRED[t]);
  };
  return (
    <div className="flex gap-2">
      <NativeSelect value={value ?? ""} onChange={(e) => pick(e.target.value || undefined)}>
        <option value="">{field.required ? "Select a credential…" : "None"}</option>
        {options.map((c: any) => <option key={c.id} value={c.id}>{c.name} ({c.type})</option>)}
      </NativeSelect>
      {can("EDITOR") && <Button variant="outline" size="icon" onClick={() => setOpen(true)} title="New credential"><Plus /></Button>}
      {open && <CredentialDialog open onOpenChange={setOpen} allowedTypes={field.credentialTypes} googleServices={GOOGLE_SERVICE_BY_NODE[nodeType]} onSaved={(c: any) => { q.refetch(); pick(c.id, [...options, c]); }} />}
    </div>
  );
}

const PROVIDER_FOR_CRED: Record<string, string> = { openaiApi: "openai", anthropicApi: "anthropic", geminiApi: "gemini" };
const CUSTOM = "__custom__";

/** Model dropdown: loads the models the selected credential (or the platform key) can use. */
function ModelField({ field, value, config, credentialId, onChange }: { field: ParamField; value: unknown; config: Record<string, unknown>; credentialId?: string; onChange: (v: unknown) => void }) {
  const { path, ws } = useWorkspace();
  const creds = useQuery({ queryKey: ["credentials", ws.id], queryFn: () => api(path("/credentials")) });
  const credType = credentialId ? (creds.data?.credentials ?? []).find((c: any) => c.id === credentialId)?.type : undefined;
  const provider = (credType && PROVIDER_FOR_CRED[credType]) || field.modelProvider || String(config[field.providerField ?? "provider"] ?? "openai");
  const purpose = field.modelPurpose ?? "chat";
  const waitingForCred = Boolean(credentialId) && !creds.data;
  const q = useQuery({
    queryKey: ["ai-models", ws.id, provider, purpose, credentialId ?? "platform"],
    queryFn: ({ signal }) => api<{ models: { id: string; label: string }[]; defaultModel: string | null }>(path("/ai/models"), { body: { provider, purpose, credentialId }, signal }),
    enabled: !waitingForCred,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const current = value === undefined || value === null ? "" : String(value);
  const models = q.data?.models ?? [];
  const known = current === "" || models.some((m) => m.id === current);
  const [custom, setCustom] = useState(false);
  const showCustom = custom || (!known && !q.isLoading);
  const refresh = async () => {
    await api(path("/ai/models"), { body: { provider, purpose, credentialId, refresh: true } }).catch(() => undefined);
    q.refetch();
  };
  return (
    <div className="space-y-1.5" data-testid="model-field">
      <div className="flex gap-2">
        <NativeSelect aria-label={field.label} value={showCustom ? CUSTOM : current} disabled={q.isLoading} onChange={(e) => {
          if (e.target.value === CUSTOM) { setCustom(true); return; }
          setCustom(false);
          onChange(e.target.value || undefined);
        }}>
          <option value="">{q.isLoading ? "Loading models…" : `Default${q.data?.defaultModel ? ` (${q.data.defaultModel})` : ""}`}</option>
          {models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          <option value={CUSTOM}>Other (type a model ID)…</option>
        </NativeSelect>
        <Button variant="outline" size="icon" title="Reload models" onClick={refresh} disabled={q.isFetching}>{q.isFetching ? <Loader2 className="animate-spin" /> : <RefreshCw />}</Button>
      </div>
      {showCustom && <Input className="font-mono" placeholder="model id, e.g. gpt-4o-mini" value={current} onChange={(e) => onChange(e.target.value || undefined)} />}
      {q.error && <div className="text-[11px] text-destructive">Couldn&apos;t load models: {(q.error as Error).message}. You can still type a model ID.</div>}
      {!q.error && q.data && !models.length && <div className="text-[11px] text-muted-foreground">No {purpose} models returned for this key.</div>}
      {!q.error && q.data && <div className="text-[11px] text-muted-foreground">{provider} · {credentialId ? "from the selected credential" : "platform key"} · {models.length} models</div>}
    </div>
  );
}

function CronPreview({ config }: { config: Record<string, unknown> }) {
  const { path, ws } = useWorkspace();
  const q = useQuery({ queryKey: ["cron", ws.id, JSON.stringify(config)], queryFn: () => api(path("/schedules/preview"), { body: config }), staleTime: 30_000 });
  if (!q.data) return null;
  return (
    <div className="rounded-lg bg-muted p-2 text-[11px]">
      <div className="font-mono">cron: {q.data.cron} {q.data.timezone && `(${q.data.timezone})`}</div>
      {q.data.error ? <div className="text-destructive">{q.data.error}</div> : <div className="mt-1 text-muted-foreground">Next: {q.data.next.slice(0, 3).map((d: string) => new Date(d).toLocaleString()).join(" · ")}</div>}
    </div>
  );
}

export function isVisible(field: ParamField, config: Record<string, unknown>, fields: ParamField[]) {
  if (!field.showIf) return true;
  return Object.entries(field.showIf).every(([k, allowed]) => {
    const v = config[k] ?? fields.find((f) => f.name === k)?.default;
    return allowed.includes(v as never);
  });
}

export function ParamInput({ nodeId, field, value, config, onChange, credentials, onCredential }: {
  nodeId: string;
  field: ParamField;
  value: unknown;
  config: Record<string, unknown>;
  onChange: (v: unknown) => void;
  credentials?: Record<string, string>;
  onCredential: (slot: string, id: string | undefined) => void;
}) {
  const allowExpr = field.expressions !== false;
  const label = `${field.label}${field.required ? " *" : ""}`;
  const hint = field.description;
  switch (field.type) {
    case "credential":
      return <Field label={label} hint={hint}><CredentialField field={field} nodeId={nodeId} value={credentials?.[field.name]} onChange={(id) => onCredential(field.name, id)} /></Field>;
    case "model":
      return <Field label={label} hint={hint}><ModelField field={field} value={value} config={config} credentialId={credentials?.credential} onChange={onChange} /></Field>;
    case "boolean":
      return <div className="flex items-center justify-between gap-3"><span className="text-xs font-medium text-foreground/80">{field.label}</span><Switch checked={Boolean(value ?? field.default)} onCheckedChange={onChange} /></div>;
    case "select":
      return <Field label={label} hint={hint}><NativeSelect value={String(value ?? field.default ?? "")} onChange={(e) => onChange(e.target.value)}>{field.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</NativeSelect></Field>;
    case "number":
      return (
        <Field label={label} hint={hint}>
          <ExpressionInput nodeId={nodeId} value={value === undefined ? "" : String(value)} placeholder={field.placeholder ?? String(field.default ?? "")} allowExpressions={allowExpr}
            onChange={(t) => onChange(t === "" ? undefined : t.includes("{{") || Number.isNaN(Number(t)) ? t : Number(t))} />
        </Field>
      );
    case "text":
    case "code":
      return <Field label={label} hint={hint}><ExpressionInput nodeId={nodeId} multiline mono={field.type === "code"} allowExpressions={allowExpr} placeholder={field.placeholder} value={String(value ?? "")} onChange={onChange} /></Field>;
    case "json":
      return <Field label={label} hint={hint}><JsonField nodeId={nodeId} value={value} onChange={onChange} allowExpressions={allowExpr} /></Field>;
    case "keyValue":
      return <Field label={label} hint={hint}><RowsEditor nodeId={nodeId} cols={LIST_COLUMNS.keyValue} value={Array.isArray(value) ? (value as any) : value && typeof value === "object" ? Object.entries(value).map(([key, v]) => ({ key, value: v })) : []} onChange={onChange} addLabel="Add pair" /></Field>;
    case "fields":
      return <Field label={label} hint={hint}><RowsEditor nodeId={nodeId} cols={LIST_COLUMNS.fields} value={(value as any) ?? []} onChange={onChange} addLabel="Add field" /></Field>;
    case "conditions":
      return <Field label={label} hint={hint}><ConditionsField nodeId={nodeId} value={value} onChange={onChange} /></Field>;
    case "list": {
      const cols = LIST_COLUMNS[field.name];
      if (cols) return <Field label={label} hint={hint}><RowsEditor nodeId={nodeId} cols={cols} value={(value as any) ?? []} onChange={onChange} /></Field>;
      return <Field label={label} hint={hint}><JsonField nodeId={nodeId} value={value} onChange={onChange} allowExpressions={false} /></Field>;
    }
    case "cron":
      return <Field label={label} hint={hint}><Input className="font-mono" value={String(value ?? "")} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} /></Field>;
    case "timezone":
      return <Field label={label}><NativeSelect value={String(value ?? field.default ?? "Asia/Colombo")} onChange={(e) => onChange(e.target.value)}>{TIMEZONES.map((t) => <option key={t}>{t}</option>)}</NativeSelect>{field.name === "timezone" && config.preset !== undefined && <div className="mt-2"><CronPreview config={config} /></div>}</Field>;
    default:
      return <Field label={label} hint={hint}><ExpressionInput nodeId={nodeId} value={value === undefined || value === null ? "" : String(value)} placeholder={field.placeholder} allowExpressions={allowExpr} onChange={onChange} /></Field>;
  }
}

export { Textarea };
