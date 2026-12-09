/**
 * Railway Infrastructure as Code (replaces railway.toml config-as-code, retired 2026-12-01).
 * Apply with:  railway config plan && railway config apply
 *
 * Before the first apply, set these as Railway variables (they are preserved, never stored here):
 *   AUTH_SECRET, CREDENTIAL_ENCRYPTION_KEY, APP_URL, WEBHOOK_BASE_URL
 *   and optionally ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY, SMTP_URL, EMAIL_FROM,
 *   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET (Google integrations)
 */
import { defineRailway, github, postgres, project, redis, service, preserve } from "railway/iac";

const REPO = "YOUR_GITHUB_USER/ominiflow-ai"; // ← change to your repository

export default defineRailway(() => {
  const db = postgres("postgres");
  const cache = redis("redis");

  const shared = {
    NODE_ENV: "production",
    DATABASE_URL: db.env.DATABASE_URL,
    REDIS_URL: cache.env.REDIS_URL,
    AUTH_SECRET: preserve(),
    CREDENTIAL_ENCRYPTION_KEY: preserve(),
    APP_URL: preserve(),
    WEBHOOK_BASE_URL: preserve(),
    AI_DEFAULT_PROVIDER: preserve(),
    ANTHROPIC_API_KEY: preserve(),
    OPENAI_API_KEY: preserve(),
    GEMINI_API_KEY: preserve(),
    SMTP_URL: preserve(),
    // Google Sheets / Drive / Gmail / Calendar (see docs/google-setup.md) — needed by web AND worker
    GOOGLE_CLIENT_ID: preserve(),
    GOOGLE_CLIENT_SECRET: preserve(),
    EMAIL_FROM: preserve(),
    EXECUTION_DATA_RETENTION_DAYS: "30",
  };

  const web = service("web", {
    source: github(REPO, { rootDirectory: "." }),
    build: "pnpm install --frozen-lockfile --prod=false && pnpm build",
    start: "pnpm start:web",
    // Migrations + idempotent seed (plans, templates) before each deploy; failure stops the deploy
    preDeploy: "pnpm db:deploy && pnpm db:seed",
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    env: { ...shared, DATABASE_POOL_MAX: "10" },
  });

  const worker = service("worker", {
    source: github(REPO, { rootDirectory: "." }),
    build: "pnpm install --frozen-lockfile --prod=false && pnpm db:generate",
    start: "pnpm start:worker",
    healthcheck: "/health",
    healthcheckTimeout: 60,
    env: { ...shared, WORKER_CONCURRENCY: "5", DATABASE_POOL_MAX: "10", EXECUTION_TIMEOUT_MS: "900000" },
  });

  return project("ominiflow-ai", { resources: [db, cache, web, worker] });
});
