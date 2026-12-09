"use client";
import { useMemo, useState } from "react";
import { Search, Star } from "lucide-react";
import { NodeIcon } from "@/components/node-icon";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useEditor } from "./store";
import { matchScore } from "./context-menu";
import type { CatalogNode } from "./types";

const CATEGORIES: { key: string; label: string }[] = [
  { key: "trigger", label: "Triggers" },
  { key: "ai", label: "AI" },
  { key: "apps", label: "Apps (Google)" },
  { key: "logic", label: "Flow & logic" },
  { key: "data", label: "Data transformation" },
  { key: "files", label: "Files & conversion" },
  { key: "api", label: "HTTP & APIs" },
  { key: "database", label: "Databases" },
  { key: "utility", label: "Utility" },
];

function readList(key: string): string[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]");
  } catch {
    return [];
  }
}

export function NodeLibrary({ onAdd }: { onAdd: (type: string) => void }) {
  const catalog = useEditor((s) => s.catalog);
  const [q, setQ] = useState("");
  const [favs, setFavs] = useState<string[]>(() => (typeof window === "undefined" ? [] : readList("omni:favNodes")));
  const recent = typeof window === "undefined" ? [] : readList("omni:recentNodes");
  const all = useMemo(() => [...catalog.values()], [catalog]);
  const match = (n: CatalogNode) => !q || matchScore(n, q.trim().toLowerCase()) > 0;
  const toggleFav = (t: string) => {
    const next = favs.includes(t) ? favs.filter((x) => x !== t) : [...favs, t];
    setFavs(next);
    try {
      localStorage.setItem("omni:favNodes", JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };
  const Item = ({ n }: { n: CatalogNode }) => (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("application/ominiflow-node", n.type);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => onAdd(n.type)}
      className="group flex cursor-grab items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-accent active:cursor-grabbing"
      title={n.description}
    >
      <NodeIcon name={n.icon} color={n.color} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium">{n.name}</div>
        <div className="truncate text-[11px] text-muted-foreground">{n.description}</div>
      </div>
      <button onClick={(e) => { e.stopPropagation(); toggleFav(n.type); }} className={cn("p-0.5", favs.includes(n.type) ? "text-amber-500" : "text-transparent group-hover:text-muted-foreground")} aria-label="Favorite">
        <Star className="h-3.5 w-3.5" fill={favs.includes(n.type) ? "currentColor" : "none"} />
      </button>
    </div>
  );
  const section = (label: string, nodes: CatalogNode[]) =>
    nodes.length ? (
      <div key={label} className="mb-3">
        <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
        {nodes.map((n) => <Item key={n.type} n={n} />)}
      </div>
    ) : null;
  return (
    <div className="flex h-full flex-col">
      <div className="p-3">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input placeholder="Search nodes…" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <div className="scrollbar-thin flex-1 overflow-y-auto px-2 pb-4">
        {!q && section("Favorites", favs.map((t) => catalog.get(t)).filter(Boolean) as CatalogNode[])}
        {!q && section("Recently used", recent.map((t) => catalog.get(t)).filter(Boolean).slice(0, 5) as CatalogNode[])}
        {q.trim()
          ? section("Best matches", all.filter(match).sort((a, b) => matchScore(b, q.trim().toLowerCase()) - matchScore(a, q.trim().toLowerCase())))
          : CATEGORIES.map((c) => section(c.label, all.filter((n) => n.category === c.key)))}
      </div>
    </div>
  );
}
