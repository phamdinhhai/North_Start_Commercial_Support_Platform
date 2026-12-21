# Production Deployment, Qualification & Sandbox Elimination Runbook (Wave I / P10–P11)

> **Status:** Version-controlled production & qualification orchestration verified (`production-infra.test.mjs` 8/8 PASS, Wave I Production Qualification `12/12 PASS` on `https://app.qual.localhost:3595/v1/app/`). **Operational Production Cutover remains `NO-GO`** pending Owner approvals (`O-MAIN`, `O-PROMOTE`, `O-PILOT`, `O-CRED`, `O-AI`).

---

## 1. Version-Controlled Local Production Qualification Stack (`product/infra/production/qualification/`)

All qualification orchestration now lives in version control (zero dependency on temporary scratch directories, zero committed secrets, zero pre-created user accounts).

### Startup (Fresh Rotated Secrets & Immutable Image)
```bash
# 1. Generate rotated local secrets & SAN TLS cert into gitignored .runtime-qual/
NORTH_START_IMAGE=north-start-api:wave-i node product/infra/production/qualification/bootstrap-qualification-env.mjs --rotate

# 2. Build immutable multi-stage container image
docker build -f product/infra/production/Dockerfile -t north-start-api:wave-i .

# 3. Start PostgreSQL 16, Mailpit (SMTP email verification), Keycloak 26.1.4 & Caddy HTTPS
docker compose --env-file product/infra/production/qualification/.runtime-qual/.env.qual \
  -f product/infra/production/qualification/docker-compose.qualification.yml \
  up -d qual-pg qual-mailpit qual-kc qual-caddy

# 4. Run verified forward migrations (001..103, 85 pairs)
docker compose --env-file product/infra/production/qualification/.runtime-qual/.env.qual \
  -f product/infra/production/qualification/docker-compose.qualification.yml \
  run --rm --no-deps qual-migrate

# 5. Start hardened API & Sync/Automation/Workforce worker
docker compose --env-file product/infra/production/qualification/.runtime-qual/.env.qual \
  -f product/infra/production/qualification/docker-compose.qualification.yml \
  up -d qual-api qual-worker
```

### Shutdown, Restart, Upgrade, Backup & Recovery
```bash
# Graceful restart (API + Worker)
docker compose --env-file product/infra/production/qualification/.runtime-qual/.env.qual \
  -f product/infra/production/qualification/docker-compose.qualification.yml restart qual-api qual-worker

# Upgrade to a new immutable image tag + apply forward migrations
NORTH_START_IMAGE=north-start-api:<new-sha> docker compose \
  --env-file product/infra/production/qualification/.runtime-qual/.env.qual \
  -f product/infra/production/qualification/docker-compose.qualification.yml run --rm --no-deps qual-migrate
NORTH_START_IMAGE=north-start-api:<new-sha> docker compose \
  --env-file product/infra/production/qualification/.runtime-qual/.env.qual \
  -f product/infra/production/qualification/docker-compose.qualification.yml up -d --force-recreate qual-api qual-worker

# Logical PostgreSQL backup & verified restore drill
docker exec ns-prod-qual-pg sh -lc 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f /backups/backup-$(date +%Y%m%d-%H%M%S).dump'
docker exec ns-prod-qual-pg sh -lc 'pg_restore -U "$POSTGRES_USER" -d <target_db> --no-owner /backups/<file>.dump'

# Full teardown (preserve volumes: omit -v; wipe volumes: include -v)
docker compose --env-file product/infra/production/qualification/.runtime-qual/.env.qual \
  -f product/infra/production/qualification/docker-compose.qualification.yml down
```

---

## 2. Production Boot Guardrails & Active Internal Capabilities

Wired into BOTH `product/src/main.ts` and `product/src/scripts/sync-worker.ts`:
- Fail-fast startup refusal if any dev/demo/fixture/test-double flag or default secret is set in `DEPLOYMENT_MODE=production`.
- **Multi-Tenant HKDF Content Digest (`CONTENT_DIGEST_MASTER_KEY_BASE64`):** Derives deterministic per-workspace HMAC digest keys (`hkdf-v1`) so newly self-onboarded enterprises immediately support Knowledge governance and Lead ingestion without manual static restarts.
- **Activated Safe Internal Production Capabilities (Wave I):**
  - `DISTRIBUTION_ENABLED=true` + `DISTRIBUTION_ALLOW_ALL_ENTERPRISE_WORKSPACES=true` (production OIDC mode; `DISTRIBUTION_ALLOWED_WORKSPACES` still fails closed on empty/wildcard).
  - `ATTENTION_ENABLED=true` + `ATTENTION_ALLOW_ALL_ENTERPRISE_WORKSPACES=true` (production OIDC+PG mode denying `demo` / `demo-*`; `ATTENTION_ALLOWED_WORKSPACES` still fails closed on empty/wildcard).
  - `WORKFLOW_AUTOMATION_WORKER_ENABLED=true` and `WORKFORCE_SCHEDULE_WORKER_ENABLED=true` (internal draft-only evaluations & schedule ticks; `O-ACTIONS` external dispatch remains strictly forbidden).
  - Optional isolated offline Semantic Retrieval Sidecar (`product/infra/semantic-sidecar/server.py`, `NORTH_START_SEMANTIC_HTTP_URL`, `HF_HUB_OFFLINE=1`, zero public egress).

---

## 3. Protected Environments (Strictly Untouched)

- Commercial Stable `:3000` (`b426fba`, schema `070`), `north_start_op` (`:55460`), AI Lab (`:3100`), Owner UAT (`:3500`), Owner Preview (`:3590`), and protected `main`.
- All 17/17 Owner Gates remain strictly `HOLD`.
