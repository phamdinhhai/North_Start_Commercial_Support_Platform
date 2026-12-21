# Production Deployment, Recovery & Sandbox Elimination Runbook (Workstreams P10 & P11)

> **Status:** Engineering & deployment-hardening baseline verified locally (`production-boot-guardrails.spec.ts` + `production-infra.test.mjs` PASS). **Production Cutover remains `NO-GO`** pending Owner approvals (`O-MAIN`, `O-PROMOTE`, `O-PILOT`, `O-PROD`).

---

## 1. P11 Production Boot Guardrails & Infrastructure Fixes

### Fail-Fast Startup Refusal (`product/src/application/runtime/production-boot-guardrails.ts`)
Wired into BOTH `product/src/main.ts` and `product/src/scripts/sync-worker.ts`. When `DEPLOYMENT_MODE=production` (or `NODE_ENV=production`), startup immediately throws `ProductionBootGuardrailError` if ANY of the following is present:
- `AUTH_MODE !== 'oidc'` (refuses legacy auth)
- `OIDC_FIXTURE_IDP=true`, `AUTH_DEV_UNSIGNED_TOKENS=true`, `DEMO_WORKSPACES=true`, `BOOTSTRAP_TOKEN` set
- `SYNTHETIC_PILOT_ONLY=true`, `PILOT_SYNTHETIC_ONLY=true`, `SOURCE_INTEGRATION_SYNTHETIC_ENABLED=true`, `CONVERSATION_DRAFT_FIXTURE_ENABLED=true`, `NORTH_START_LAB_RUNTIME=true`, or **any** `*_FIXTURE_ENABLED=true`
- `NORTH_START_ALLOW_SYNTHETIC_MEDIA_LOOPBACK=true` (SSRF loopback bypass also hard-blocked at `media-asset.controller.ts`)
- `MODEL_PROVIDER_MODE` in `test_double | loopback_registry | synthetic`
- `KNOWLEDGE_ENABLED=true` with `KNOWLEDGE_SYNTHETIC_ONLY !== 'false'`
- Missing or default `NORTH_START_CONTACT_HMAC_KEY`, missing `AI_MODEL_CREDENTIAL_ENCRYPTION_KEY`, default `POSTGRES_PASSWORD=north_star`, missing `BROWSER_SESSION_ENCRYPTION_KEY`, or disabled `NORTH_START_REQUIRE_IMMUTABLE_MANIFEST`

### Container, Compose & Keycloak Fixes (`product/infra/production/`)
1. **`Dockerfile`:** Added `COPY product/migrations ./migrations` in `backend-builder` stage so `npm run build` cleanly snapshots `dist/migrations/` and SHA-256 `dist/migrations-manifest.json` without `ENOENT`.
2. **`docker-compose.production.yml` & `.env.production.example`:**
   - Added full OIDC, `NORTH_START_REQUIRE_IMMUTABLE_MANIFEST=true`, `NORTH_START_CONTACT_HMAC_KEY`, `AI_MODEL_CREDENTIAL_ENCRYPTION_KEY`, `NORTH_START_SEMANTIC_LOCAL_ENABLED=false`, `KNOWLEDGE_SYNTHETIC_ONLY=false`, `MODEL_PROVIDER_MODE=disabled`, and `OIDC_END_SESSION_ENDPOINT` across `migrate`, `api`, and `sync-worker`.
3. **Production Keycloak Realm Template (`realm-north-start.production.template.json`):**
   - Replaced dev `http://127.0.0.1:3000/*` realm mount with HTTPS-only `sslRequired: "all"`, `https://${APP_DOMAIN}/v1/auth/callback` redirect URI, and `PKCE S256`.
4. **Seed Route Production Lock:** `POST /v1/crm/catalog/seed-education` (`native-crm.controller.ts`) now returns `403 PRODUCTION_SEED_FORBIDDEN` in production.

---

## 2. Clean Production Startup, Backup & Recovery Commands

```bash
# 1. Build immutable pinned container image from repo root
docker build -f product/infra/production/Dockerfile \
  --build-arg APP_BUILD_SHA=$(git rev-parse HEAD) \
  -t north-start-api:<sha> .

# 2. Configure isolated secrets (never commit .env.production)
cp product/infra/production/.env.production.example product/infra/production/.env.production
chmod 600 product/infra/production/.env.production

# 3. Run forward migrations (001..103, 85 pairs, verified against SHA-256 manifest)
docker compose --env-file product/infra/production/.env.production \
  -f product/infra/production/docker-compose.production.yml \
  run --rm --no-deps migrate

# 4. Start clean production runtime (read-only rootfs, non-root UID 1000, internal DB/IdP network)
docker compose --env-file product/infra/production/.env.production \
  -f product/infra/production/docker-compose.production.yml up -d

# 5. Verify health & readiness
curl -sf https://<APP_DOMAIN>/v1/health
curl -sf https://<APP_DOMAIN>/v1/health/readiness
```

- **Target Recovery Objectives (for Owner ratification):** RPO ≤ 24h (WAL archiving enabled in `postgres` service), RTO ≤ 4h. Requires offsite backup escrow & live restore drill on production topology prior to `O-PROMOTE`.
- **Protected Environments Untouched:** `:3000` (Commercial Stable `b426fba`, schema `070`), `north_start_op` (`:55460`), AI Lab (`:3100`), Owner UAT (`:3500`, `north_start_owner_uat`), Owner Preview (`:3590`, `north_start_owner_preview`), and protected `main`.

---

## 3. P10 Impeccable v4.13.16 Sandbox Elimination & Production UI Summary

Applied Impeccable v4.13.16 (`Operate` mode, `#0F1C36` Navy shell, `#2457D6` accent, plain business Vietnamese):
- **`frontend/src/providers/north-start.tsx`:** Added `isProductionMode(session)` and fixed `workspaceClassification()` so production workspaces never default to `'synthetic'`.
- **`frontend/src/app/Layout.tsx`:** Gated `"Không gian minh họa"` badge strictly out of `deploymentMode === 'production'`.
- **`frontend/src/modules/integrations/IntegrationsPage.tsx`:** Gated `MetaPreLeadReview` and the entire `"Chẩn đoán & Công cụ môi trường cách ly"` sandbox block (`SyntheticProviderReadPanel`, `GovernedTagFixturePanel`, `MetaLeadQualificationPanel`, `P3 SEND_UNRESOLVED · P4 NOT_TESTED · P5 NOT_VERIFIED`) strictly out of production.
- **`frontend/src/modules/assist/ModelManagementCenterPanel.tsx`:** Removed hardcoded `http://127.0.0.1:41999` default, `(AG-05)`, and `theo chuẩn I-03` from operator UI.
- **`frontend/src/modules/tasks/SalesDailyIntelligenceCard.tsx`:** Replaced `AG-06 / AIX-05`, `I-03`, `AIP-04`, `DETERMINISTIC_RULES`, `MODEL_ASSISTED_TEST_DOUBLE`, and `#/ai-center` leaks with plain Vietnamese business copy while preserving test IDs.
- **`frontend/src/modules/settings/EnterpriseGovernancePanel.tsx` (wired into `SettingsPage.tsx`):** New clean Impeccable Operate panel for Branch/Department/Team management, Effective Permissions inspection, and 6-step Enterprise Onboarding Checklist.
