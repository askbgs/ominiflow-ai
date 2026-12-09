"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, CalendarClock, Check, FileInput, FileSpreadsheet, FolderUp, GitBranch, ImagePlus, Inbox, Mail, ScanText, Send, Tags } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Animated mini-canvas: real OminiFlow nodes executing one after another, data travelling
 * along the wires, and a run log with each node's output. Canvas coordinates are 1000 × 400.
 */

type Icon = typeof Bot;
interface DemoNode { id: string; name: string; sub: string; icon: Icon; color: string; x: number; y: number; trigger?: boolean }
interface DemoEdge { from: string; to: string; label?: string }
interface DemoRun { order: string[]; skipped: string[]; outputs: Record<string, string>; title: string }
interface Demo { key: string; tab: string; nodes: DemoNode[]; edges: DemoEdge[]; runs: DemoRun[] }

const W = 1000;
const H = 400;
const NW = 214; // node width
const NH = 66; // node height

const C = { trigger: "#f5b14c", ai: "#a78bfa", logic: "#60a5fa", api: "#22d3ee", google: "#34d399", files: "#38bdf8" };

const DEMOS: Demo[] = [
  {
    key: "lead",
    tab: "New website lead",
    nodes: [
      { id: "form", name: "Form Submission", sub: "Contact form", icon: FileInput, color: C.trigger, x: 6, y: 167, trigger: true },
      { id: "ai", name: "Text Classification", sub: "Hot or cold lead", icon: Tags, color: C.ai, x: 262, y: 167 },
      { id: "if", name: "IF", sub: "category is hot", icon: GitBranch, color: C.logic, x: 520, y: 167 },
      { id: "wa", name: "HTTP Request", sub: "WhatsApp to sales", icon: Send, color: C.api, x: 780, y: 62 },
      { id: "sheet", name: "Google Sheets", sub: "Append row to Leads", icon: FileSpreadsheet, color: C.google, x: 780, y: 272 },
    ],
    edges: [{ from: "form", to: "ai" }, { from: "ai", to: "if" }, { from: "if", to: "wa", label: "true" }, { from: "if", to: "sheet", label: "false" }],
    runs: [
      {
        title: "Priya asks for a WhatsApp bot",
        order: ["form", "ai", "if", "wa"],
        skipped: ["sheet"],
        outputs: { form: '{ name: "Priya", need: "WhatsApp bot for 3 shops" }', ai: '{ category: "hot", confidence: 0.93 }', if: "1 item → true", wa: "200 OK · message sent" },
      },
      {
        title: "Kasun asks a general question",
        order: ["form", "ai", "if", "sheet"],
        skipped: ["wa"],
        outputs: { form: '{ name: "Kasun", need: "Just browsing prices" }', ai: '{ category: "cold", confidence: 0.81 }', if: "1 item → false", sheet: "Row 128 added to Leads" },
      },
    ],
  },
  {
    key: "poster",
    tab: "Daily AI poster",
    nodes: [
      { id: "cron", name: "Schedule", sub: "Every day at 8:00 AM", icon: CalendarClock, color: C.trigger, x: 6, y: 167, trigger: true },
      { id: "img", name: "AI Image Generation", sub: "Poster for today's offer", icon: ImagePlus, color: C.ai, x: 262, y: 167 },
      { id: "drive", name: "Google Drive", sub: "Upload to Posters folder", icon: FolderUp, color: C.google, x: 520, y: 167 },
      { id: "post", name: "HTTP Request", sub: "Post to WhatsApp group", icon: Send, color: C.api, x: 780, y: 167 },
    ],
    edges: [{ from: "cron", to: "img" }, { from: "img", to: "drive" }, { from: "drive", to: "post" }],
    runs: [
      {
        title: "Morning run",
        order: ["cron", "img", "drive", "post"],
        skipped: [],
        outputs: { cron: '{ triggeredAt: "2026-12-10T08:00" }', img: '{ image: { url: "…/files/7c2e…", size: "1.3 MB" } }', drive: '{ name: "offer-dec-10.png", webViewLink: "…" }', post: "200 OK · posted to 1 group" },
      },
    ],
  },
  {
    key: "invoice",
    tab: "Invoice inbox",
    nodes: [
      { id: "mail", name: "Gmail: New Email", sub: "Subject contains invoice", icon: Inbox, color: C.trigger, x: 6, y: 167, trigger: true },
      { id: "extract", name: "Information Extraction", sub: "Supplier, amount, due date", icon: ScanText, color: C.ai, x: 262, y: 167 },
      { id: "row", name: "Google Sheets", sub: "Append to Invoices", icon: FileSpreadsheet, color: C.google, x: 520, y: 167 },
      { id: "reply", name: "Gmail", sub: "Reply: received, thank you", icon: Mail, color: C.google, x: 780, y: 167 },
    ],
    edges: [{ from: "mail", to: "extract" }, { from: "extract", to: "row" }, { from: "row", to: "reply" }],
    runs: [
      {
        title: "Invoice from Lanka Paper Co.",
        order: ["mail", "extract", "row", "reply"],
        skipped: [],
        outputs: { mail: '{ from: "accounts@lankapaper.lk", attachments: 1 }', extract: '{ supplier: "Lanka Paper", amount: 48250, due: "2026-12-24" }', row: "Row 57 added to Invoices", reply: "Sent · thread 18c4…" },
      },
    ],
  },
];

