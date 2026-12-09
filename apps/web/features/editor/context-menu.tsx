"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { NodeIcon } from "@/components/node-icon";
import { cn } from "@/lib/utils";
import { useEditor } from "./store";
import type { CatalogNode } from "./types";

/** Keep a floating box inside the viewport. */
function useClamped(x: number, y: number, ref: React.RefObject<HTMLDivElement | null>) {
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - height - 8)) });
  }, [x, y, ref]);
  return pos;
}

/** Close on outside click, Escape, scroll or window blur. */
function useDismiss(ref: React.RefObject<HTMLDivElement | null>, onClose: () => void) {
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("wheel", onClose, { passive: true });
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("wheel", onClose);
    };
  }, [ref, onClose]);
}

export type MenuEntry =
  | { kind?: "item"; label: string; icon?: React.ElementType; shortcut?: string; danger?: boolean; disabled?: boolean; onSelect: () => void }
  | { kind: "separator" }
  | { kind: "label"; label: string };

export function ContextMenu({ x, y, entries, onClose }: { x: number; y: number; entries: MenuEntry[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = useClamped(x, y, ref);
  useDismiss(ref, onClose);
  const items = entries.filter((e, i, a) => !(e.kind === "separator" && (i === 0 || i === a.length - 1 || a[i - 1].kind === "separator")));
  return (
    <div ref={ref} role="menu" style={pos} onContextMenu={(e) => e.preventDefault()} className="fixed z-[60] min-w-[220px] rounded-lg border bg-popover p-1 text-popover-foreground shadow-2xl">
      {items.map((e, i) => {
        if (e.kind === "separator") return <div key={i} className="my-1 h-px bg-border" />;
        if (e.kind === "label") return <div key={i} className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{e.label}</div>;
        const Icon = e.icon;
        return (
          <button
            key={i}
            role="menuitem"
            disabled={e.disabled}
            onClick={() => {
              onClose();
              e.onSelect();
            }}
            className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus:bg-accent disabled:pointer-events-none disabled:opacity-40", e.danger && "text-destructive")}
          >
            {Icon ? <Icon className="h-4 w-4 shrink-0" /> : <span className="w-4" />}
            <span className="flex-1">{e.label}</span>
            {e.shortcut && <kbd className="text-[10px] text-muted-foreground">{e.shortcut}</kbd>}
          </button>
        );
      })}
    </div>
  );
}

const CATEGORY_ORDER = ["trigger", "ai", "apps", "logic", "data", "api", "database", "utility"];

/** Rank: exact name > name prefix > word prefix > name contains > type/description contains. */
export function matchScore(n: Pick<CatalogNode, "name" | "description" | "type"> & { keywords?: string[] }, q: string): number {
  const name = n.name.toLowerCase();
  if (name === q) return 100;
  if (name.startsWith(q)) return 80;
  if (name.split(/[\s/&-]+/).some((w) => w.startsWith(q))) return 60;
  if (name.includes(q)) return 40;
  if (n.keywords?.some((k) => k === q)) return 70;
  if (n.keywords?.some((k) => k.startsWith(q) || k.includes(q))) return 30;
  if (n.type.toLowerCase().includes(q)) return 20;
  if (n.description.toLowerCase().includes(q)) return 10;
  return 0;
}

/** Searchable node picker opened from the context menus. */
export function NodePicker({ x, y, title, excludeTriggers, onPick, onClose }: { x: number; y: number; title: string; excludeTriggers?: boolean; onPick: (type: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const pos = useClamped(x, y, ref);
  useDismiss(ref, onClose);
  const catalog = useEditor((s) => s.catalog);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const list = useMemo(() => {
    const all = [...catalog.values()].filter((n) => !(excludeTriggers && n.trigger));
    const ql = q.trim().toLowerCase();
    if (!ql) return all.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || a.name.localeCompare(b.name));
    return all
      .map((n) => ({ n, score: matchScore(n, ql) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.n.name.localeCompare(b.n.name))
      .map((x) => x.n);
  }, [catalog, q, excludeTriggers]);
  useEffect(() => setActive(0), [q]);
  const pick = (n?: CatalogNode) => {
    if (!n) return;
    onClose();
    onPick(n.type);
  };
  return (
    <div ref={ref} style={pos} onContextMenu={(e) => e.preventDefault()} className="fixed z-[60] w-80 rounded-xl border bg-popover text-popover-foreground shadow-2xl">
      <div className="border-b p-2">
        <div className="px-1 pb-1.5 text-[11px] font-medium text-muted-foreground">{title}</div>
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, list.length - 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              if (e.key === "Enter") { e.preventDefault(); pick(list[active]); }
            }}
            placeholder="Search nodes…"
            className="h-9 w-full rounded-lg border border-input bg-card pl-8 pr-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
      </div>
      <div className="scrollbar-thin max-h-80 overflow-y-auto p-1">
        {list.length === 0 && <p className="p-3 text-xs text-muted-foreground">No matching nodes</p>}
        {list.map((n, i) => (
          <button
            key={n.type}
            onMouseEnter={() => setActive(i)}
            onClick={() => pick(n)}
            className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left", i === active && "bg-accent")}
          >
            <NodeIcon name={n.icon} color={n.color} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium">{n.name}</div>
              <div className="truncate text-[11px] text-muted-foreground">{n.description}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
