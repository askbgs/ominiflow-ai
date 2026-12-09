import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { AppError, notFound } from "@ominiflow/core";
import { authorizationUrl, GOOGLE_SERVICES, scopesFor } from "@ominiflow/nodes";
import { workspaceRoute } from "@/lib/server/api";
import { googleRedirectUri, saveState } from "@/lib/server/google-oauth";

/** Begin "Sign in with Google": returns Google's consent URL for the popup. */
export const POST = workspaceRoute({ role: "EDITOR", limit: { key: "google-oauth", limit: 20, windowSec: 600 } }, async ({ workspace, user, body }) => {
  const input = await body(
    z.object({
      name: z.string().trim().max(100).optional(),
      services: z.array(z.enum(Object.keys(GOOGLE_SERVICES) as [string, ...string[]])).min(1, "Choose at least one Google service"),
      credentialId: z.string().uuid().optional(),
      clientId: z.string().trim().max(300).optional(),
      clientSecret: z.string().trim().max(300).optional(),
    }),
  );
  if (input.credentialId) {
    const c = await prisma.credential.findFirst({ where: { id: input.credentialId, workspaceId: workspace.id, type: "googleOAuth2", deletedAt: null } });
    if (!c) throw notFound("Credential");
  }
  const clientId = input.clientId || process.env.GOOGLE_CLIENT_ID;
  if (!clientId || !(input.clientSecret || process.env.GOOGLE_CLIENT_SECRET)) {
    throw new AppError(
      "Google sign-in isn't set up on this server. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (Railway variables), or enter your own OAuth client under Advanced.",
      400,
      "google_not_configured",
    );
  }
  const state = await saveState({
    workspaceId: workspace.id,
    userId: user.id,
    name: input.name,
    services: input.services,
    credentialId: input.credentialId,
    clientId: input.clientId || undefined,
    clientSecret: input.clientSecret || undefined,
  });
  return { url: authorizationUrl({ clientId, redirectUri: googleRedirectUri(), scopes: scopesFor(input.services), state }), state, redirectUri: googleRedirectUri() };
});
