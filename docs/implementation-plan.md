# Implementation plan & status

Status legend: ✅ implemented and tested · 🟡 implemented, not verified against a live external service · ⏳ not implemented.

| Phase | Scope | Status | Tests |
|---|---|---|---|
| 1 | Monorepo, auth (register, login, logout, forgot/reset, email verification, sessions, profile), workspaces (create, switch, invite, roles, members), dashboard, schema & migrations | ✅ | smoke + Playwright |
| 2 | Visual editor (React Flow), node library, save/load, validation | ✅ | Playwright |
| 3 | Engine, node registry, Manual trigger, HTTP Request, Set, IF, PostgreSQL | ✅ | unit + integration |
| 4 | Redis, BullMQ, background execution, execution history, realtime monitoring (SSE) | ✅ | integration + Playwright |
| 5 | Webhooks, scheduling, retry, error handling, persistent waits, external resume | ✅ | integration + smoke |
| 6 | AI provider abstraction, AI nodes, AI workflow generator, assistant panel | 🟡 | unit (fake provider); not run against live provider APIs |
| 7 | Credential vault, integrations page, additional nodes, templates | ✅ (MySQL/Oracle 🟡) | unit + integration |
| 8 | Tenant isolation, billing foundation, team management, usage limits | ✅ | integration + smoke |
| 7b | Google Sheets, Drive, Gmail, Calendar nodes + polling triggers; Sign in with Google (OAuth authorization-code flow) and service accounts | 🟡 | unit (simulated Google API) + Playwright (stand-in OAuth server); not yet run against real Google |
| 9 | Test suite, security hardening, Railway deployment config | ✅ / 🟡 (IaC not applied to a live Railway project) | — |

## Editor feature checklist

✅ drag & drop · edges · multi-port nodes (IF, Switch with dynamic outputs, Merge inputs) · zoom/pan · mini-map · grid · auto-layout · selection & multi-select (Shift/Ctrl) · copy/paste/duplicate/delete · undo/redo (100 steps) · keyboard shortcuts (Ctrl+S/Z/Y/C/V/D/A, Ctrl+Enter, Delete, Esc) · save · publish · activate/deactivate · version history with compare & restore · validation with per-node indicators · import/export JSON · node search · node grouping · sticky-note comments · live execution preview (statuses, item counts, durations) · config panel with parameters, credentials, input/output inspector, docs, Test step · expression editor with variable picker and live preview · AI assistant panel.

## Known limitations / remaining work

- **Code node** (custom JS/Python) — not shipped by design; needs an external sandbox service (see security.md).
- **AI** — provider adapters and the assistant are unit-tested with a scripted provider; no live API keys were available in the build environment, so verify with real keys after deploy.
- **MySQL / Oracle** nodes — implemented (mysql2, node-oracledb thin mode) but only PostgreSQL was tested live.
- **Email trigger** — receives inbound-email webhooks (Mailgun/SendGrid/Postmark); IMAP polling is not implemented.
- **Loops** — graphs are acyclic; iteration is done with Loop Over Items / Split in Batches (downstream nodes run per item). Cyclic "loop back" edges are not supported yet.
- **OAuth2** — Google has the full "Sign in with Google" flow; the generic OAuth2 credential still supports static tokens plus client-credentials / refresh-token renewal only.
- **Google** — verified against a simulated Google API and a stand-in OAuth server, not live Google. Refreshed access tokens are cached per worker process (not persisted).
- **Billing** — plans, quotas, usage metering and a `BillingProvider` interface with a "manual" provider; Stripe checkout/webhooks are not implemented.
- **Master-key rotation** — per-credential rotation works; re-encrypting all credentials under a new `CREDENTIAL_ENCRYPTION_KEY` (`keyVersion`) needs a migration script.
- **Email verification** is prompted but not required to sign in.
- **Deployment** — Docker images and the Railway IaC file were written but could not be built/applied from the sandbox.
- **Bundle size** — node icons import the full lucide set on a few pages; switch to a static icon map if first-load size matters.
