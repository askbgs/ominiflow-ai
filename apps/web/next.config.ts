import type { NextConfig } from "next";
import path from "node:path";
import { existsSync } from "node:fs";

// One .env at the repo root serves web + worker (Next itself only reads apps/web/.env). Real env vars win.
for (const f of [path.resolve(process.cwd(), "../../.env"), path.resolve(process.cwd(), ".env")]) {
  if (existsSync(f)) {
    try { process.loadEnvFile(f); } catch { /* unreadable: ignore */ }
    break;
  }
}

const isProd = process.env.NODE_ENV === "production";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
  ...(isProd ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  outputFileTracingRoot: path.join(__dirname, "../../"),
  transpilePackages: [
    "@ominiflow/ai",
    "@ominiflow/core",
    "@ominiflow/database",
    "@ominiflow/node-sdk",
    "@ominiflow/nodes",
    "@ominiflow/queue",
    "@ominiflow/shared",
    "@ominiflow/workflow-engine",
  ],
  serverExternalPackages: ["pg", "mysql2", "oracledb", "bullmq", "ioredis", "@prisma/client", "@prisma/adapter-pg", "nodemailer", "bcryptjs"],
  eslint: { dirs: ["app", "components", "features", "lib"] },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Public webhooks are called cross-origin by design
      { source: "/api/webhooks/:path*", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] },
    ];
  },
};

export default config;
