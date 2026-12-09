# North Start Local Product Runtime Operations Runbook

**Owner Track:** Track A — Reproducible Product Runtime (Directive §3)
**Verified Candidate:** `9bdbcfe7fd52fa90543359af8db4c0673b31bd81` (Hosted CI `47815480419` — 4/4 SUCCESS; `/v1/app/` mounted directly in `product/src/main.ts`)
**Controller:** `product/scripts/runtime-ctl.mjs`
**Unit Tests:** `product/scripts/runtime-ctl.test.mjs`
**Local State Directory (gitignored):** `product/.runtime-local/` (`runtime.env`, `state.json`, `server.log`)

---

## 1. Reserved Ports & Isolated Topology

| Component | Container / Process | Host & Port | Purpose |
|---|---|---|---|
| North Start Backend + Web BFF | `node dist/main.js` (managed PID) | `127.0.0.1:3000` | API (`/v1/*`), OIDC BFF (`/v1/auth/*`), Health (`/health/readiness` or `/v1/health/ready`), React App Shell (`/v1/app/`) |
| Self-Hosted OIDC IdP (Keycloak `26.1.4`) | `ns-op-kc-keycloak-1` | `127.0.0.1:8081` | Realm `north-start`, PKCE S256 client `north-start-web`, audience `north-start-api` |
| Isolated Operational PostgreSQL 16 | `ns-op-pg-55460` | `127.0.0.1:55460` | Database `north_start_op`, user `north_start` (all schema migrations `001`–`042`) |

### Strict Safety Guardrails (Enforced in Code)

1. **Shared PostgreSQL `:55432` (`north-star-pg`) is strictly refused.** Any `DATABASE_URL` or `POSTGRES_PORT=55432` causes `runtime-ctl.mjs` to abort immediately (`FORBIDDEN_SHARED_POSTGRES_PORT`).
2. **CI database `north_start_ci` is strictly refused.** Any URL or `POSTGRES_DB=north_start_ci` aborts immediately (`FORBIDDEN_CI_DATABASE`).
3. **No secret leakage.** `runtime:status`, `runtime:verify`, `state.json`, and error outputs redact passwords, `DATABASE_URL` credentials, 32-byte base64 custody/session keys, JWTs, and Bearer tokens.
4. **Local env file hygiene.** `product/.runtime-local/` is gitignored. Generated `runtime.env` uses mode `0600` on POSIX; on Windows restrict NTFS ACLs to the current user (`icacls product\.runtime-local /inheritance:r /grant:r "$env:USERNAME:(OI)(CI)F"`). Never commit or paste `runtime.env` contents.
5. **No mixed synthetic/live mode.** When `PROVIDER_EXECUTION_MODE=live`, synthetic provider fixture flags (`SOURCE_INTEGRATION_SYNTHETIC_ENABLED`, `EXTERNAL_OAUTH_FIXTURE_ENABLED`) must remain unset/false (`runtime-policy.ts` enforces fail-closed `MIXED_PROVIDER_MODE_FORBIDDEN`).

---

## 2. Build & Lifecycle Commands

Run from `product/` (PowerShell 5.1 uses `;` instead of `&&`):

```powershell
# 1. Build frontend and backend (backend also generates dist/build-identity.json)
cd ..\frontend; npm run build; cd ..\product; npm run build

# 2. Check current status (secret-free human summary or --json)
npm run runtime:status
node scripts/runtime-ctl.mjs status --json

# 3. Start isolated runtime (validates prereqs, runs migrate up, spawns detached dist/main.js, waits for readiness + /v1/app/)
npm run runtime:start

# 4. Strict readiness & SHA parity verification (exits non-zero on mismatch or unhealthy endpoints)
npm run runtime:verify
node scripts/runtime-ctl.mjs verify --json

# 5. Restart (optionally rebuild frontend + backend first)
npm run runtime:restart
node scripts/runtime-ctl.mjs restart --rebuild

# 6. Clean stop (terminates recorded PID and clears state.json)
npm run runtime:stop

# 7. Run runtime controller unit tests
npm run test:runtime-ctl
```

---

## 3. Required Environment Variables for `:3000` Startup

