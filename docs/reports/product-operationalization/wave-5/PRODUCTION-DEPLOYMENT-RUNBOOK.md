# Production Deployment Runbook — North Start Commercial Support Platform (Wave 5)

**Status:** Operational Validation Baseline (**Production Cutover = NO-GO** until all §1 external prerequisites are signed off)
**Authority:** `ADR-006`, `ADR-007`, `ADR-009`, `ADR-010..013`, `CAP-2026-12-08`
**Infrastructure Pack:** `product/infra/production/`

---

## 1. Mandatory Go / No-Go Prerequisites (Must Be Completed Before Production Cutover)

The repository ships a validated configuration baseline (`npm run test:prod-infra`), NOT a live production deployment. Before lifting the `NO-GO` hold, Operations + Security must record evidence for all six gates:

1. **Immutable Image Build & Boot Rehearsal:** Build `product/infra/production/Dockerfile`, sign/push an immutable digest to private registry, set `NORTH_START_IMAGE=<registry>/<image>@sha256:...`, and verify boot + `/health/readiness` = `200`.
2. **Keycloak Security & CVE Sign-Off:** Audit and upgrade Keycloak from the local-only `26.1.4` image to a CVE-approved production release with TLS proxy headers (`KC_PROXY_HEADERS=xforwarded`) and locked admin endpoints.
3. **External Secret Manager / KMS:** Provision all runtime secrets (`CREDENTIAL_CUSTODY_MASTER_KEY`, `CONTENT_DIGEST_KEY`, `SESSION_SECRET`, `POSTGRES_PASSWORD`, `KEYCLOAK_DB_PASSWORD`, `OIDC_CLIENT_SECRET`) from KMS/Vault — never store `.env.production` in Git.
4. **Off-Host Backup & WAL Archive:** Configure encrypted off-host PostgreSQL backups (`pg_dump` / WAL shipping) and pass a live restore rehearsal (`node scripts/restore-rehearsal.mjs`).
5. **DNS, ACME TLS & HTTPS Enforcement:** Point `APP_DOMAIN` and `IDP_DOMAIN` to the Caddy TLS proxy; verify `DEPLOYMENT_MODE=production` fails closed if `PUBLIC_BASE_URL` is not `https://` (`production-http-hardening.ts`).
6. **Provider Rights Artifacts:** For any consequential outbound write (`NCB-PROV-03`), bind a signed provider-rights artifact reference; otherwise keep outbound actions disabled.

---

## 2. Cryptographic Key Generation & 90-Day Rotation

Generate 32-byte hex keys using a CSPRNG (never reuse keys across environments):

```bash
openssl rand -hex 32   # CREDENTIAL_CUSTODY_MASTER_KEY
openssl rand -hex 32   # CONTENT_DIGEST_KEY (ADR-009)
openssl rand -hex 32   # SESSION_SECRET
```

**Rotation Cadence:**
- Rotate `SESSION_SECRET` every 90 days (forces clean OIDC re-authentication).
- Rotate `CREDENTIAL_CUSTODY_MASTER_KEY` using versioned envelope re-encryption during a maintenance window.
- Rotate `OIDC_CLIENT_SECRET` in Keycloak realm `north-start` and roll `api` containers zero-downtime.

---

## 3. Step-by-Step Rollout Procedure

1. **Validate configuration pack before deploy:**
   ```bash
   cd product
   npm run test:prod-infra
   npm run security:audit
   ```
2. **Prepare environment file** from `product/infra/production/.env.production.example` (injected by Secret Manager; `.env.production` is gitignored).
3. **Run PostgreSQL migrations (50+ migrations) using the one-shot `migrate` service:**
   ```bash
   docker compose -f product/infra/production/docker-compose.production.yml --profile ops run --rm migrate
   ```
4. **Start production stack (`postgres`, `keycloak`, `api`, `sync-worker`, `caddy`):**
   ```bash
   docker compose -f product/infra/production/docker-compose.production.yml up -d
   ```
5. **Verify readiness, build identity & security headers:**
   ```bash
   curl -fsSI https://${APP_DOMAIN}/health/readiness
   # Confirm HTTP 200 + Strict-Transport-Security, X-Content-Type-Options: nosniff, X-Frame-Options: DENY
   ```
6. **Verify standalone `sync-worker` heartbeat & multi-worker lease soak:**
   ```bash
   node product/scripts/worker-soak-benchmark.mjs
   ```

---

## 4. Observability, SLO & Scheduled Backups

- **Metrics Endpoint:** `GET /v1/ops/metrics?format=prometheus` (requires `AUTH_MODE=oidc`, active `admin` membership, and explicit `OBS_METRICS_OPS_ALLOWLIST`; operational telemetry only, zero PII).
- **Alert Rules:** Load `product/infra/production/prometheus-alerts.yml` into Alertmanager.
- **Automated Backup Verification Cron (daily 02:00 UTC):**
  ```bash
  node product/scripts/backup-verify.mjs
  ```
- **Target SLOs:** Availability >= 99.5%, HTTP 5xx error rate < 2% (5m), p95 API latency < 1000ms, `sync-worker` heartbeat freshness <= 120s.
