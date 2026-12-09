"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { api, errorMessages } from "@/lib/client/api";
import { useWorkspace } from "@/lib/client/session";
import { GoogleConnect } from "./google-connect";

export interface CredentialTypeInfo { type: string; name: string; description: string; fields: { name: string; label: string; secret?: boolean; required?: boolean; type?: string; options?: string[]; default?: string }[]; testable: boolean }

/** Create or rotate a credential. Secrets are write-only: existing values are never sent back to the browser. */
export function CredentialDialog({ open, onOpenChange, allowedTypes, existing, onSaved, googleServices }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  allowedTypes?: string[];
  /** Pre-ticked Google services when connecting a Google account. */
  googleServices?: string[];
  existing?: { id: string; name: string; type: string; maskedPreview: Record<string, string> } | null;
  onSaved?: (cred: { id: string; name: string; type: string }) => void;
}) {
  const { path, ws } = useWorkspace();
  const catalog = useQuery({ queryKey: ["nodes", ws.id], queryFn: () => api(path("/nodes")), staleTime: Infinity });
  const types: CredentialTypeInfo[] = (catalog.data?.credentialTypes ?? []).filter((t: CredentialTypeInfo) => !allowedTypes?.length || allowedTypes.includes(t.type));
  const [type, setType] = useState(existing?.type ?? allowedTypes?.[0] ?? "apiKey");
  const [name, setName] = useState(existing?.name ?? "");
  const [data, setData] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const def = types.find((t) => t.type === type) ?? types[0];

  const payload = () => {
    const out: Record<string, unknown> = {};
    for (const f of def?.fields ?? []) {
      const v = data[f.name] ?? (existing ? "" : f.default ?? "");
      if (v !== "") out[f.name] = f.type === "number" ? Number(v) : v;
    }
    return out;
  };
  const save = async (test: boolean) => {
    setBusy(test ? "test" : "save");
    setResult(null);
    try {
      if (existing) {
        const r = await api(path(`/credentials/${existing.id}`), { method: "PATCH", body: { name, data: payload() } });
        if (test) { const t = await api(path(`/credentials/${existing.id}/test`), { method: "POST" }); setResult(t.test); if (!t.test.ok) return; }
        toast.success("Credential updated");
        onSaved?.(r.credential);
        onOpenChange(false);
      } else {
        const r = await api(path("/credentials"), { body: { name: name || def.name, type: def.type, data: payload(), test } });
        if (r.test) setResult(r.test);
        if (!r.saved) return;
        toast.success("Credential saved & encrypted");
        onSaved?.(r.credential);
        onOpenChange(false);
      }
    } catch (e) { setResult({ ok: false, message: errorMessages(e).join(" ") }); }
    finally { setBusy(null); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={existing ? `Edit ${existing.name}` : "New credential"} description="Encrypted with AES-256-GCM. Secret values are never shown again after saving.">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(false); }}>
          {!existing && (
            <Field label="Type">
              <NativeSelect value={def?.type} onChange={(e) => { setType(e.target.value); setData({}); }}>
                {types.map((t) => <option key={t.type} value={t.type}>{t.name}</option>)}
              </NativeSelect>
            </Field>
          )}
          {def && <p className="text-xs text-muted-foreground">{def.description}</p>}
          <Field label="Name"><Input value={name} placeholder={def?.type === "googleOAuth2" ? "Automatic (Google + account email)" : def?.name} onChange={(e) => setName(e.target.value)} /></Field>
          {def?.type === "googleOAuth2" && (
            <>
              {existing && <p className="text-xs text-muted-foreground">Connected as <b>{existing.maskedPreview.email || "unknown"}</b>. Reconnect to change permissions or account.</p>}
              <GoogleConnect name={name} existingId={existing?.id} defaultServices={googleServices}
                onConnected={async (c) => {
                  if (existing && name && name !== existing.name) await api(path(`/credentials/${existing.id}`), { method: "PATCH", body: { name } }).catch(() => undefined);
                  onSaved?.(c);
                  onOpenChange(false);
                }} />
            </>
          )}
          {def?.type !== "googleOAuth2" && def?.fields.map((f) => (
            <Field key={f.name} label={`${f.label}${f.required && !existing ? " *" : ""}`} hint={existing && f.secret ? `Current: ${existing.maskedPreview[f.name] ?? "not set"} — leave empty to keep` : undefined}>
              {f.type === "select" ? (
                <NativeSelect value={data[f.name] ?? existing?.maskedPreview[f.name] ?? f.default ?? ""} onChange={(e) => setData((d) => ({ ...d, [f.name]: e.target.value }))}>
                  {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
                </NativeSelect>
              ) : f.type === "text" ? (
                <Textarea className="font-mono text-xs" value={data[f.name] ?? ""} onChange={(e) => setData((d) => ({ ...d, [f.name]: e.target.value }))} />
              ) : (
                <Input type={f.secret ? "password" : f.type === "number" ? "number" : "text"} autoComplete="off" required={f.required && !existing && !f.default}
                  placeholder={!f.secret && existing ? existing.maskedPreview[f.name] : f.default} value={data[f.name] ?? ""} onChange={(e) => setData((d) => ({ ...d, [f.name]: e.target.value }))} />
              )}
            </Field>
          ))}
          {result && <div className={`rounded-lg p-3 text-sm ${result.ok ? "bg-emerald-500/10 text-emerald-700" : "bg-destructive/10 text-destructive"}`}>{result.message}</div>}
          {def?.type !== "googleOAuth2" && <div className="flex justify-end gap-2 pt-2">
            {def?.testable && <Button type="button" variant="outline" loading={busy === "test"} onClick={() => save(true)}>Test & save</Button>}
            <Button type="submit" loading={busy === "save"}>{existing ? "Update" : "Save"}</Button>
          </div>}
        </form>
      </DialogContent>
    </Dialog>
  );
}
