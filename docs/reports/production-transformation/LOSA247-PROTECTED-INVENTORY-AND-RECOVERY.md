# Losa247 Protected Operational Resource Inventory, Backup/Restore Proof & Deployment Sizing

- **Program:** `NORTH START — LOSA247 FIRST ENTERPRISE OPERATIONAL ACTIVATION & CONNECTED INTELLIGENCE PROGRAM`
- **Status:** Operational environment **PROTECTED** (non-disposable); Formal Production Release remains **`NO-GO`** pending Owner Gates & Human UAT.
- **Enterprise Workspace:** `cong-ty-co-phan-losa247` (`Công ty cổ phần Losa247`)
- **Application URL:** `https://app.qual.localhost:3595/v1/app/`
- **Privacy & Custody Rule:** Zero credentials, tokens, backup contents, or customer PII are stored or disclosed in this document.

---

## 1. Protected Operational Resource Inventory (Sec 1)

The historical `qual` naming must **NOT** be treated as disposable engineering infrastructure. All resources below are registered as **PROTECTED OPERATIONAL ASSETS**:

| Asset Class | Identifier / Name | Role | Protection Policy |
|---|---|---|---|
| Application API | `ns-prod-qual-api` (`:3595` via Caddy) | Live Losa247 NestJS/Fastify runtime | Non-destructive immutable image upgrades only (`--no-deps`) |
| Background Sync Worker | `ns-prod-qual-worker` | Lease-fenced sync, workflow & workforce worker | Non-destructive immutable image upgrades only (`--no-deps`) |
| PostgreSQL 16 Database | `ns-prod-qual-pg` (`127.0.0.1:55524`, DB `north_start_qual`) | Enterprise commercial records, 18 connections, 26,442 ads observations, 10,145 source receipts, 441 CRM customers | **NO** resets, **NO** `docker compose down -v`, **NO** synthetic seeding |
| Keycloak Identity Provider | `ns-prod-qual-kc` (`https://id.qual.localhost:8481`, DB `keycloak`) | 2 realms, 30 identities including verified `admin@losa247.vn` | **NO** unapproved identity/workspace deletion |
| Reverse Proxy & TLS | `ns-prod-qual-caddy` (`:3595`, `:8481`) | Local TLS termination for `app.qual.localhost` / `id.qual.localhost` | Preserve TLS material & routes |
| Persistent Volumes | `qualification_qual_pgdata`, `qualification_qual_pgbackups` | Live PostgreSQL data & local backup archives | Strictly protected from `down -v` or prune |
| Secrets & Keyring | `product/infra/production/qualification/.runtime-qual/.env.qual` (git-ignored) | HKDF `CONTENT_DIGEST_MASTER_KEY_BASE64`, `CREDENTIAL_CUSTODY_KEYRING`, session & contact HMAC keys | Never committed; never rotated destructively without dual-read key version retention |
| Legacy Protected Envs | Commercial Stable, AI Lab, Owner UAT, Owner Preview, `main` branch | Existing protected governance baselines | Unmodified |

### Strictly Prohibited Operations on `ns-prod-qual-*`
1. `docker compose down -v` or volume deletion.
2. Destructive database resets or schema rollbacks without backup + isolated rehearsal.
3. Automatic synthetic commercial fixture seeding into `north_start_qual`.
4. Unapproved deletion of workspaces (including the 3 legacy synthetic workspaces co-located in `north_start_qual`) or Keycloak identities.
5. Unapproved credential replacement or external provider calls.

### Separated Ephemeral Engineering Qualification Stack
Destructive testing, migration rehearsals, and synthetic acceptance testing are permanently isolated into:
- Compose definition: `product/infra/production/qualification/docker-compose.ephemeral-qual.yml`
- Containers: `ns-ephem-qual-pg` (`:55525`, tmpfs), `ns-ephem-qual-mailpit` (`:8026`), `ns-ephem-qual-migrate`, `ns-ephem-qual-api` (`:3596`, `PROVIDER_EXECUTION_MODE=synthetic`).
- PG16 CI/integration suites run exclusively against disposable databases on `ns-ads-acceptance-pg` (`127.0.0.1:55514`).

---

## 2. Verified Consistent Backup & Isolated Restore Drill (Sec 1)

Executed on `2026-12-22` prior to any operational image upgrade:

1. **Application DB Backup (`pg_dump -Fc`):**
   - Artifact on `ns-prod-qual-pg`: `/backups/losa247-app-20261222-182957.dump` (`13.7 MB`, exit code `0`).
