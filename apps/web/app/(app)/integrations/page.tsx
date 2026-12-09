"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Pencil, Plus, ShieldCheck, Trash2, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader } from "@/components/ui/card";
import { NodeIcon } from "@/components/node-icon";
import { CredentialDialog } from "@/features/credentials/credential-dialog";
import { api, errorMessages } from "@/lib/client/api";
import { useWorkspace } from "@/lib/client/session";
import { timeAgo } from "@/lib/utils";

export default function Integrations() {
  const { path, ws, can } = useWorkspace();
  const qc = useQueryClient();
  const integrations = useQuery({ queryKey: ["integrations", ws.id], queryFn: () => api(path("/integrations")) });
  const creds = useQuery({ queryKey: ["credentials", ws.id], queryFn: () => api(path("/credentials")) });
  const [dialog, setDialog] = useState<{ types?: string[]; existing?: any; googleServices?: string[] } | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["credentials", ws.id] }); qc.invalidateQueries({ queryKey: ["integrations", ws.id] }); };
  return (
    <>
      <PageHeader title="Integrations & credentials" description="Connect services once and reuse the credentials in any workflow of this workspace."
        actions={can("EDITOR") && <Button variant="navy" onClick={() => setDialog({})}><Plus /> New credential</Button>} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {integrations.data?.integrations.map((i: any) => (
          <Card key={i.key} className="flex flex-col p-5">
            <div className="flex items-start gap-3">
              <NodeIcon name={i.icon} color={i.color} size="lg" />
              <div className="flex-1">
                <div className="flex items-center gap-2"><h3 className="font-semibold">{i.name}</h3>{i.connections > 0 ? <Badge tone="success">Connected · {i.connections}</Badge> : i.credentialTypes.length ? <Badge tone="muted">Not connected</Badge> : <Badge tone="info">No setup needed</Badge>}</div>
                <p className="mt-1 text-sm text-muted-foreground">{i.description}</p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-1.5">{i.nodes.map((n: any) => <Badge key={n.type} tone="default">{n.name}</Badge>)}</div>
            {can("EDITOR") && i.credentialTypes.length > 0 && <Button variant="outline" size="sm" className="mt-4 self-start" onClick={() => setDialog({ types: i.credentialTypes, googleServices: i.googleServices })}><Zap /> Connect</Button>}
          </Card>
        ))}
      </div>
      <Card className="mt-8">
        <CardHeader><CardTitle className="flex items-center gap-2"><KeyRound className="h-4 w-4" /> Credentials vault</CardTitle></CardHeader>
        <CardContent>
          {!creds.data?.credentials.length ? <EmptyState icon={<ShieldCheck className="h-5 w-5" />} title="No credentials yet" description="Secrets are encrypted at rest and only decrypted inside workers at run time." />
          : (
            <div className="divide-y">
              {creds.data.credentials.map((c: any) => (
                <div key={c.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{c.name}</div>
                    <div className="text-xs text-muted-foreground">{c.type} · {Object.entries(c.maskedPreview).map(([k, v]) => `${k}: ${v}`).join(" · ") || "—"}</div>
                  </div>
                  <span className="text-xs text-muted-foreground">{c.usedByNodes} nodes · last used {timeAgo(c.lastUsedAt)}{c.rotatedAt ? ` · rotated ${timeAgo(c.rotatedAt)}` : ""}</span>
                  {can("EDITOR") && <div className="flex gap-1">
                    <Button size="sm" variant="ghost" loading={testing === c.id} onClick={async () => {
                      setTesting(c.id);
                      try { const r = await api(path(`/credentials/${c.id}/test`), { method: "POST" }); if (r.test.ok) toast.success(r.test.message); else toast.error(r.test.message); }
                      catch (e) { toast.error(errorMessages(e).join(" ")); } finally { setTesting(null); }
                    }}>Test</Button>
                    <Button size="icon-sm" variant="ghost" aria-label="Edit" onClick={() => setDialog({ existing: c })}><Pencil /></Button>
                    <Button size="icon-sm" variant="ghost" aria-label="Delete" onClick={async () => {
                      if (!confirm(`Delete credential "${c.name}"?`)) return;
                      try { await api(path(`/credentials/${c.id}`), { method: "DELETE" }); toast.success("Credential deleted"); refresh(); }
                      catch (e: any) { if (e.code === "in_use" && confirm(`${e.message}\n\nDelete anyway? Those nodes will fail until reconfigured.`)) { await api(path(`/credentials/${c.id}?force=true`), { method: "DELETE" }); refresh(); } else if (e.code !== "in_use") toast.error(e.message); }
                    }}><Trash2 /></Button>
                  </div>}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      {dialog && <CredentialDialog open onOpenChange={(o) => !o && setDialog(null)} allowedTypes={dialog.types} existing={dialog.existing} googleServices={dialog.googleServices} onSaved={refresh} />}
    </>
  );
}
