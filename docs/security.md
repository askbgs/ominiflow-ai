# Security

| Control | Where |
|---|---|
| Passwords | bcrypt (cost 12), min 10 chars with letters+digits |
| Sessions | random 256-bit token in an `httpOnly`, `SameSite=Lax`, `Secure` (prod) cookie; stored as HMAC(AUTH_SECRET); 30-day sliding expiry; all sessions revoked on password reset |
| One-time tokens | email verification / reset / invitations stored hashed, single-use, expiring |
| Enumeration | login uses constant work for unknown users; forgot-password always returns the same message |
| CSRF | every cookie-authenticated mutation requires `Origin`/`Referer` matching the app host |
| Authorization | `workspaceRoute({ role })` checks membership + role server-side on every request; resource queries always include `workspaceId` |
| Rate limiting | Redis fixed windows: login, register, reset, invites, AI, saves, test runs, webhooks (per path and per IP), forms, resume URLs |
| Credential vault | AES-256-GCM with `CREDENTIAL_ENCRYPTION_KEY`, fresh IV per write, AAD = `workspaceId:credentialId`; plaintext never leaves the server — the API returns masked previews only; rotation re-encrypts; delete crypto-shreds the ciphertext |
| Secret leakage | decrypted credential strings are scrubbed from node errors, execution history, logs and webhook responses; sensitive keys (`authorization`, `password`, `token`…) are redacted; exports replace credential ids with placeholders |
| SSRF | URL validation (scheme, embedded creds, blocked hosts such as `*.internal`, `metadata.google.internal`), **DNS validated at connect time** (defeats rebinding), private/link-local/metadata ranges (IPv4+IPv6, mapped, NAT64) blocked, redirects re-validated hop by hop, response size & time caps. Database nodes resolve and check the host the same way. `ALLOW_PRIVATE_NETWORK_REQUESTS=true` is for local development only |
| Expressions | sandboxed interpreter: no `eval`, no globals, prototype access blocked, step budget |
| SQL | identifiers validated + quoted, values always bound parameters, `{{ }}` rejected inside raw SQL text, UPDATE/DELETE require WHERE |
| Webhooks | unguessable paths, optional header secret or HMAC-SHA256 signature (constant-time compare), 1 MB body limit, method checks, rate limits, async by default |
| Headers | CSP, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy, Permissions-Policy, HSTS (prod) |
| Google OAuth | single-use `state` (random, encrypted in Redis, 10-min TTL) bound to the user and workspace; the callback requires the same signed-in user with editor access; refresh tokens stored only in the encrypted vault; `prompt=consent` + `access_type=offline` |
| Audit | `AuditLog` for auth, members, credentials, publishing, activation, billing |
| Data retention | executions older than `EXECUTION_DATA_RETENTION_DAYS` pruned daily; large payloads truncated |

## Custom code nodes

A JavaScript/Python "Code" node is **intentionally not shipped**. Running user code safely needs isolated sandbox infrastructure (e.g. Firecracker / gVisor / a separate sandbox service with CPU, memory, network and time limits). Do not add such a node that executes inside the web or worker process. The node SDK makes it straightforward to add one that calls an external sandbox service.

## Operational checklist

- Generate `AUTH_SECRET` (`openssl rand -base64 48`) and `CREDENTIAL_ENCRYPTION_KEY` (`openssl rand -base64 32`). Losing the encryption key makes stored credentials unrecoverable — back it up.
- Keep `ALLOW_PRIVATE_NETWORK_REQUESTS` unset in production.
- Set `APP_URL` to the public origin (used for CSRF origin checks and links).