When `product/.runtime-local/runtime.env` does not exist, `runtime:start` generates a local-only template with strict 32-byte base64 keys (`CREDENTIAL_CUSTODY_KEY` and `BROWSER_SESSION_ENCRYPTION_KEY`) if not supplied via environment. Database credentials (`DATABASE_URL` or `POSTGRES_PASSWORD`) are **never hardcoded** and must be supplied in `product/.runtime-local/runtime.env` or the invoking shell.

| Variable | Local Operational Value / Format | Required By |
|---|---|---|
| `PORT` | `3000` | `product/src/main.ts` |
| `NODE_ENV` | `development` | NestJS / `runtime-policy.ts` |
| `DEPLOYMENT_MODE` | `local` (allows loopback HTTP OIDC in local dev) | `postgres.service.ts`, `oidc-config.ts`, `runtime-policy.ts` |
| `PILOT_STORE_MODE` | `postgres` | `postgres.service.ts`, `OidcAuthModule`, `AppModule` |
| `PROVIDER_EXECUTION_MODE` | `live` (or `disabled`) | `runtime-policy.ts`, `IntegrationCatalogService` |
| `DATABASE_URL` (or `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`) | `127.0.0.1:55460` / `north_start_op` (password supplied out-of-band) | `postgres.service.ts`, `migrate.ts` |
| `AUTH_MODE` | `oidc` | `oidc-config.ts`, `OidcAuthModule` |
| `AUTH_DEV_UNSIGNED_TOKENS` | `false` | `browser-session-config.ts` |
| `DEMO_WORKSPACES` | `false` | `oidc-config.ts` |
| `OIDC_BROWSER_ENABLED` | `true` | `browser-session-config.ts` |
| `OIDC_BROWSER_ORIGIN` | `http://127.0.0.1:3000` | `browser-session-config.ts` |
| `OIDC_ISSUER` | `http://127.0.0.1:8081/realms/north-start` | `oidc-config.ts` |
| `OIDC_AUDIENCE` | `north-start-api` | `oidc-config.ts` |
| `OIDC_JWKS_URI` | `http://127.0.0.1:8081/realms/north-start/protocol/openid-connect/certs` | `oidc-config.ts` |
| `OIDC_AUTHORIZATION_ENDPOINT` | `http://127.0.0.1:8081/realms/north-start/protocol/openid-connect/auth` | `browser-session-config.ts` |
| `OIDC_TOKEN_ENDPOINT` | `http://127.0.0.1:8081/realms/north-start/protocol/openid-connect/token` | `browser-session-config.ts` |
| `OIDC_CLIENT_ID` | `north-start-web` | `browser-session-config.ts` |
| `CONTENT_DIGEST_EPHEMERAL` (or `CONTENT_DIGEST_KEYS_JSON`) | `true` (local dev only; production/pilot require `CONTENT_DIGEST_KEYS_JSON`) | `configured-content-digester.ts` (`main.ts` bootstrap) |
| `CREDENTIAL_CUSTODY_KEY` (or `PANCAKE_TOKEN_CUSTODY_KEY`) | Canonical 32-byte base64 key (`/^[A-Za-z0-9+/]{43}=$/`) | `connector-credential-crypto.ts` (`AppModule` bootstrap) |
| `BROWSER_SESSION_ENCRYPTION_KEY` | Canonical 32-byte base64 key (`/^[A-Za-z0-9+/]{43}=$/`) | `pg-browser-session.store.ts` (enables durable PG browser sessions) |

---

## 4. Safe Keycloak User Bootstrap & Password Reset (`:8081`)

Keycloak runs in container `ns-op-kc-keycloak-1` importing `product/infra/keycloak/realm-north-start.json`. Never commit, echo, or pass plaintext passwords through shell variables, container environment variables (`docker exec -e`), or CLI arguments (`--password` / `--new-password`), which expose secrets in process tables (`/proc/<pid>/cmdline`), shell memory, and inspection output.

### Version & CVE Gate Before Non-Local Use

- Local runtime pins Keycloak `26.1.4` strictly for loopback development (`127.0.0.1:8081`).
- **Mandatory pre-staging/pre-production check:** Before any non-local, pilot-server, staging, or production deployment, verify the pinned Keycloak `26.1.4` image against current maintained Keycloak releases and published security advisories/CVEs, and upgrade to a currently supported release behind HTTPS TLS termination.