type NodeState = "idle" | "running" | "success" | "skipped";
interface LogRow { id: string; t: number; name: string; out: string }

const edgePath = (a: DemoNode, b: DemoNode) => {
  const x1 = a.x + NW;
  const y1 = a.y + NH / 2;
  const x2 = b.x;
  const y2 = b.y + NH / 2;
  const dx = Math.max(40, (x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
};

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(m.matches);
    const on = () => setReduced(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduced;
}

export function LiveCanvas() {
  const [demoIdx, setDemoIdx] = useState(0);
  const demo = DEMOS[demoIdx];
  const [runIdx, setRunIdx] = useState(0);
  const [states, setStates] = useState<Record<string, NodeState>>({});
  const [taken, setTaken] = useState<Set<string>>(new Set());
  const [packet, setPacket] = useState<{ x: number; y: number } | null>(null);
  const [log, setLog] = useState<LogRow[]>([]);
  const [status, setStatus] = useState<"running" | "success">("running");
  const [execNo, setExecNo] = useState(1041);
  const [visible, setVisible] = useState(true);
  const reduced = usePrefersReducedMotion();
  const paths = useRef<Record<string, SVGPathElement | null>>({});
  const scroller = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => Object.fromEntries(demo.nodes.map((n) => [n.id, n])), [demo]);

  // pause when scrolled away or the tab is hidden
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const run = demo.runs[runIdx % demo.runs.length];
    let cancelled = false;
    const timers: number[] = [];
    let raf = 0;
    const wait = (ms: number) => new Promise<void>((r) => timers.push(window.setTimeout(r, ms)));
    const travel = (key: string, ms: number) =>
      new Promise<void>((resolve) => {
        const p = paths.current[key];
        if (!p) return resolve();
        const len = p.getTotalLength();
        const start = performance.now();
        const step = (now: number) => {
          if (cancelled) return resolve();
          const k = Math.min(1, (now - start) / ms);
          const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
          const pt = p.getPointAtLength(len * e);
          setPacket({ x: pt.x, y: pt.y });
          if (k < 1) raf = requestAnimationFrame(step);
          else {
            setPacket(null);
            resolve();
          }
        };
        raf = requestAnimationFrame(step);
      });

    const finalStates = () => Object.fromEntries(demo.nodes.map((n) => [n.id, run.order.includes(n.id) ? "success" : run.skipped.includes(n.id) ? "skipped" : "idle"])) as Record<string, NodeState>;
    const allTaken = () => new Set(run.order.slice(1).map((id, i) => `${run.order[i]}>${id}`));
    const fullLog = () => run.order.map((id, i) => ({ id, t: 0.3 + i * 0.9, name: byId[id].name, out: run.outputs[id] ?? "" }));

    if (reduced || !visible) {
      setStates(finalStates());
      setTaken(allTaken());
      setLog(fullLog());
      setStatus("success");
      setPacket(null);
      return;
    }

    (async () => {
      setStates(Object.fromEntries(demo.nodes.map((n) => [n.id, "idle"])));
      setTaken(new Set());
      setLog([]);
      setStatus("running");
      await wait(500);
      let elapsed = 0;
      for (let i = 0; i < run.order.length && !cancelled; i++) {
        const id = run.order[i];
        if (i > 0) {
          const key = `${run.order[i - 1]}>${id}`;
          setTaken((s) => new Set(s).add(key));
          await travel(key, 620);
          elapsed += 0.62;
        }
        if (cancelled) return;
        setStates((s) => ({ ...s, [id]: "running" }));
        const dur = byId[id].icon === ImagePlus ? 1400 : byId[id].color === C.ai ? 1000 : 650;
        await wait(dur);
        elapsed += dur / 1000;
        if (cancelled) return;
        setStates((s) => {
          const next: Record<string, NodeState> = { ...s, [id]: "success" };
          if (id === "if") for (const sk of run.skipped) next[sk] = "skipped";
          return next;
        });
        setLog((l) => [...l, { id, t: Math.round(elapsed * 10) / 10, name: byId[id].name, out: run.outputs[id] ?? "" }]);
      }
      if (cancelled) return;
      setStatus("success");
      await wait(3200);
      if (cancelled) return;
      setExecNo((n) => n + 1);
      setRunIdx((r) => r + 1);
    })();
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      cancelAnimationFrame(raf);
    };
  }, [demo, runIdx, reduced, visible, byId]);

  // on narrow screens the canvas scrolls sideways: keep the running node in view
  const runningId = Object.entries(states).find(([, st]) => st === "running")?.[0];
  useEffect(() => {
    const sc = scroller.current;
    if (!sc || !runningId || sc.scrollWidth <= sc.clientWidth) return;
    const n = byId[runningId];
    if (!n) return;
    const center = ((n.x + NW / 2) / W) * sc.scrollWidth;
    sc.scrollTo({ left: Math.max(0, center - sc.clientWidth / 2), behavior: reduced ? "auto" : "smooth" });
  }, [runningId, byId, reduced]);

  const run = demo.runs[runIdx % demo.runs.length];
  const pick = (i: number) => {
    if (i === demoIdx) return;
    setDemoIdx(i);
    setRunIdx(0);
    setExecNo((n) => n + 1);
  };

  return (
    <div ref={root} className="overflow-hidden rounded-2xl border border-[var(--mk-wire)] bg-[var(--mk-panel)] shadow-[0_40px_120px_-40px_rgba(79,139,255,0.35)]">
      <div className="flex flex-wrap items-center gap-1 border-b border-[var(--mk-line)] px-3 py-2" role="tablist" aria-label="Example workflows">
        {DEMOS.map((d, i) => (
          <button key={d.key} role="tab" aria-selected={i === demoIdx} onClick={() => pick(i)}
            className={cn("rounded-md px-3 py-1.5 text-[13px] transition-colors", i === demoIdx ? "bg-[var(--mk-panel-2)] text-white" : "text-[var(--mk-dim)] hover:text-white")}>
            {d.tab}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-2 pr-1 text-[12px] text-[var(--mk-dim)]" aria-live="polite">
          <span className={cn("h-2 w-2 rounded-full", status === "running" ? "animate-pulse bg-[var(--mk-blue)]" : "bg-[var(--mk-green)]")} />
          {status === "running" ? "Running" : "Succeeded"}
        </span>
      </div>
      <div className="grid lg:grid-cols-[1fr_300px]">
        <div ref={scroller} className="overflow-x-auto">
          <div className="lc dot-grid relative min-w-[620px]" style={{ aspectRatio: `${W} / ${H}` }}>
            <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full" aria-hidden>
              {demo.edges.map((e) => {
                const key = `${e.from}>${e.to}`;
                const a = byId[e.from];
                const b = byId[e.to];
                const on = taken.has(key);
                const d = edgePath(a, b);
                return (
                  <g key={key}>
                    <path ref={(el) => { paths.current[key] = el; }} d={d} fill="none" stroke={on ? "#4f8bff" : "#2a3558"} strokeWidth={on ? 2.4 : 2} style={{ transition: "stroke .3s" }} />
                    {e.label && (
                      <text x={b.x - 46} y={b.y + NH / 2 - 8} fill={on ? "#8db4ff" : "#5d6a92"} fontSize="14" className="mono">{e.label}</text>
                    )}
                  </g>
                );
              })}
              {packet && (
                <g>
                  <circle cx={packet.x} cy={packet.y} r="11" fill="#4f8bff" opacity="0.25" />
                  <circle cx={packet.x} cy={packet.y} r="5.5" fill="#cfe0ff" />
                </g>
              )}
            </svg>
            {demo.nodes.map((n) => {
              const st = states[n.id] ?? "idle";
              const I = n.icon;
              return (
                <div key={n.id} data-state={st} data-testid={`demo-node-${n.id}`}
                  className={cn("lc-node absolute flex items-center gap-[1.1cqw] border-2 border-[var(--mk-wire)] bg-[#0b1229] px-[1.2cqw]", n.trigger ? "rounded-l-[3cqw] rounded-r-[1cqw]" : "rounded-[1cqw]")}
                  style={{ left: `${(n.x / W) * 100}%`, top: `${(n.y / H) * 100}%`, width: `${(NW / W) * 100}%`, height: `${(NH / H) * 100}%` }}>
                  <span className="flex h-[3.8cqw] w-[3.8cqw] shrink-0 items-center justify-center rounded-[0.8cqw]" style={{ background: `${n.color}22`, color: n.color }}>
                    <I className="h-[2cqw] w-[2cqw]" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[1.38cqw] font-semibold leading-tight text-white">{n.name}</span>
                    <span className="block truncate text-[1.15cqw] leading-tight text-[var(--mk-dim)]">{n.sub}</span>
                  </span>
                  {st === "success" && (
                    <span className="absolute -right-[0.9cqw] -top-[0.9cqw] flex h-[2.3cqw] w-[2.3cqw] items-center justify-center rounded-full bg-[var(--mk-green)] text-[#05291c]"><Check className="h-[1.5cqw] w-[1.5cqw]" strokeWidth={3} /></span>
                  )}
                  {st === "success" && <span className="absolute -bottom-[2.6cqw] left-0 text-[1.15cqw] text-[var(--mk-green)]">1 item</span>}
                </div>
              );
            })}
          </div>
        </div>
        <aside className="flex min-h-[220px] flex-col border-t border-[var(--mk-line)] bg-[#0a1127] lg:border-l lg:border-t-0" aria-label="Run log">
          <div className="border-b border-[var(--mk-line)] px-4 py-3">
            <p className="text-[13px] font-medium text-white">Execution #{execNo}</p>
            <p className="mt-0.5 truncate text-[12px] text-[var(--mk-dim)]">{run.title}</p>
          </div>
          <ol className="flex-1 space-y-3 px-4 py-3">
            {log.map((r) => (
              <li key={`${execNo}-${r.id}`} className="lc-log-row">
                <div className="flex items-baseline gap-2 text-[12px]">
                  <span className="font-medium text-white">{r.name}</span>
                  <span className="ml-auto tabular-nums text-[var(--mk-dim)]">{r.t.toFixed(1)}s</span>
                </div>
                <p className="mono mt-1 break-words text-[11.5px] leading-snug text-[#a9b7da]">{r.out}</p>
              </li>
            ))}
            {status === "running" && <li className="text-[12px] text-[var(--mk-dim)]">Waiting for the next node…</li>}
          </ol>
        </aside>
      </div>
    </div>
  );
}