2. **Keycloak Identity DB Backup (`pg_dump -Fc`):**
   - Artifact on `ns-prod-qual-pg`: `/backups/losa247-kc-20261222-182957.dump` (`210.5 KB`, exit code `0`).
3. **Isolated Target Restore Verification (`ns-ads-acceptance-pg:55514`):**
   - Restored both archives into clean temporary databases (`restore_verify_app`, `restore_verify_kc`) with exit codes `0` and `0`.
   - Verified post-restore row integrity (redacted counts only):
     - `workspace = 4` (including `cong-ty-co-phan-losa247`)
     - `source_connection (Losa247) = 18`
     - `ads_reporting_observation (Losa247) = 26,442`
     - `crm_customer (Losa247) = 441`
     - `source_receipt (Losa247) = 10,145`
     - `keycloak.realm = 2`, `keycloak.user_entity = 30`
   - Dropped temporary restore databases and removed temporary files after verification.

### Safe Upgrade & Rollback Procedure
- **Upgrade (Zero DB Reset):** Build immutable image with exact Git SHA (`--build-arg APP_BUILD_SHA=<SHA>`), verify digest, update `NORTH_START_IMAGE` in `.runtime-qual/.env.qual`, run `qual-migrate` if schema changed, then recreate ONLY `qual-api` and `qual-worker` with `--no-deps`. Re-verify `GET /health/readiness` and row counts (`18` connections, `26,442` ads rows, `10,145` receipts, `441` customers).
- **Rollback:** Revert `NORTH_START_IMAGE` to previous verified digest (`north-start-api:wave-j` / `sha256:41a31f295fc48b199dd46ab366356e9826ecaf0803f6b1fde3922faa1808f48c`), recreate `qual-api` + `qual-worker` (`--no-deps`), and if DB rollback is ever required restore from `/backups/losa247-app-*.dump` + `/backups/losa247-kc-*.dump`.

---

## 3. Measured Runtime Footprint & First-Enterprise Deployment Topology (Sec 16)

Measured live via `docker stats --no-stream` on `2026-12-22`:

| Component | Container | Measured RAM | Measured Idle CPU |
|---|---|---:|---:|
| North Start API | `ns-prod-qual-api` | `81.27 MiB` | `0.01%` |
| Sync/Workforce Worker | `ns-prod-qual-worker` | `58.59 MiB` | `0.00%` |
| PostgreSQL 16 | `ns-prod-qual-pg` | `311.50 MiB` | `0.70%` |
| Keycloak 26.1.4 | `ns-prod-qual-kc` | `683.60 MiB` | `3.86%` |
| Caddy 2.8.4 | `ns-prod-qual-caddy` | `28.34 MiB` | `0.00%` |
| Mailpit (Qual only — NOT Prod SMTP) | `ns-prod-qual-mailpit` | `33.53 MiB` | `0.43%` |
| **Core Stack Subtotal** | — | **`1,196.83 MiB` (~1.17 GiB)** | — |
| Optional Local Semantic Sidecar (E5 + mMARCO) | `semantic-sidecar` | `1,237.20 MiB` (`1.21 GiB` measured) | Burst CPU during query |
| **Combined Steady-State Total** | — | **`2,434.03 MiB` (`2.38 GiB` measured)** | — |

### Deployment Options & Unsatisfied Production Prerequisites
1. **Option A — Private LAN / VPN First-Enterprise Host (Recommended for Losa247 Pilot):**
   - Single dedicated host: **4 vCPU, 8 GiB RAM (16 GiB comfortable with local backups + semantic sidecar), 100 GiB SSD**.
   - Internal DNS + private CA or corporate VPN (zero public Internet exposure required except outbound HTTPS egress from `api`/`worker` to Meta/TikTok/Pancake APIs and optional approved webhook ingress).
2. **Option B — Public Multi-Team Production Topology:**
   - **8 vCPU, 16 GiB RAM** app/worker/IdP host + managed PostgreSQL 16 + automated off-host encrypted backups (3-2-1 policy) + TLS/WAF/rate-limiting + monitoring/alerting (`prometheus-alerts.yml`).
3. **Mandatory Prerequisites Still Open Before Formal Production GO:**
   - Replace Mailpit with real enterprise SMTP (`SPF`/`DKIM`/`DMARC` verified) for invitation, email verification, and password recovery.
   - Enforce Keycloak MFA (`TOTP`/`WebAuthn`) for `admin` and `finance_reviewer` accounts.
   - Configure automated off-host encrypted backups and scheduled restore drills (application DB + Keycloak DB + sealed key escrow).
   - Resolve `CRED-2026-12-17-MCP-01` issuer-side revocation and obtain explicit Owner decisions on applicable Owner Gates (`17/17 HOLD`).
