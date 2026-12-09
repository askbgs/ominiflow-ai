import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ominiflow/database";
import { audit, createCredential, updateCredential } from "@ominiflow/core";
import { exchangeAuthCode, oauthClient, GOOGLE_SERVICES } from "@ominiflow/nodes";
import { safeFetch } from "@ominiflow/shared";
import { getSessionUser, membership, roleAtLeast } from "@/lib/server/auth";
import { googleRedirectUri, saveResult, takeState, type OAuthResult } from "@/lib/server/google-oauth";
import { clientIp } from "@/lib/server/api";

export const dynamic = "force-dynamic";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Small page shown in the popup: tells the editor tab via BroadcastChannel, then closes itself. */
function page(state: string, result: OAuthResult) {
  const ok = result.status === "done";
  const payload = JSON.stringify({ type: "ominiflow:google-oauth", state, ...result }).replace(/</g, "\\u003c");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${ok ? "Connected" : "Connection failed"}</title>
<style>body{font-family:system-ui,sans-serif;background:#060b1a;color:#e2e8f0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}
.card{max-width:420px;padding:32px;border:1px solid #1e293b;border-radius:16px;background:#0b1430;text-align:center}
h1{font-size:18px;margin:0 0 8px}p{color:#94a3b8;font-size:14px;margin:0}</style></head>
<body><div class="card"><h1>${ok ? "✅ Google account connected" : "❌ Could not connect Google"}</h1>
<p>${ok ? (result.warning ? esc(result.warning) : "You can close this window and return to OminiFlow.") : esc(result.status === "error" ? result.message : "")}</p></div>
<script>(function(){var m=${payload};try{new BroadcastChannel("ominiflow-oauth").postMessage(m)}catch(e){}
try{window.opener&&window.opener.postMessage(m,location.origin)}catch(e){}${ok && !result.warning ? "setTimeout(function(){window.close()},1200);" : ""}})();</script>
</body></html>`;
  return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const stateToken = q.get("state") ?? "";
  const state = await takeState(stateToken);
  if (!state) return page(stateToken, { status: "error", message: "This sign-in link has expired. Close this window and try again." });

  const finish = async (result: OAuthResult) => {
    await saveResult(stateToken, state.workspaceId, result);
    return page(stateToken, result);
  };

  if (q.get("error")) return finish({ status: "error", message: q.get("error") === "access_denied" ? "Access was not granted." : `Google returned: ${q.get("error")}` });

  // The person finishing sign-in must be the one who started it, and still an editor.
  const session = await getSessionUser();
  if (!session || session.user.id !== state.userId) return finish({ status: "error", message: "Please finish sign-in in the same browser where you started it." });
  const m = await membership(state.userId, state.workspaceId);
  if (!m || !roleAtLeast(m.role, "EDITOR")) return finish({ status: "error", message: "You no longer have editor access to this workspace." });

  try {
    const { clientId, clientSecret } = oauthClient({ clientId: state.clientId, clientSecret: state.clientSecret });
    const tokens = await exchangeAuthCode((url, o) => safeFetch(url, { ...o, timeoutMs: 15_000 }), {
      code: q.get("code") ?? "",
      clientId,
      clientSecret,
      redirectUri: googleRedirectUri(),
    });
    if (!tokens.refreshToken) return finish({ status: "error", message: "Google did not return a refresh token. Remove OminiFlow from your Google account's third-party access and try again." });
    const missing = state.services.filter((s) => !GOOGLE_SERVICES[s].scopes.every((sc) => tokens.scope.includes(sc)));
    const data = {
      refreshToken: tokens.refreshToken,
      email: tokens.email ?? "",
      scopes: tokens.scope,
      ...(state.clientId ? { clientId: state.clientId, clientSecret: state.clientSecret } : {}),
    };
    let credentialId: string;
    if (state.credentialId) {
      await updateCredential(state.workspaceId, state.credentialId, { data });
      credentialId = state.credentialId;
    } else {
      const services = state.services.map((s) => GOOGLE_SERVICES[s].label.replace("Google ", "")).join(", ");
      const c = await createCredential(state.workspaceId, state.userId, { name: state.name || `Google ${services}${tokens.email ? ` (${tokens.email})` : ""}`, type: "googleOAuth2", data });
      credentialId = c.id;
    }
    await prisma.integration.upsert({
      where: { workspaceId_key: { workspaceId: state.workspaceId, key: "google" } },
      update: { credentialId, lastTestedAt: new Date(), lastTestOk: true },
      create: { workspaceId: state.workspaceId, key: "google", credentialId, lastTestedAt: new Date(), lastTestOk: true },
    });
    await audit({ workspaceId: state.workspaceId, userId: state.userId, action: "credential.google_connected", targetType: "credential", targetId: credentialId, meta: { email: tokens.email, services: state.services }, ip: clientIp(req) });
    const warning = missing.length
      ? `Connected, but permission for ${missing.map((s) => GOOGLE_SERVICES[s].label).join(", ")} was not granted. Reconnect and tick every checkbox on Google's consent screen to use those nodes.`
      : undefined;
    return finish({ status: "done", credentialId, email: tokens.email, warning });
  } catch (e) {
    return finish({ status: "error", message: (e as Error).message });
  }
}
