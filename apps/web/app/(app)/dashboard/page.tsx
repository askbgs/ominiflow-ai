"use client";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Activity, AlertTriangle, CheckCircle2, Cpu, Gauge, Workflow, XCircle, Zap } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle, EmptyState, PageHeader, Skeleton } from "@/components/ui/card";
import { StatusBadge } from "@/components/status";
import { NewWorkflowButton } from "@/features/workflows/new-workflow";
import { api } from "@/lib/client/api";
import { useSession, useWorkspace } from "@/lib/client/session";
import { formatDuration, formatNumber, timeAgo } from "@/lib/utils";

function Stat({ icon: Icon, label, value, sub, tone }: { icon: React.ElementType; label: string; value: React.ReactNode; sub?: React.ReactNode; tone: string }) {
  return (
    <Card className="p-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <span className={`rounded-lg p-1.5 ${tone}`}><Icon className="h-4 w-4" /></span>
      </div>
      <div className="mt-3 text-2xl font-semibold tracking-tight">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </Card>
  );
}

export default function Dashboard() {
  const { path, ws } = useWorkspace();
  const me = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["dashboard", ws.id], queryFn: () => api(path("/dashboard")), refetchInterval: 60_000 });
  useEffect(() => {
    const es = new EventSource(path("/stream"));
    es.onmessage = (m) => {
      const e = JSON.parse(m.data);
      if (e.type === "execution.finished" || e.type === "execution.queued") qc.invalidateQueries({ queryKey: ["dashboard", ws.id] });
    };
    return () => es.close();
  }, [path, qc, ws.id]);
  const d = q.data;
  return (
    <>
      <PageHeader title={`Good to see you, ${me.user.name.split(" ")[0]}`} description={`Overview of ${ws.name}`} actions={<NewWorkflowButton />} />
      {!d ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-28" />)}</div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat icon={Workflow} label="Total workflows" value={d.stats.totalWorkflows} sub={`${d.limits.maxWorkflows} on ${d.limits.plan}`} tone="bg-blue-500/10 text-blue-600" />
            <Stat icon={Zap} label="Active workflows" value={d.stats.activeWorkflows} tone="bg-emerald-500/10 text-emerald-600" />
            <Stat icon={Activity} label="Total executions" value={formatNumber(d.stats.totalExecutions)} sub={`${formatNumber(d.stats.executionsThisMonth)} / ${formatNumber(d.limits.maxExecutionsMonth)} this month`} tone="bg-indigo-500/10 text-indigo-600" />
            <Stat icon={Gauge} label="Success rate" value={d.stats.successRate === null ? "—" : `${d.stats.successRate}%`} tone="bg-sky-500/10 text-sky-600" />
            <Stat icon={CheckCircle2} label="Successful" value={formatNumber(d.stats.successfulExecutions)} tone="bg-emerald-500/10 text-emerald-600" />
            <Stat icon={XCircle} label="Failed" value={formatNumber(d.stats.failedExecutions)} tone="bg-red-500/10 text-red-600" />
            <Stat icon={Cpu} label="AI tokens this month" value={formatNumber(d.stats.aiTokensThisMonth)} sub={d.limits.maxAiTokensMonth ? `of ${formatNumber(d.limits.maxAiTokensMonth)}` : "AI not in plan"} tone="bg-violet-500/10 text-violet-600" />
            <Card className="flex flex-col justify-center gap-2 p-5">
              <span className="text-xs font-medium text-muted-foreground">Quick start</span>
              <NewWorkflowButton label="Create workflow" variant="outline" />
              <Link href="/templates" className="text-center text-xs text-primary">or start from a template</Link>
            </Card>
          </div>
          <div className="mt-6 grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader><CardTitle>Workflow performance — last 14 days</CardTitle></CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={d.chart} margin={{ left: -20, right: 8 }}>
                    <defs>
                      <linearGradient id="gs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#10b981" stopOpacity={0.3} /><stop offset="1" stopColor="#10b981" stopOpacity={0} /></linearGradient>
                      <linearGradient id="gf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ef4444" stopOpacity={0.3} /><stop offset="1" stopColor="#ef4444" stopOpacity={0} /></linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                    <XAxis dataKey="day" tickFormatter={(v) => v.slice(5)} fontSize={11} stroke="hsl(var(--muted-foreground))" />
                    <YAxis allowDecimals={false} fontSize={11} stroke="hsl(var(--muted-foreground))" />
                    <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12, background: "hsl(var(--popover))", borderColor: "hsl(var(--border))", color: "hsl(var(--popover-foreground))" }} />
                    <Area type="monotone" dataKey="success" stroke="#10b981" fill="url(#gs)" strokeWidth={2} name="Successful" />
                    <Area type="monotone" dataKey="failed" stroke="#ef4444" fill="url(#gf)" strokeWidth={2} name="Failed" />
                  </AreaChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-amber-500" /> Recent errors</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                {d.errors.length === 0 && <p className="text-sm text-muted-foreground">No failed executions. 🎉</p>}
                {d.errors.map((e: any) => (
                  <Link key={e.id} href={`/executions/${e.id}`} className="block rounded-lg border p-3 hover:bg-accent/50">
                    <div className="flex justify-between text-xs"><span className="font-medium">{e.workflow.name}</span><span className="text-muted-foreground">{timeAgo(e.createdAt)}</span></div>
                    <p className="mt-1 line-clamp-2 text-xs text-destructive">{e.nodeName ? `${e.nodeName}: ` : ""}{e.error}</p>
                  </Link>
                ))}
              </CardContent>
            </Card>
          </div>
          <Card className="mt-6">
            <CardHeader><CardTitle>Recent activity</CardTitle></CardHeader>
            <CardContent>
              {d.recent.length === 0 ? (
                <EmptyState icon={<Activity className="h-5 w-5" />} title="No executions yet" description="Create a workflow and click Test workflow to see it run here." />
              ) : (
                <div className="divide-y">
                  {d.recent.map((e: any) => (
                    <Link key={e.id} href={`/executions/${e.id}`} className="flex items-center gap-4 py-2.5 text-sm hover:bg-accent/30">
                      <StatusBadge status={e.status} />
                      <span className="flex-1 truncate font-medium">{e.workflow.name}</span>
                      <span className="hidden text-xs text-muted-foreground sm:inline">{e.triggerType.toLowerCase()}{e.isTest ? " · test" : ""}</span>
                      <span className="w-16 text-right text-xs text-muted-foreground">{formatDuration(e.durationMs)}</span>
                      <span className="w-20 text-right text-xs text-muted-foreground">{timeAgo(e.createdAt)}</span>
                    </Link>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </>
  );
}
