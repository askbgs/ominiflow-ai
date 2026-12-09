import "server-only";
import { decryptJson, encryptJson, randomToken } from "@ominiflow/shared";
import { redis } from "@ominiflow/queue";
import { appUrl } from "./mail";

export interface OAuthState {
  workspaceId: string;
  userId: string;
  name?: string;
  services: string[];
  credentialId?: string;
  clientId?: string;
  clientSecret?: string;
}

export type OAuthResult = { status: "done"; credentialId: string; email?: string; warning?: string } | { status: "error"; message: string };

const TTL = 600;
const stateKey = (s: string) => `omini:oauth:${s}`;
const resultKey = (s: string) => `omini:oauthres:${s}`;

export const googleRedirectUri = () => `${appUrl()}/api/oauth/google/callback`;

/** State lives in Redis for 10 minutes, encrypted (it may hold a custom client secret). */
export async function saveState(state: OAuthState): Promise<string> {
  const token = randomToken(24);
  await redis().set(stateKey(token), encryptJson(state, "oauth-state"), "EX", TTL);
  return token;
}

/** Single use: the state is deleted as it is read. */
export async function takeState(token: string): Promise<OAuthState | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const blob = await redis().getdel(stateKey(token));
  if (!blob) return null;
  try {
    return decryptJson<OAuthState>(blob, "oauth-state");
  } catch {
    return null;
  }
}

export async function saveResult(token: string, workspaceId: string, result: OAuthResult) {
  await redis().set(resultKey(token), JSON.stringify({ workspaceId, ...result }), "EX", TTL);
}

export async function readResult(token: string): Promise<(OAuthResult & { workspaceId: string }) | null> {
  const v = await redis().get(resultKey(token));
  return v ? JSON.parse(v) : null;
}
