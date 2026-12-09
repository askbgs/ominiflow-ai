import { createHash, createSign } from "node:crypto";
import { NodeOperationError, type HttpRequestOptions, type HttpResponse } from "@ominiflow/node-sdk";

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
// Overridable for automated tests or an egress proxy; leave unset in production.
const tokenUrl = () => process.env.GOOGLE_OAUTH_TOKEN_URL || GOOGLE_TOKEN_URL;
const authUrl = () => process.env.GOOGLE_OAUTH_AUTH_URL || GOOGLE_AUTH_URL;

/** Selectable Google services → OAuth scopes. */
export const GOOGLE_SERVICES: Record<string, { label: string; scopes: string[] }> = {
  sheets: { label: "Google Sheets", scopes: ["https://www.googleapis.com/auth/spreadsheets"] },
  drive: { label: "Google Drive", scopes: ["https://www.googleapis.com/auth/drive"] },
  gmail: { label: "Gmail", scopes: ["https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly"] },
  calendar: { label: "Google Calendar", scopes: ["https://www.googleapis.com/auth/calendar"] },
};
const IDENTITY_SCOPES = ["openid", "email"];

export function scopesFor(services: string[]): string[] {
  const set = new Set<string>(IDENTITY_SCOPES);
  for (const s of services) for (const sc of GOOGLE_SERVICES[s]?.scopes ?? []) set.add(sc);
  return [...set];
}

type Http = (url: string, opts?: HttpRequestOptions) => Promise<HttpResponse>;

export interface GoogleCredential {
  __type?: string;
  // OAuth2 (user consent)
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
  email?: string;
  scopes?: string;
  // Service account
  serviceAccountJson?: string;
  impersonateEmail?: string;
}

export function oauthClient(cred: Pick<GoogleCredential, "clientId" | "clientSecret">) {
  const clientId = cred.clientId || process.env.GOOGLE_CLIENT_ID;
  const clientSecret = cred.clientSecret || process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new NodeOperationError("Google OAuth is not configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server, or add a custom client to the credential");
  }
  return { clientId, clientSecret };
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** Signed JWT for the service-account (two-legged) OAuth flow. */
export function serviceAccountAssertion(json: string, scopes: string[], subject?: string, now = Math.floor(Date.now() / 1000)) {
  let sa: { client_email?: string; private_key?: string; token_uri?: string };
  try {
    sa = JSON.parse(json);
  } catch {
    throw new NodeOperationError("Service account JSON is not valid JSON");
  }
  if (!sa.client_email || !sa.private_key) throw new NodeOperationError("Service account JSON must contain client_email and private_key");
  const aud = sa.token_uri || GOOGLE_TOKEN_URL;
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({ iss: sa.client_email, scope: scopes.join(" "), aud, iat: now, exp: now + 3600, ...(subject ? { sub: subject } : {}) }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const sig = signer.sign(sa.private_key).toString("base64url");
  return { assertion: `${header}.${claims}.${sig}`, tokenUrl: aud };
}

const cache = new Map<string, { token: string; exp: number }>();
const cacheKey = (cred: GoogleCredential) => createHash("sha256").update(`${cred.__type}|${cred.refreshToken ?? ""}|${cred.serviceAccountJson ?? ""}|${cred.impersonateEmail ?? ""}`).digest("hex");

async function tokenRequest(http: Http, url: string, form: Record<string, string>) {
  const res = await http(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    timeoutMs: 15_000,
  });
  let data: any = {};
  try {
    data = JSON.parse(res.bodyText);
  } catch {
    /* non-JSON */
  }
  if (res.status !== 200 || !data.access_token) {
    const reason = data.error_description || data.error || `HTTP ${res.status}`;
    const hint = data.error === "invalid_grant" ? " — the Google connection was revoked or expired; reconnect the credential" : "";
    throw new NodeOperationError(`Google sign-in failed: ${reason}${hint}`, undefined, res.status >= 500);
  }
  return data as { access_token: string; expires_in?: number; refresh_token?: string; id_token?: string; scope?: string };
}

