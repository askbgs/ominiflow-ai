import { z } from "zod";
import type { CredentialTypeDefinition } from "@ominiflow/node-sdk";
import { safeFetch } from "@ominiflow/shared";
import { testDbConnection } from "./db/driver";
import { googleAccessToken, scopesFor } from "./google/auth";

const googleHttp = (url: string, o: any = {}) => safeFetch(url, { ...o, timeoutMs: 15_000 });

async function testGoogle(d: Record<string, unknown>, type: string) {
  try {
    const token = await googleAccessToken({ ...(d as object), __type: type }, googleHttp, scopesFor(["drive"]).filter((s) => s.startsWith("https")));
    if (type === "googleServiceAccount") return { ok: true, message: "Service account authenticated with Google" };
    const r = await safeFetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${token}` }, timeoutMs: 10_000 });
    const email = r.status === 200 ? JSON.parse(r.bodyText).email : null;
    return { ok: true, message: email ? `Connected as ${email}` : "Connected to Google" };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export const credentialTypes: CredentialTypeDefinition[] = [
  {
    type: "apiKey",
    name: "API Key",
    description: "Static API key sent in a header or query parameter",
    fields: [
      { name: "key", label: "API key", secret: true, required: true },
      { name: "placement", label: "Send in", type: "select", options: ["header", "query"], default: "header" },
      { name: "name", label: "Header / parameter name", default: "X-API-Key" },
    ],
    schema: z.object({ key: z.string().min(1), placement: z.enum(["header", "query"]).default("header"), name: z.string().min(1).default("X-API-Key") }),
  },
  {
    type: "bearerToken",
    name: "Bearer Token",
    description: "Authorization: Bearer <token>",
    fields: [{ name: "token", label: "Token", secret: true, required: true }],
    schema: z.object({ token: z.string().min(1) }),
  },
  {
    type: "basicAuth",
    name: "Basic Authentication",
    description: "HTTP Basic username/password",
    fields: [
      { name: "username", label: "Username", required: true },
      { name: "password", label: "Password", secret: true, required: true },
    ],
    schema: z.object({ username: z.string().min(1), password: z.string() }),
  },
  {
    type: "oauth2",
    name: "OAuth2",
    description: "OAuth2 access token with optional client-credentials or refresh-token renewal",
    fields: [
      { name: "accessToken", label: "Access token", secret: true },
      { name: "tokenUrl", label: "Token URL" },
      { name: "clientId", label: "Client ID" },
      { name: "clientSecret", label: "Client secret", secret: true },
      { name: "refreshToken", label: "Refresh token", secret: true },
      { name: "scope", label: "Scope" },
      { name: "grantType", label: "Renewal grant", type: "select", options: ["none", "client_credentials", "refresh_token"], default: "none" },
    ],
    schema: z
      .object({
        accessToken: z.string().optional(),
        tokenUrl: z.string().url().optional().or(z.literal("")),
        clientId: z.string().optional(),
        clientSecret: z.string().optional(),
        refreshToken: z.string().optional(),
        scope: z.string().optional(),
        grantType: z.enum(["none", "client_credentials", "refresh_token"]).default("none"),
      })
      .refine((d) => d.accessToken || (d.grantType !== "none" && d.tokenUrl), "Provide an access token or a token URL with a renewal grant"),
  },
  {
    type: "customAuth",
    name: "Custom Authentication",
    description: "Arbitrary headers and query parameters (JSON objects)",
    fields: [
      { name: "headers", label: "Headers (JSON object)", type: "text", secret: true },
      { name: "query", label: "Query parameters (JSON object)", type: "text", secret: true },
    ],
    schema: z.object({
      headers: z.string().optional().refine((s) => !s || isJsonObject(s), "Headers must be a JSON object"),
      query: z.string().optional().refine((s) => !s || isJsonObject(s), "Query must be a JSON object"),
    }),
  },
  {
    type: "databaseConnection",
    name: "Database Connection",
    description: "PostgreSQL, MySQL or Oracle connection",
    fields: [
      { name: "dialect", label: "Database", type: "select", options: ["postgres", "mysql", "oracle"], required: true, default: "postgres" },
      { name: "host", label: "Host", required: true },
      { name: "port", label: "Port", type: "number" },
      { name: "database", label: "Database / service name", required: true },
      { name: "user", label: "User", required: true },
      { name: "password", label: "Password", secret: true },
      { name: "ssl", label: "SSL", type: "select", options: ["disable", "require", "verify-full"], default: "require" },
    ],
    schema: z.object({
      dialect: z.enum(["postgres", "mysql", "oracle"]),
      host: z.string().min(1),
      port: z.coerce.number().int().min(1).max(65535).optional(),
      database: z.string().min(1),
      user: z.string().min(1),
      password: z.string().optional(),
      ssl: z.enum(["disable", "require", "verify-full"]).default("require"),
    }),
    test: (d) => testDbConnection(d as any),
  },
  {
    type: "openaiApi",
    name: "OpenAI",
    description: "OpenAI API key",
    fields: [
      { name: "apiKey", label: "API key", secret: true, required: true },
      { name: "baseUrl", label: "Base URL (optional, OpenAI-compatible)" },
    ],
    schema: z.object({ apiKey: z.string().min(10), baseUrl: z.string().url().optional().or(z.literal("")) }),
    test: (d) => testAi(`${String(d.baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "")}/models`, { authorization: `Bearer ${d.apiKey}` }),
  },
  {
    type: "anthropicApi",
    name: "Anthropic Claude",
    description: "Anthropic API key",
    fields: [{ name: "apiKey", label: "API key", secret: true, required: true }],
    schema: z.object({ apiKey: z.string().min(10) }),
    test: (d) => testAi("https://api.anthropic.com/v1/models", { "x-api-key": String(d.apiKey), "anthropic-version": "2023-06-01" }),
  },
  {
    type: "geminiApi",
    name: "Google Gemini",
    description: "Google AI Studio API key",
    fields: [{ name: "apiKey", label: "API key", secret: true, required: true }],
    schema: z.object({ apiKey: z.string().min(10) }),
    test: (d) => testAi("https://generativelanguage.googleapis.com/v1beta/models", { "x-goog-api-key": String(d.apiKey) }),
  },
  {
    type: "googleOAuth2",
    name: "Google (Sign in with Google)",
    description: "Connect a Google account for Sheets, Drive, Gmail and Calendar. Created with the Sign in with Google button.",
    fields: [
      { name: "email", label: "Google account" },
      { name: "scopes", label: "Granted scopes" },
      { name: "refreshToken", label: "Refresh token", secret: true },
      { name: "clientId", label: "Custom OAuth client ID (optional)" },
      { name: "clientSecret", label: "Custom OAuth client secret (optional)", secret: true },
    ],
    schema: z.object({
      refreshToken: z.string().min(10, "Use Sign in with Google to connect this credential"),
      email: z.string().optional(),
      scopes: z.string().optional(),
      clientId: z.string().optional(),
      clientSecret: z.string().optional(),
    }),
    test: (d) => testGoogle(d, "googleOAuth2"),
  },
  {
    type: "googleServiceAccount",
    name: "Google Service Account",
    description: "Server-to-server access with a service account key (share files with the service account's email). Optional domain-wide delegation.",
    fields: [
      { name: "serviceAccountJson", label: "Service account key (JSON)", type: "text", secret: true, required: true },
      { name: "impersonateEmail", label: "Impersonate user (domain-wide delegation, optional)" },
    ],
    schema: z.object({
      serviceAccountJson: z.string().refine((s) => {
        try {
          const j = JSON.parse(s);
          return Boolean(j.client_email && j.private_key);
        } catch {
          return false;
        }
      }, "Paste the full JSON key file (it must contain client_email and private_key)"),
      impersonateEmail: z.string().email().optional().or(z.literal("")),
    }),
    test: (d) => testGoogle(d, "googleServiceAccount"),
  },
  {
    type: "telegramBot",
    name: "Telegram Bot",
    description: "Bot token from @BotFather (use with HTTP Request: https://api.telegram.org/bot<token>/…)",
    fields: [{ name: "token", label: "Bot token", secret: true, required: true }],
    schema: z.object({ token: z.string().min(20) }),
    test: async (d) => {
      const r = await safeFetch(`https://api.telegram.org/bot${d.token}/getMe`, { timeoutMs: 10_000 });
      return r.status === 200 ? { ok: true, message: "Bot token is valid" } : { ok: false, message: `Telegram returned ${r.status}` };
    },
  },
];

