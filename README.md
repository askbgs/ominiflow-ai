# OminiFlow AI

**Design. Automate. Orchestrate.** — an AI-powered visual workflow automation platform (n8n / Make / Zapier class) built as a multi-tenant SaaS.

- Visual editor (React Flow) with 57 built-in nodes: triggers, branching, merge, loops, batches, persistent waits, data transforms, HTTP/REST/GraphQL, PostgreSQL/MySQL/Oracle, AI (OpenAI, Claude, Gemini, agents), and Google Sheets, Drive, Gmail and Calendar
- "Sign in with Google" (OAuth) or service-account connections — setup in [docs/google-setup.md](docs/google-setup.md)
- Background execution on BullMQ workers with retries, timeouts, cancellation, crash-resume and live monitoring
- AI assistant that turns plain language into a **validated** workflow you review before running
- Webhooks, hosted forms, cron schedules in any timezone (default Asia/Colombo), database polling
- Encrypted credential vault, SSRF protection, workspace isolation, roles, audit logs, usage quotas, plans
- Immutable workflow versions, import/export, templates

## Architecture

See [docs/architecture.md](docs/architecture.md). Two services — `apps/web` (Next.js UI + API) and `apps/worker` (BullMQ) — share packages for the engine, nodes, AI, database and queue. More: [database](docs/database-design.md) · [engine](docs/workflow-engine.md) · [nodes](docs/node-development.md) · [security](docs/security.md) · [deployment](docs/deployment.md) · [status & roadmap](docs/implementation-plan.md).

## Local installation

Requirements: Node 20.11+ (22 recommended), pnpm 10, PostgreSQL 14+, Redis 6+.

```bash
pnpm install
cp .env.example .env
# fill AUTH_SECRET (openssl rand -base64 48) and CREDENTIAL_ENCRYPTION_KEY (openssl rand -base64 32)
```

### Database setup

```bash
createdb ominiflow            # or: docker compose up -d postgres redis
pnpm db:generate
pnpm db:deploy                # or pnpm db:migrate:sql if Prisma's engine CDN is unreachable
pnpm db:seed                  # plans + templates (idempotent)
```

### Redis setup

Any Redis 6+ — `redis-server` locally or `docker compose up -d redis`. Set `REDIS_URL`.

### Running the web app

```bash
pnpm dev:web                  # http://localhost:3000
```

### Running the worker

```bash
pnpm dev:worker               # health: http://localhost:8081/health
```

`pnpm dev` runs both. Open http://localhost:3000, create an account (you get a 14-day Pro trial), and build a workflow.

For local testing of HTTP/database nodes against `localhost`, set `ALLOW_PRIVATE_NETWORK_REQUESTS=true` (never in production).

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | ✓ | PostgreSQL connection string |
| `REDIS_URL` | ✓ | Redis connection string |
| `AUTH_SECRET` | ✓ | 32+ chars; HMAC key for sessions and signed URLs |
| `CREDENTIAL_ENCRYPTION_KEY` | ✓ | 32 bytes base64; credential vault master key — back it up |
| `APP_URL` | ✓ | Public origin (links, CSRF origin check) |
| `WEBHOOK_BASE_URL` |  | Base for displayed webhook URLs (defaults to `APP_URL`) |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` |  | Platform AI keys (workspaces can also add their own credentials) |
| `AI_DEFAULT_PROVIDER` |  | `anthropic` \| `openai` \| `gemini` |
| `ANTHROPIC_MODEL` / `OPENAI_MODEL` / `GEMINI_MODEL` |  | Default models |
| `SMTP_URL`, `EMAIL_FROM` |  | Outgoing email; without SMTP, emails are written to the web log |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |  | Google OAuth client for "Sign in with Google" — set on web **and** worker ([setup](docs/google-setup.md)) |
| `OPENAI_BASE_URL` |  | Any OpenAI-compatible endpoint (OpenRouter, Azure, local gateway) |
| `WORKER_CONCURRENCY` |  | Parallel executions per worker (default 5) |
| `EXECUTION_TIMEOUT_MS` |  | Max run time (default 900000) |
| `EXECUTION_DATA_RETENTION_DAYS` |  | Execution history retention (default 30) |
| `DATABASE_POOL_MAX` |  | pg pool size per process (default 10) |
| `ALLOW_PRIVATE_NETWORK_REQUESTS` |  | `true` only for local development |
| `NODE_ENV` |  | `production` in deployments |

## Testing

```bash
pnpm test                     # unit: engine, expressions, security, AI, Google (54 tests)
pnpm test:integration         # Postgres + Redis + BullMQ (8 tests)
pnpm smoke                    # HTTP end-to-end against running web + worker
PLAYWRIGHT_CHANNEL=chrome pnpm test:e2e   # browser journeys (build/run/publish, forms, menus, theme)
# AI + Google sign-in browser tests use stand-in providers — see the header of
# tests/e2e/ai-assistant.spec.ts and tests/e2e/google-connect.spec.ts
pnpm typecheck && pnpm lint
```

## Deployment

Railway via Infrastructure as Code (`.railway/railway.ts`): Postgres, Redis, `web`, `worker`. Full steps in [docs/deployment.md](docs/deployment.md). Docker: `docker compose up --build`.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Executions stay **Queued** | The worker isn't running or can't reach Redis — check `GET :8081/health` and `REDIS_URL` on the worker |
| `/api/health` returns 503 | It lists which dependency failed (database / redis) |
| "Blocked request to private address" | SSRF protection. Use a public URL, or `ALLOW_PRIVATE_NETWORK_REQUESTS=true` locally |
| `CREDENTIAL_ENCRYPTION_KEY must be 32 bytes` | Generate with `openssl rand -base64 32` |
| Credentials fail to decrypt after redeploy | The encryption key changed — restore the original key |
| Prisma engine download fails (`binaries.prisma.sh`) | The client is engine-free; for migrations use `pnpm db:migrate:sql` |
| Cross-site request blocked (403) | `APP_URL` must match the host you open the app on |
| Webhook returns 404 "not active" | Publish **and** activate the workflow; test URLs only work while "Listen for test event" is on |
| AI panel says no provider configured | Set at least one `*_API_KEY` on the web service |
| "Google sign-in isn't set up on this server" | Set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` ([guide](docs/google-setup.md)) |
| Google `redirect_uri_mismatch` | The OAuth client's redirect URI must be exactly `APP_URL` + `/api/oauth/google/callback` |
| Google nodes fail after ~7 days | OAuth app is in Testing mode — publish it in Google Cloud Console, then reconnect |
