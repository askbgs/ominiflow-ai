"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Activity, Blocks, Check, ChevronsUpDown, LayoutDashboard, LayoutTemplate, LogOut, Menu, Plus, Settings, Workflow, X, KeyRound, User } from "lucide-react";
import { Logo } from "@/components/logo";
import { ThemeSegmented } from "@/components/theme-toggle";
import { Dropdown, DropdownContent, DropdownItem, DropdownLabel, DropdownSeparator, DropdownTrigger } from "@/components/ui/dropdown";
import { Badge } from "@/components/ui/card";
import { api } from "@/lib/client/api";
import { useSession } from "@/lib/client/session";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/workflows", label: "Workflows", icon: Workflow },
  { href: "/templates", label: "Templates", icon: LayoutTemplate },
  { href: "/integrations", label: "Integrations", icon: Blocks },
  { href: "/executions", label: "Executions", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const me = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  const ws = me.currentWorkspace!;
  const switchTo = async (id: string) => {
    await api("/api/me/workspace", { body: { workspaceId: id } });
    await qc.invalidateQueries();
    router.refresh();
  };
  return (
    <div className="flex h-full flex-col bg-navy-950 text-blue-50">
      <div className="px-5 py-5"><Logo light /></div>
      <div className="px-3">
        <Dropdown>
          <DropdownTrigger className="flex w-full items-center gap-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-left text-sm hover:bg-white/[0.08]">
            <div className="flex h-6 w-6 items-center justify-center rounded-md bg-blue-500/20 text-xs font-semibold text-blue-200">{ws.name[0]?.toUpperCase()}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{ws.name}</div>
              <div className="text-[11px] capitalize text-blue-200/60">{ws.role.toLowerCase()} · {me.plan?.name}{me.plan?.status === "TRIALING" ? " trial" : ""}</div>
            </div>
            <ChevronsUpDown className="h-4 w-4 text-blue-200/50" />
          </DropdownTrigger>
          <DropdownContent align="start" className="w-60">
            <DropdownLabel>Workspaces</DropdownLabel>
            {me.workspaces.map((w) => (
              <DropdownItem key={w.id} onSelect={() => switchTo(w.id)}>
                <span className="flex-1 truncate">{w.name}</span>
                {w.id === ws.id && <Check />}
              </DropdownItem>
            ))}
            <DropdownSeparator />
            <DropdownItem onSelect={() => router.push("/onboarding")}><Plus /> New workspace</DropdownItem>
          </DropdownContent>
        </Dropdown>
      </div>
      <nav className="mt-4 flex-1 space-y-0.5 px-3">
        {NAV.map((n) => {
          const active = pathname === n.href || pathname.startsWith(`${n.href}/`);
          return (
            <Link key={n.href} href={n.href} onClick={onNavigate}
              className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors", active ? "bg-white/10 font-medium text-white" : "text-blue-100/70 hover:bg-white/[0.05] hover:text-white")}>
              <n.icon className="h-4 w-4" /> {n.label}
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-white/10 p-3">
        <Dropdown>
          <DropdownTrigger className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-white/[0.06]">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-blue-400 to-indigo-500 text-xs font-semibold text-white">{me.user.name.split(" ").map((s) => s[0]).join("").slice(0, 2).toUpperCase()}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{me.user.name}</div>
              <div className="truncate text-[11px] text-blue-200/60">{me.user.email}</div>
            </div>
          </DropdownTrigger>
          <DropdownContent align="start" className="w-60">
            <DropdownLabel>Theme</DropdownLabel>
            <div className="px-2 pb-2"><ThemeSegmented className="w-full justify-between" /></div>
            <DropdownSeparator />
            <DropdownItem onSelect={() => router.push("/settings?tab=profile")}><User /> Profile</DropdownItem>
            <DropdownItem onSelect={() => router.push("/integrations")}><KeyRound /> Credentials</DropdownItem>
            <DropdownSeparator />
            <DropdownItem danger onSelect={async () => { await api("/api/auth/logout", { method: "POST" }); window.location.href = "/login"; }}><LogOut /> Sign out</DropdownItem>
          </DropdownContent>
        </Dropdown>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const me = useSession();
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 lg:block"><Sidebar /></aside>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72"><Sidebar onNavigate={() => setOpen(false)} /></div>
          <button className="absolute left-[19rem] top-4 text-white" onClick={() => setOpen(false)} aria-label="Close menu"><X /></button>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="sticky top-0 z-30 flex items-center gap-3 border-b bg-background/80 px-4 py-3 backdrop-blur lg:hidden">
          <button onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="h-5 w-5" /></button>
          <Logo />
        </div>
        {!me.user.emailVerifiedAt && (
          <div className="border-b bg-amber-500/10 px-6 py-2 text-xs text-amber-800 dark:text-amber-300">
            Please verify your email address — check your inbox. <Link href="/settings?tab=profile" className="font-medium underline">Resend</Link>
          </div>
        )}
        {me.plan?.status === "TRIAL_EXPIRED" && (
          <div className="border-b bg-red-500/10 px-6 py-2 text-xs text-red-700">Your trial has ended and this workspace is on the Free plan. <Link href="/settings?tab=billing" className="font-medium underline">Choose a plan</Link></div>
        )}
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-8 sm:py-8">{children}</main>
      </div>
    </div>
  );
}

export function PlanBadge() {
  const me = useSession();
  return <Badge tone="info">{me.plan?.name}</Badge>;
}