function isJsonObject(s: string) {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v);
  } catch {
    return false;
  }
}

async function testAi(url: string, headers: Record<string, string>) {
  try {
    const r = await safeFetch(url, { headers, timeoutMs: 10_000 });
    if (r.status === 200) return { ok: true, message: "Connection successful" };
    return { ok: false, message: `Provider returned HTTP ${r.status}` };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

/** Apply a stored credential to an outgoing HTTP request. */
export async function applyHttpAuth(
  type: string | undefined,
  data: Record<string, any>,
  headers: Record<string, string>,
  url: URL,
): Promise<void> {
  switch (type) {
    case "apiKey":
      if (data.placement === "query") url.searchParams.set(data.name || "api_key", data.key);
      else headers[data.name || "X-API-Key"] = data.key;
      break;
    case "bearerToken":
      headers.authorization = `Bearer ${data.token}`;
      break;
    case "basicAuth":
      headers.authorization = `Basic ${Buffer.from(`${data.username}:${data.password ?? ""}`).toString("base64")}`;
      break;
    case "oauth2":
      headers.authorization = `Bearer ${await oauthToken(data)}`;
      break;
    case "customAuth":
      if (data.headers) Object.assign(headers, JSON.parse(data.headers));
      if (data.query) for (const [k, v] of Object.entries(JSON.parse(data.query))) url.searchParams.set(k, String(v));
      break;
    case "openaiApi":
      headers.authorization = `Bearer ${data.apiKey}`;
      break;
    case "anthropicApi":
      headers["x-api-key"] = data.apiKey;
      break;
    case "geminiApi":
      headers["x-goog-api-key"] = data.apiKey;
      break;
  }
}

const tokenCache = new Map<string, { token: string; exp: number }>();

async function oauthToken(d: Record<string, any>): Promise<string> {
  if (d.grantType === "none" || !d.tokenUrl) {
    if (!d.accessToken) throw new Error("OAuth2 credential has no access token");
    return d.accessToken;
  }
  const cacheKey = `${d.tokenUrl}|${d.clientId}|${d.refreshToken ?? ""}`;
  const hit = tokenCache.get(cacheKey);
  if (hit && hit.exp > Date.now() + 30_000) return hit.token;
  const body = new URLSearchParams({ grant_type: d.grantType });
  if (d.grantType === "refresh_token") body.set("refresh_token", d.refreshToken);
  if (d.scope) body.set("scope", d.scope);
  const basic = Buffer.from(`${d.clientId ?? ""}:${d.clientSecret ?? ""}`).toString("base64");
  const r = await safeFetch(d.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${basic}` },
    body: body.toString(),
    timeoutMs: 15_000,
  });
  if (r.status !== 200) throw new Error(`OAuth2 token request failed (${r.status})`);
  const j = JSON.parse(r.bodyText);
  tokenCache.set(cacheKey, { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 });
  return j.access_token;
}
