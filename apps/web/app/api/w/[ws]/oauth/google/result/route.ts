import { workspaceRoute } from "@/lib/server/api";
import { readResult } from "@/lib/server/google-oauth";

/** Fallback status check for the sign-in popup (in case the browser blocks cross-tab messages). */
export const GET = workspaceRoute({}, async ({ workspace, req }) => {
  const state = req.nextUrl.searchParams.get("state") ?? "";
  const r = await readResult(state);
  if (!r || r.workspaceId !== workspace.id) return { status: "pending" };
  const { workspaceId: _w, ...rest } = r;
  return rest;
});
