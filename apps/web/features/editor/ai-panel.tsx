"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useReactFlow } from "@xyflow/react";
import { AlertTriangle, Bot, Check, Loader2, Send, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { NativeSelect, Textarea } from "@/components/ui/input";
import { api, errorMessages } from "@/lib/client/api";
import { useWorkspace } from "@/lib/client/session";
import { useEditor } from "./store";
import type { WorkflowDefinition } from "./types";

interface Msg { role: "user" | "assistant"; content: string; proposal?: WorkflowDefinition | null; issues?: any[]; unsupported?: string[]; missingCredentials?: { nodeName: string; credentialTypes: string[] }[]; applied?: boolean }

const SUGGESTIONS = [
  "Every day at 8 AM, fetch the latest news from an RSS feed, summarize each article using Claude, and send the summary to Telegram for approval.",
  "When a webhook receives a new order, save it to PostgreSQL and send a Slack-style JSON notification for orders above 500.",
  "Explain how this workflow works",
  "Why did the last execution fail and how do I fix it?",
];

/** Minimal, safe markdown: headings, bullets, numbered lists, **bold**, `code`. No HTML injection. */
function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong>
    : part.startsWith("`") && part.endsWith("`") ? <code key={i} className="rounded bg-muted px-1 text-[12px]">{part.slice(1, -1)}</code>
    : part,
  );
}
function renderText(t: string) {
  return String(t ?? "").split("\n").map((raw, i) => {
    const line = raw.trimEnd();
    if (!line.trim()) return <div key={i} className="h-1.5" />;
    const h = line.match(/^#{1,6}\s+(.*)$/);
    if (h) return <p key={i} className="pt-1 font-semibold">{inline(h[1])}</p>;
    const b = line.match(/^\s*[-*•]\s+(.*)$/);
    if (b) return <p key={i} className="flex gap-1.5 pl-2"><span className="text-muted-foreground">•</span><span>{inline(b[1])}</span></p>;
    const n = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (n) return <p key={i} className="flex gap-1.5 pl-2"><span className="text-muted-foreground">{n[1]}.</span><span>{inline(n[2])}</span></p>;
    return <p key={i}>{inline(line)}</p>;
  });
}

export function AiPanel({ onClose }: { onClose: () => void }) {
  const { path, ws, plan } = useWorkspace();
  const workflowId = useEditor((s) => s.workflowId);
  const replace = useEditor((s) => s.replaceDefinition);
  const setName = useEditor((s) => s.setName);
  const rf = useReactFlow();
  const applyProposal = (proposal: WorkflowDefinition) => {
    replace(proposal);
    const current = useEditor.getState().name;
    if (proposal.name && (!current || current.startsWith("Untitled"))) setName(proposal.name);
    setTimeout(() => rf.fitView({ padding: 0.25, maxZoom: 1, duration: 300 }), 50);
  };
  const definition = useEditor((s) => s.definition);
  const info = useQuery({ queryKey: ["ai", ws.id, workflowId], queryFn: () => api(path(`/ai/assistant?workflowId=${workflowId}`)) });
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [input, setInput] = useState("");
  const [intent, setIntent] = useState("auto");
  const [provider, setProvider] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const c = info.data?.conversation;
    if (c && !msgs.length) {
      setConversationId(c.id);
      setMsgs(c.messages.map((m: any) => ({ role: m.role, content: m.content, proposal: m.proposal })));
    }
  }, [info.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Braces matter: newer browsers return a Promise from scrollIntoView, and an effect
    // must never return anything but a cleanup function.
    end.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs]);
  const aiEnabled = plan?.features.includes("ai");
  const providers: string[] = info.data?.providers ?? [];

  const send = async (text: string) => {
    if (!text.trim()) return;
    setMsgs((m) => [...m, { role: "user", content: text }]);
    setInput("");
    setBusy(true);
    try {
      const r = await api(path("/ai/assistant"), { body: { message: text, intent, workflowId, definition: definition(), conversationId, ...(provider ? { provider } : {}) } });
      setConversationId(r.conversationId);
      setMsgs((m) => [...m, { role: "assistant", content: r.reply, proposal: r.workflow, issues: r.issues, unsupported: r.unsupported, missingCredentials: r.missingCredentials }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: "assistant", content: `⚠️ ${errorMessages(e).join(" ")}` }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <Sparkles className="h-4 w-4 text-violet-500" />
        <span className="flex-1 text-sm font-semibold">AI workflow assistant</span>
        <button onClick={onClose} className="rounded p-1 text-muted-foreground hover:bg-accent" aria-label="Close"><X className="h-4 w-4" /></button>
      </div>
      {!aiEnabled ? (
        <div className="p-4 text-sm text-muted-foreground">AI features are available on Pro plans and above. <a href="/settings?tab=billing" className="text-primary">Upgrade</a></div>
      ) : !info.isLoading && !providers.length ? (
        <div className="p-4 text-sm text-muted-foreground">No AI provider is configured on the server. Set <code>ANTHROPIC_API_KEY</code>, <code>OPENAI_API_KEY</code> or <code>GEMINI_API_KEY</code>.</div>
      ) : (
        <>
          <div className="scrollbar-thin flex-1 space-y-3 overflow-y-auto p-4">
            {!msgs.length && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">Describe what you want to automate. I&apos;ll propose a validated workflow you can review, edit, test and publish — I never run anything myself.</p>
                {SUGGESTIONS.map((s) => <button key={s} onClick={() => send(s)} className="block w-full rounded-lg border p-2.5 text-left text-xs hover:bg-accent">{s}</button>)}
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={m.role === "user" ? "ml-8 rounded-xl bg-primary px-3 py-2 text-sm text-primary-foreground" : "space-y-2"}>
                {m.role === "user" ? m.content : (
                  <>
                    <div className="flex gap-2"><Bot className="mt-0.5 h-4 w-4 shrink-0 text-violet-500" /><div className="space-y-1 text-sm leading-relaxed">{renderText(m.content)}</div></div>
                    {m.proposal && (
                      <div className="ml-6 rounded-lg border bg-muted/40 p-3 text-xs">
                        <div className="font-medium">Proposed workflow · {m.proposal.nodes.length} nodes</div>
                        <div className="mt-1 text-muted-foreground">{m.proposal.nodes.map((n) => n.name).join(" → ")}</div>
                        {!!m.unsupported?.length && <p className="mt-2 flex gap-1 text-amber-700"><AlertTriangle className="h-3.5 w-3.5" />Unsupported: {m.unsupported.join(", ")}</p>}
                        {!!m.missingCredentials?.length && <p className="mt-2 text-amber-700">Connect credentials for: {m.missingCredentials.map((c) => c.nodeName).join(", ")}</p>}
                        {!!m.issues?.filter((x) => x.severity === "warning").length && <p className="mt-1 text-muted-foreground">{m.issues.filter((x) => x.severity === "warning").length} warning(s) — check the nodes after applying.</p>}
                        <Button size="sm" className="mt-3" disabled={m.applied} onClick={() => { applyProposal(m.proposal!); setMsgs((all) => all.map((x, j) => (j === i ? { ...x, applied: true } : x))); toast.success("Applied to canvas — review, save and test it"); }}>
                          {m.applied ? <><Check /> Applied</> : "Apply to canvas"}
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </div>
            ))}
            {busy && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Thinking…</div>}
            <div ref={end} />
          </div>
          <div className="space-y-2 border-t p-3">
            <div className="flex gap-2">
              <NativeSelect className="h-8 text-xs" value={intent} onChange={(e) => setIntent(e.target.value)}>
                {[["auto", "Auto"], ["generate", "Generate"], ["modify", "Modify"], ["explain", "Explain"], ["debug", "Debug"], ["optimize", "Optimize"], ["suggest", "Suggest integrations"], ["expression", "Write expression"], ["document", "Document"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </NativeSelect>
              {providers.length > 1 && <NativeSelect className="h-8 w-32 text-xs" value={provider} onChange={(e) => setProvider(e.target.value)}><option value="">Default</option>{providers.map((p) => <option key={p}>{p}</option>)}</NativeSelect>}
            </div>
            <div className="flex gap-2">
              <Textarea className="min-h-[60px] text-sm" placeholder="e.g. Add an IF node that only continues when total > 100" value={input} onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); } }} />
              <Button size="icon" className="self-end" onClick={() => send(input)} disabled={busy} aria-label="Send"><Send /></Button>
            </div>
            <div className="flex justify-between text-[10px] text-muted-foreground"><span>Enter to send · Shift+Enter newline</span>{info.data?.defaultProvider && <Badge tone="muted">{provider || info.data.defaultProvider}</Badge>}</div>
          </div>
        </>
      )}
    </div>
  );
}
