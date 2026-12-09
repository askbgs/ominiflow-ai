import { prisma } from "@ominiflow/database";
import { getRegistry, GOOGLE_SERVICES } from "@ominiflow/nodes";
import { workspaceRoute } from "@/lib/server/api";
import { INTEGRATIONS } from "@/lib/integrations";

/** Integration directory: catalog entries + this workspace's connection status. */
export const GET = workspaceRoute({}, async ({ workspace }) => {
  const reg = getRegistry();
  const creds = await prisma.credential.findMany({ where: { workspaceId: workspace.id, deletedAt: null }, select: { type: true, maskedPreview: true } });
  const byType = new Map<string, number>();
  for (const c of creds) byType.set(c.type, (byType.get(c.type) ?? 0) + 1);
  /** Google OAuth credentials only count for services whose scopes were granted. */
  const googleCount = (services: string[]) =>
    creds.filter((c) => {
      if (c.type === "googleServiceAccount") return true;
      if (c.type !== "googleOAuth2") return false;
      const granted = String((c.maskedPreview as Record<string, string>)?.scopes ?? "");
      return services.every((s) => GOOGLE_SERVICES[s]?.scopes.every((sc) => granted.includes(sc)));
    }).length;
  return {
    integrations: INTEGRATIONS.map((i) => ({
      ...i,
      nodes: i.nodeTypes.map((t) => reg.get(t)).filter(Boolean).map((d) => ({ type: d!.type, name: d!.name })),
      connections: i.googleServices ? googleCount(i.googleServices) : i.credentialTypes.reduce((a, t) => a + (byType.get(t) ?? 0), 0),
    })),
  };
});