/** Access token for a Google credential (cached until shortly before expiry). */
export async function googleAccessToken(cred: GoogleCredential, http: Http, defaultScopes: string[]): Promise<string> {
  const key = cacheKey(cred);
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now() + 60_000) return hit.token;
  let data: { access_token: string; expires_in?: number };
  if (cred.__type === "googleServiceAccount") {
    const { assertion, tokenUrl } = serviceAccountAssertion(cred.serviceAccountJson ?? "", defaultScopes, cred.impersonateEmail || undefined);
    data = await tokenRequest(http, tokenUrl, { grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion });
  } else {
    if (!cred.refreshToken) throw new NodeOperationError("This Google credential is not connected yet — open it and click Sign in with Google");
    const { clientId, clientSecret } = oauthClient(cred);
    data = await tokenRequest(http, tokenUrl(), { grant_type: "refresh_token", refresh_token: cred.refreshToken, client_id: clientId, client_secret: clientSecret });
  }
  cache.set(key, { token: data.access_token, exp: Date.now() + (data.expires_in ?? 3600) * 1000 });
  return data.access_token;
}

/** Authorization-code exchange used by the "Sign in with Google" callback. */
export async function exchangeAuthCode(http: Http, args: { code: string; clientId: string; clientSecret: string; redirectUri: string }) {
  const data = await tokenRequest(http, tokenUrl(), {
    grant_type: "authorization_code",
    code: args.code,
    client_id: args.clientId,
    client_secret: args.clientSecret,
    redirect_uri: args.redirectUri,
  });
  let email: string | undefined;
  if (data.id_token) {
    try {
      // Received directly from Google's token endpoint over TLS, so the payload can be read without re-verifying.
      email = JSON.parse(Buffer.from(data.id_token.split(".")[1], "base64url").toString("utf8")).email;
    } catch {
      /* ignore */
    }
  }
  return { refreshToken: data.refresh_token, email, scope: data.scope ?? "" };
}

export function authorizationUrl(args: { clientId: string; redirectUri: string; scopes: string[]; state: string; loginHint?: string }) {
  const u = new URL(authUrl());
  u.search = new URLSearchParams({
    client_id: args.clientId,
    redirect_uri: args.redirectUri,
    response_type: "code",
    scope: args.scopes.join(" "),
    access_type: "offline",
    prompt: "consent", // always return a refresh token
    include_granted_scopes: "true",
    state: args.state,
    ...(args.loginHint ? { login_hint: args.loginHint } : {}),
  }).toString();
  return u.toString();
}

/**
 * Authenticated JSON call to a Google API with readable errors
 * (e.g. missing scopes → "reconnect with X enabled").
 */
export async function googleApi<T = any>(
  ctx: { http: Http; getCredential: <C>(slot?: string) => Promise<C> },
  service: keyof typeof GOOGLE_SERVICES,
  url: string,
  opts: { method?: string; body?: unknown; rawBody?: string | Uint8Array; contentType?: string; responseEncoding?: "utf8" | "base64"; query?: Record<string, string | number | boolean | undefined> } = {},
): Promise<{ data: T; status: number; headers: Record<string, string>; raw: string }> {
  const cred = await ctx.getCredential<GoogleCredential>("credential");
  const token = await googleAccessToken(cred, ctx.http, GOOGLE_SERVICES[service].scopes);
  const u = new URL(url);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== "") u.searchParams.set(k, String(v));
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  let body: string | Uint8Array | undefined;
  if (opts.rawBody !== undefined) {
    body = opts.rawBody;
    if (opts.contentType) headers["content-type"] = opts.contentType;
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers["content-type"] = "application/json";
  }
  const res = await ctx.http(u.toString(), { method: opts.method ?? "GET", headers, body, timeoutMs: 60_000, maxResponseBytes: 50 * 1024 * 1024, responseEncoding: opts.responseEncoding });
  if (res.status >= 400) {
    let msg = `HTTP ${res.status}`;
    try {
      const e = JSON.parse(res.bodyText);
      msg = e.error?.message ?? e.error_description ?? msg;
    } catch {
      /* not JSON */
    }
    if (/insufficient authentication scopes|insufficientPermissions/i.test(msg)) {
      msg = `${msg} — reconnect the Google credential with ${GOOGLE_SERVICES[service].label} enabled`;
    }
    if (res.status === 404) msg = `${msg} (check the ID, and that the connected Google account can access it)`;
    throw new NodeOperationError(`${GOOGLE_SERVICES[service].label}: ${msg}`, { status: res.status }, res.status === 429 || res.status >= 500);
  }
  let data: any = res.bodyText;
  if (opts.responseEncoding !== "base64" && res.bodyText && (res.headers["content-type"] ?? "").includes("json")) data = JSON.parse(res.bodyText);
  if (opts.responseEncoding !== "base64" && !res.bodyText) data = {};
  return { data, status: res.status, headers: res.headers, raw: res.bodyText };
}
