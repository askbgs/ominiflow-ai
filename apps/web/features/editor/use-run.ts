"use client";
import { useCallback, useEffect, useRef } from "react";
import { api } from "@/lib/client/api";
import { useEditor } from "./store";
import type { RunStatus } from "./types";

const STATUS: Record<string, RunStatus> = { SUCCESS: "success", FAILED: "failed", SKIPPED: "skipped", WAITING: "waiting", RUNNING: "running", PENDING: "pending" };

/** Apply a full execution record (node inputs/outputs) to the editor's run state. */
import { asPorts } from "@/lib/client/ports";

export function applyExecution(exe: any) {
  const st = useEditor.getState();
  const nodes: Record<string, any> = {};
  const data: Record<string, any> = {};
  for (const n of exe.nodes ?? []) {
    const input = asPorts(n.input);
    const output = asPorts(n.output);
    nodes[n.nodeId] = { status: STATUS[n.status] ?? "pending", durationMs: n.durationMs ?? undefined, error: n.error?.message, itemCount: output.reduce((a, p) => a + p.length, 0) };
    data[n.nodeId] = { input, output, error: n.error };
  }
  st.patchRun({ executionId: exe.id, status: exe.status, error: exe.error?.message ?? null, nodes, data });
}

/** Live execution tracking over SSE, then hydrate node data from the execution record. */
export function useRun(path: (p: string) => string) {
  const es = useRef<EventSource | null>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);
  const close = () => {
    es.current?.close();
    es.current = null;
    if (poll.current) clearInterval(poll.current);
    poll.current = null;
  };
  useEffect(() => close, []);

  const fetchDetails = useCallback(async (id: string) => {
    const r = await api(path(`/executions/${id}`));
    applyExecution(r.execution);
    return r.execution;
  }, [path]);

  const track = useCallback((executionId: string) => {
    close();
    const st = useEditor.getState();
    st.resetRun(executionId);
    const source = new EventSource(path(`/executions/${executionId}/stream`));
    es.current = source;
    source.onmessage = (m) => {
      const e = JSON.parse(m.data);
      const s = useEditor.getState();
      if (e.type === "execution.started") s.patchRun({ status: "RUNNING" });
      if (e.type === "node.started") s.setNodeRun(e.nodeId, { status: "running" });
      if (e.type === "node.finished") s.setNodeRun(e.nodeId, { status: STATUS[e.status.toUpperCase()] ?? e.status, itemCount: e.itemCount, durationMs: e.durationMs, error: e.error });
      if (e.type === "log") s.patchRun({ log: [...s.run.log, { at: Date.now(), level: e.level, message: e.message, nodeId: e.nodeId }].slice(-200) });
      if (e.type === "execution.finished" || e.type === "execution.waiting") {
        s.patchRun({ status: e.type === "execution.waiting" ? "WAITING" : e.status, error: e.error ?? null });
        fetchDetails(executionId).catch(() => undefined);
        if (e.type === "execution.finished") close();
      }
      if (e.type === "snapshot" && ["SUCCESS", "FAILED", "CANCELLED"].includes(e.status)) {
        fetchDetails(executionId).catch(() => undefined);
        close();
      }
    };
    // Safety net: poll until the run reaches a terminal state, in case events are missed.
    poll.current = setInterval(async () => {
      try {
        const exe = await fetchDetails(executionId);
        if (["SUCCESS", "FAILED", "CANCELLED", "WAITING"].includes(exe.status)) close();
      } catch {
        /* retry next tick */
      }
    }, 3000);
    source.onerror = () => {
      // fall back to a single fetch if the stream drops
      setTimeout(() => fetchDetails(executionId).catch(() => undefined), 1500);
    };
  }, [path, fetchDetails]);

  return { track, fetchDetails, stop: close };
}
