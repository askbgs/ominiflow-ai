/** Server-rendered NodeIcon (no client JavaScript) for static pages. */
import * as Icons from "lucide-react";
import { cn } from "@/lib/utils";

export function NodeIconStatic({ name, color, className, size = "md" }: { name: string; color?: string | null; className?: string; size?: "sm" | "md" | "lg" }) {
  const Icon = ((Icons as unknown as Record<string, React.ElementType>)[name] ?? Icons.Box) as React.ElementType;
  const s = size === "sm" ? "h-7 w-7" : size === "lg" ? "h-11 w-11" : "h-9 w-9";
  const i = size === "sm" ? "h-3.5 w-3.5" : size === "lg" ? "h-5 w-5" : "h-4 w-4";
  return (
    <div className={cn("flex shrink-0 items-center justify-center rounded-lg", s, className)} style={{ backgroundColor: `${color ?? "#64748b"}1a`, color: color ?? "#64748b" }}>
      <Icon className={i} />
    </div>
  );
}