### Verify OIDC Discovery (Secret-Free)

```powershell
Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8081/realms/north-start/.well-known/openid-configuration' | Select-Object StatusCode
```

### Preferred Workflow: Interactive Keycloak Admin Console

1. Open the local Admin Console directly in your browser: `http://127.0.0.1:8081/admin/`
2. Sign in interactively using the local Keycloak admin credentials (entered directly in the browser form, never in chat or terminal args).
3. Switch to realm `north-start` (top-left realm selector).
4. Under **Users** -> **Add user**, create the local operator account (set **Username**, **Email**, **Email verified = On**, **Enabled = On**).
5. Open the user's **Credentials** tab -> **Set password** interactively (choose **Temporary = Off** if no first-login rotation is needed, or **On** to force an interactive change on first sign-in).
6. Copy the user's **ID** (`sub` UUID) from the user overview page.

### Alternative CLI Workflow: Interactive `kcadm.sh` Prompt (No Plaintext Env / CLI Args)

If using `kcadm.sh` inside `ns-op-kc-keycloak-1`, attach an interactive TTY (`docker exec -it`) and omit `--password` / `--new-password` so `kcadm.sh` prompts directly on stdin without putting secrets in process arguments or environment variables:

```powershell
# 1. Authenticate interactively (kcadm.sh prompts for password on TTY stdin)
docker exec -it ns-op-kc-keycloak-1 /opt/keycloak/bin/kcadm.sh config credentials `
  --server http://127.0.0.1:8081 --realm master --user admin

# 2. Create user in realm north-start (secret-free metadata only)
docker exec ns-op-kc-keycloak-1 /opt/keycloak/bin/kcadm.sh create users -r north-start `
  -s username=operator.local -s email=operator.local@example.test -s emailVerified=true -s enabled=true

# 3. Set or reset password interactively (omit --new-password so kcadm.sh prompts on TTY stdin)
docker exec -it ns-op-kc-keycloak-1 /opt/keycloak/bin/kcadm.sh set-password `
  -r north-start --username operator.local

# 4. Read the user's id (sub UUID) for North Start workspace membership pre-grant
docker exec ns-op-kc-keycloak-1 /opt/keycloak/bin/kcadm.sh get users `
  -r north-start -q username=operator.local --fields id,username,email

# 5. Mandatory cleanup: remove cached kcadm admin tokens after administrative work
docker exec ns-op-kc-keycloak-1 rm -f /opt/keycloak/.keycloak/kcadm.config ~/.keycloak/kcadm.config
```

After creating the user, grant workspace membership in North Start (`POST /v1/workspace/memberships` or Settings -> Quản lý thành viên) using the verified `(iss, sub)` identity. External IdP roles are never treated as North Start workspace roles, and RP-initiated SSO logout (`POST /v1/auth/logout-sso`) terminates the North Start BFF session and redirects to Keycloak end-session without revoking external provider connections.

---

## 5. Endpoint & Asset Serving Notes (Verified at `9bdbcfe`)

1. **Readiness Endpoint Compatibility:** `product/src/api/health.controller.ts` registers `@Get('readiness')` under `@Controller('health')` and `product/src/main.ts` excludes `['health', 'health/readiness', 'v1/health', 'v1/health/readiness']` from global prefix `v1` (serving `/health` and `/health/readiness`). `runtime-ctl.mjs` probes `['/v1/health/ready', '/v1/health/readiness', '/health/readiness']` in order.
2. **Frontend `/v1/app/` Mounting (Resolved in `ec9b431`):** `product/src/main.ts` invokes `registerFrontendApp()` (`product/src/infra/http/register-frontend.ts`) to serve `../frontend/dist` at `/v1/app/` with `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and strict CSP. `runtime:start` and `runtime:verify` assert HTTP 200 on `/v1/app/`.
3. **Runtime Identity Inspection:** `GET /v1/auth/session` returns safe runtime metadata (`deploymentMode`, `authMode`, `providerExecutionMode`, `dataClassification`, `buildSource`, `buildSha`, `builtAt`) with `Cache-Control: no-store`. `runtime:verify` compares both `dist/build-identity.json` and live `/v1/auth/session` `buildSha` against `git rev-parse HEAD`.
