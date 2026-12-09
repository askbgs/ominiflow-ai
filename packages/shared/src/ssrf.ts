import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { LookupFunction } from "node:net";

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata",
  "instance-data",
  "kubernetes.default",
  "kubernetes.default.svc",
]);

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, o) => (acc << 8) + Number(o), 0) >>> 0;
}

const V4_BLOCKS: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local incl. cloud metadata 169.254.169.254
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    return V4_BLOCKS.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (ipv4ToInt(base) & mask);
    });
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === "::" || lower === "::1") return true;
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    if (/^f[cd]/.test(lower)) return true; // fc00::/7 unique local
    if (/^fe[89ab]/.test(lower)) return true; // fe80::/10 link local
    if (lower.startsWith("ff")) return true; // multicast
    if (lower.startsWith("64:ff9b:")) return true; // NAT64 can reach v4 internals
    if (lower.startsWith("fd00:ec2")) return true; // AWS IMDS v6
    return false;
  }
  return true; // unknown format → block
}

const privateAllowed = () => process.env.ALLOW_PRIVATE_NETWORK_REQUESTS === "true";

/** DNS lookup that rejects private addresses — used at connect time, so DNS rebinding cannot bypass it. */
export const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return (callback as any)(err);
    const list = addresses as unknown as { address: string; family: number }[];
    if (!privateAllowed()) {
      const bad = list.find((a) => isPrivateIp(a.address));
      if (bad) {
        return (callback as any)(new SsrfBlockedError(`Blocked request to private address ${bad.address} (${hostname})`));
      }
    }
    if ((options as any)?.all) return (callback as any)(null, list);
    const first = list[0];
    if (!first) return (callback as any)(new Error(`No address for ${hostname}`));
    (callback as any)(null, first.address, first.family);
  });
};

export function assertSafeUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SsrfBlockedError(`Invalid URL: ${raw}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SsrfBlockedError(`Protocol ${url.protocol} is not allowed`);
  }
  if (url.username || url.password) {
    throw new SsrfBlockedError("Credentials in URL are not allowed; use a credential instead");
  }
  if (privateAllowed()) return url;
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".railway.internal")) {
    throw new SsrfBlockedError(`Host ${host} is blocked`);
  }
  if (net.isIP(host) && isPrivateIp(host)) {
    throw new SsrfBlockedError(`Blocked request to private address ${host}`);
  }
  return url;
}

export interface SafeFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  timeoutMs?: number;
  maxRedirects?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
  responseEncoding?: "utf8" | "base64";
}

export interface SafeFetchResponse {
  status: number;
  headers: Record<string, string>;
  bodyText: string;
  url: string;
}

/**
 * HTTP client with SSRF protection: validates the URL, validates every resolved IP at
 * connect time, follows redirects manually (re-validating each hop), and caps time and size.
 */
export async function safeFetch(rawUrl: string, opts: SafeFetchOptions = {}): Promise<SafeFetchResponse> {
  const maxRedirects = opts.maxRedirects ?? 5;
  let url = assertSafeUrl(rawUrl);
  let method = (opts.method ?? "GET").toUpperCase();
  let body = opts.body;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await requestOnce(url, method, opts.headers ?? {}, body, opts);
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
      url = assertSafeUrl(new URL(res.headers.location, url).toString());
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
        method = "GET";
        body = undefined;
      }
      continue;
    }
    return { ...res, url: url.toString() };
  }
  throw new Error(`Too many redirects (>${maxRedirects})`);
}

function requestOnce(
  url: URL,
  method: string,
  headers: Record<string, string>,
  body: string | Uint8Array | undefined,
  opts: SafeFetchOptions,
): Promise<Omit<SafeFetchResponse, "url">> {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const maxBytes = opts.maxResponseBytes ?? 10 * 1024 * 1024;
  const mod = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(
      url,
      {
        method,
        headers: { "user-agent": "OminiFlow-AI/1.0", ...headers },
        lookup: guardedLookup,
        timeout: timeoutMs,
        signal: opts.signal,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            req.destroy(new Error(`Response exceeded ${maxBytes} bytes`));
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => {
          const h: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) h[k] = Array.isArray(v) ? v.join(", ") : v;
          resolve({ status: res.statusCode ?? 0, headers: h, bodyText: Buffer.concat(chunks).toString(opts.responseEncoding ?? "utf8") });
        });
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error(`Request timed out after ${timeoutMs}ms`)));
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
