"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader } from "@/components/ui/card";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ThemeSegmented } from "@/components/theme-toggle";
import { api, errorMessages } from "@/lib/client/api";
import { useSession, useWorkspace } from "@/lib/client/session";
import { formatNumber, timeAgo } from "@/lib/utils";

const TIMEZONES: string[] = typeof Intl !== "undefined" && "supportedValuesOf" in Intl ? (Intl as any).supportedValuesOf("timeZone") : ["Asia/Colombo", "UTC"];
const err = (e: unknown) => toast.error(errorMessages(e).join("\n"));

function General() {
  const { ws, path, can } = useWorkspace();
  const qc = useQueryClient();
  const [name, setName] = useState(ws.name);
  const [tz, setTz] = useState(ws.timezone);
  const [saving, setSaving] = useState(false);
  return (
    <Card>
      <CardHeader><CardTitle>Workspace</CardTitle><CardDescription>Default timezone is used by schedules and date helpers.</CardDescription></CardHeader>
      <CardContent className="max-w-md space-y-4">
        <Field label="Name"><Input value={name} disabled={!can("ADMIN")} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Timezone"><NativeSelect value={tz} disabled={!can("ADMIN")} onChange={(e) => setTz(e.target.value)}>{TIMEZONES.map((t) => <option key={t}>{t}</option>)}</NativeSelect></Field>
        {can("ADMIN") && <Button loading={saving} onClick={async () => { setSaving(true); try { await api(path(""), { method: "PATCH", body: { name, timezone: tz } }); toast.success("Saved"); qc.invalidateQueries({ queryKey: ["me"] }); } catch (e) { err(e); } finally { setSaving(false); } }}>Save changes</Button>}
        {can("OWNER") && (
          <div className="border-t pt-4">
            <p className="text-sm font-medium text-destructive">Danger zone</p>
            <Button variant="destructive" size="sm" className="mt-2" onClick={async () => { if (prompt(`Type "${ws.name}" to delete this workspace`) !== ws.name) return; try { await api(path(""), { method: "DELETE" }); window.location.href = "/dashboard"; } catch (e) { err(e); } }}>Delete workspace</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Members() {
  const { ws, path, can } = useWorkspace();
  const me = useSession();
  const qc = useQueryClient();
  const members = useQuery({ queryKey: ["members", ws.id], queryFn: () => api(path("/members")) });
  const invites = useQuery({ queryKey: ["invites", ws.id], queryFn: () => api(path("/invitations")), enabled: can("ADMIN") });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("EDITOR");
  const [link, setLink] = useState<string | null>(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["members", ws.id] }); qc.invalidateQueries({ queryKey: ["invites", ws.id] }); };
  return (
    <div className="space-y-6">
      {can("ADMIN") && (
        <Card>
          <CardHeader><CardTitle>Invite a teammate</CardTitle><CardDescription>Owners & admins manage members; editors build workflows; viewers have read-only access.</CardDescription></CardHeader>
          <CardContent>
            <form className="flex flex-col gap-2 sm:flex-row" onSubmit={async (e) => { e.preventDefault(); try { const r = await api(path("/invitations"), { body: { email, role } }); setLink(r.emailDelivered ? null : r.inviteUrl); toast.success(r.emailDelivered ? "Invitation sent" : "Invitation created — share the link below"); setEmail(""); refresh(); } catch (e) { err(e); } }}>
              <Input type="email" required placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              <NativeSelect className="sm:w-36" value={role} onChange={(e) => setRole(e.target.value)}><option value="ADMIN">Admin</option><option value="EDITOR">Editor</option><option value="VIEWER">Viewer</option></NativeSelect>
              <Button type="submit">Invite</Button>
            </form>
            {link && <div className="mt-3 flex items-center gap-2 rounded-lg bg-muted p-2 text-xs"><code className="flex-1 truncate">{link}</code><Button size="icon-sm" variant="ghost" onClick={() => { navigator.clipboard.writeText(link); toast.success("Copied"); }}><Copy /></Button></div>}
            {!!invites.data?.invitations.length && (
              <div className="mt-4 divide-y rounded-lg border">
                {invites.data.invitations.map((i: any) => (
                  <div key={i.id} className="flex items-center gap-3 px-3 py-2 text-sm"><span className="flex-1">{i.email}</span><Badge tone="muted">{i.role.toLowerCase()}</Badge><span className="text-xs text-muted-foreground">expires {timeAgo(i.expiresAt)}</span>
                    <Button size="icon-sm" variant="ghost" onClick={async () => { await api(path(`/invitations/${i.id}`), { method: "DELETE" }); refresh(); }}><Trash2 /></Button></div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle>Members</CardTitle></CardHeader>
        <CardContent className="divide-y">
          {members.data?.members.map((m: any) => (
            <div key={m.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-xs font-semibold">{m.user.name[0]}</div>
              <div className="min-w-0 flex-1"><div className="font-medium">{m.user.name}{m.user.id === me.user.id && " (you)"}</div><div className="text-xs text-muted-foreground">{m.user.email}</div></div>
              {can("ADMIN") ? (
                <NativeSelect className="w-32" value={m.role} onChange={async (e) => { try { await api(path(`/members/${m.id}`), { method: "PATCH", body: { role: e.target.value } }); toast.success("Role updated"); refresh(); } catch (x) { err(x); } }}>
                  {["OWNER", "ADMIN", "EDITOR", "VIEWER"].map((r) => <option key={r} value={r}>{r.toLowerCase()}</option>)}
                </NativeSelect>
              ) : <Badge>{m.role.toLowerCase()}</Badge>}
              {(can("ADMIN") || m.user.id === me.user.id) && <Button size="sm" variant="ghost" onClick={async () => { if (!confirm(m.user.id === me.user.id ? "Leave this workspace?" : `Remove ${m.user.name}?`)) return; try { await api(path(`/members/${m.id}`), { method: "DELETE" }); if (m.user.id === me.user.id) window.location.href = "/dashboard"; else refresh(); } catch (x) { err(x); } }}>{m.user.id === me.user.id ? "Leave" : "Remove"}</Button>}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function Meter({ label, used, max }: { label: string; used: number; max: number }) {
  const pct = max ? Math.min(100, (used / max) * 100) : 100;
  return (
    <div>
      <div className="flex justify-between text-xs"><span className="font-medium">{label}</span><span className="text-muted-foreground">{formatNumber(used)} / {max ? formatNumber(max) : "not included"}</span></div>
      <div className="mt-1.5 h-2 rounded-full bg-muted"><div className={`h-2 rounded-full ${pct > 90 ? "bg-destructive" : "bg-primary"}`} style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

function Billing() {
  const { ws, path, can } = useWorkspace();
  const qc = useQueryClient();
  const b = useQuery({ queryKey: ["billing", ws.id], queryFn: () => api(path("/billing")) });
  if (!b.data) return null;
  const { current, usage, plans } = b.data;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">Current plan: {current.plan.name} <Badge tone={current.status === "ACTIVE" ? "success" : "warning"}>{current.status.toLowerCase().replace("_", " ")}</Badge></CardTitle>
          <CardDescription>{current.periodEnd ? `${current.status === "TRIALING" ? "Trial ends" : "Renews"} ${new Date(current.periodEnd).toLocaleDateString()}` : ""} · billing provider: {current.provider}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <Meter label="Executions this month" used={usage.executions} max={current.plan.maxExecutionsMonth} />
          <Meter label="AI tokens this month" used={usage.aiTokens} max={current.plan.maxAiTokensMonth} />
          <Meter label="Workflows" used={usage.workflows} max={current.plan.maxWorkflows} />
          <Meter label="Members" used={usage.members} max={current.plan.maxMembers} />
        </CardContent>
      </Card>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        {plans.map((p: any) => (
          <Card key={p.id} className={`flex flex-col p-5 ${p.id === current.plan.id ? "ring-2 ring-primary" : ""}`}>
            <h3 className="font-semibold">{p.name}</h3>
            <div className="mt-2 text-2xl font-semibold">{p.id === "enterprise" ? "Custom" : p.priceMonthlyCents ? `$${p.priceMonthlyCents / 100}` : "$0"}<span className="text-xs font-normal text-muted-foreground">{p.priceMonthlyCents ? "/mo" : ""}</span></div>
            <ul className="mt-4 flex-1 space-y-1.5 text-xs text-muted-foreground">
              <li><Check className="mr-1 inline h-3 w-3 text-success" />{formatNumber(p.maxWorkflows)} workflows</li>
              <li><Check className="mr-1 inline h-3 w-3 text-success" />{formatNumber(p.maxExecutionsMonth)} executions/mo</li>
              <li><Check className="mr-1 inline h-3 w-3 text-success" />{p.maxAiTokensMonth ? `${formatNumber(p.maxAiTokensMonth)} AI tokens` : "No AI nodes"}</li>
              <li><Check className="mr-1 inline h-3 w-3 text-success" />{formatNumber(p.maxMembers)} members</li>
              {p.features.includes("schedule") && <li><Check className="mr-1 inline h-3 w-3 text-success" />Schedules & polling</li>}
              {p.features.includes("auditLogs") && <li><Check className="mr-1 inline h-3 w-3 text-success" />Audit logs, shared credentials</li>}
              {p.features.includes("dedicatedWorkers") && <li><Check className="mr-1 inline h-3 w-3 text-success" />Dedicated workers, self-hosting</li>}
            </ul>
            {can("OWNER") && p.id !== current.plan.id && <Button size="sm" variant="outline" className="mt-4" onClick={async () => { try { const r = await api(path("/billing"), { body: { planId: p.id } }); if (r.redirectUrl) window.location.href = r.redirectUrl; else { toast.success(`Switched to ${p.name}`); qc.invalidateQueries(); } } catch (e) { err(e); } }}>Switch to {p.name}</Button>}
            {p.id === current.plan.id && <Badge tone="info" className="mt-4 self-start">Current plan</Badge>}
          </Card>
        ))}
      </div>
    </div>
  );
}

function Profile() {
  const me = useSession();
  const qc = useQueryClient();
  const [name, setName] = useState(me.user.name);
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card className="lg:col-span-2">
        <CardHeader><CardTitle>Appearance</CardTitle><CardDescription>Dark is the default. Your choice is saved in this browser.</CardDescription></CardHeader>
        <CardContent><ThemeSegmented /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Profile</CardTitle><CardDescription>{me.user.email} {me.user.emailVerifiedAt ? <Badge tone="success">verified</Badge> : <Badge tone="warning">unverified</Badge>}</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <div className="flex gap-2">
            <Button onClick={async () => { try { await api("/api/me", { method: "PATCH", body: { name } }); toast.success("Saved"); qc.invalidateQueries({ queryKey: ["me"] }); } catch (e) { err(e); } }}>Save</Button>
            {!me.user.emailVerifiedAt && <Button variant="outline" onClick={async () => { try { await api("/api/auth/resend-verification", { method: "POST" }); toast.success("Verification email sent"); } catch (e) { err(e); } }}>Resend verification</Button>}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Change password</CardTitle><CardDescription>Other sessions are signed out.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <Field label="Current password"><Input type="password" value={cur} autoComplete="current-password" onChange={(e) => setCur(e.target.value)} /></Field>
          <Field label="New password" hint="At least 10 characters with letters and numbers"><Input type="password" value={pw} autoComplete="new-password" onChange={(e) => setPw(e.target.value)} /></Field>
          <Button onClick={async () => { try { await api("/api/me", { method: "PATCH", body: { currentPassword: cur, newPassword: pw } }); toast.success("Password changed"); setCur(""); setPw(""); } catch (e) { err(e); } }}>Update password</Button>
        </CardContent>
      </Card>
    </div>
  );
}

function Audit() {
  const { ws, path } = useWorkspace();
  const q = useQuery({ queryKey: ["audit", ws.id], queryFn: () => api(path("/audit")), retry: false });
  if (q.error) return <Card className="p-6 text-sm text-muted-foreground">{(q.error as Error).message}</Card>;
  return (
    <Card className="divide-y">
      {q.data?.logs.map((l: any) => (
        <div key={l.id} className="flex flex-wrap gap-3 px-5 py-2.5 text-sm"><code className="text-xs">{l.action}</code><span className="flex-1 text-xs text-muted-foreground">{l.user?.email ?? "system"}{l.ip ? ` · ${l.ip}` : ""}</span><span className="text-xs text-muted-foreground">{new Date(l.createdAt).toLocaleString()}</span></div>
      ))}
    </Card>
  );
}

function Settings() {
  const tab = useSearchParams().get("tab") ?? "general";
  const router = useRouter();
  const { can } = useWorkspace();
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs value={tab} onValueChange={(v) => router.replace(`/settings?tab=${v}`)}>
        <TabsList className="mb-6"><TabsTrigger value="general">General</TabsTrigger><TabsTrigger value="members">Members</TabsTrigger><TabsTrigger value="billing">Billing & usage</TabsTrigger><TabsTrigger value="profile">Profile</TabsTrigger>{can("ADMIN") && <TabsTrigger value="audit">Audit log</TabsTrigger>}</TabsList>
        <TabsContent value="general"><General /></TabsContent>
        <TabsContent value="members"><Members /></TabsContent>
        <TabsContent value="billing"><Billing /></TabsContent>
        <TabsContent value="profile"><Profile /></TabsContent>
        <TabsContent value="audit"><Audit /></TabsContent>
      </Tabs>
    </>
  );
}
export default function Page() { return <Suspense><Settings /></Suspense>; }
