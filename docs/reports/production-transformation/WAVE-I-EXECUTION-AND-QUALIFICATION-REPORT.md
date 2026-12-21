# NORTH START — WAVE I EXECUTION & PRODUCTION QUALIFICATION REPORT

> **Program:** `NORTH-START-PRODUCTION-TRANSFORMATION-MASTER-EXECUTION-ORDER.md` — Wave I: Full Business Activation, AI Task Completion & First Enterprise Operations
> **Branch:** `candidate/unified-runtime-closure`
> **Schema Head:** `103_wave_g_enterprise_governance_identity_ai_ops` (85 migration pairs)
> **Owner Gates:** **17/17 `HOLD`** (zero live provider calls, \$0 hosted LLM spend, zero external mutations)
> **Operational Production Release Verdict:** **`NO-GO`** (pending Owner qualification gates, blinded human SME grading, formal 6-persona Human UAT, and promotion approval)

---

## 1. Exact Status Separation (Zero Conflation)

| Dimension | Status | Concrete Evidence |
|---|---|---|
| **Local Production-Mode Qualification** | **12/12 PASS** | `docs/reports/production-transformation/WAVE-I-PROD-QUAL-EVIDENCE.json` (immutable Docker digest `sha256:a938cecad5d524cd640bad973472ea3026ff3448038ba8ebe2ade91659778493`, 0 pre-created users, real Keycloak 26.1.4 registration + Mailpit email verification, `quoteStatus: 201`) |
| **Composable Commercial AI (Track A Offline)** | **30/30 Structural PASS · 6/6 Wave H Task Defects Resolved** | `EVAL09-WAVE-I-REPORT.json`, `EVAL09-WAVE-I-BLINDED-SME-PACKET.json`, `copilot-commercial-resolver.holdout.spec.ts` (10/10 PASS) |
| **Offline Semantic Retrieval Sidecar** | **VERIFIED OFFLINE** | `product/infra/semantic-sidecar/server.py` loaded pinned `intfloat/multilingual-e5-small@614241f...` (384d) + `cross-encoder/mmarco-mMiniLMv2-L12-H384-v1@1427fd6...` with `HF_HUB_OFFLINE=1`, `networkCalls=0`; `WAVE-I-SEMANTIC-RETRIEVAL-BENCHMARK.json` |
| **AI Commercial Reasoning Quality** | **`PENDING_BLINDED_HUMAN_SME_EVALUATION`** | Track B hosted LLM strictly `BLOCKED_O_AI_HOLD` (0 hosted calls, \$0 spend); blinded Track A packet ready for independent SME scoring |
| **Live Connected Data (Pancake / Meta / TikTok / Media)** | **`HOLD` (17/17 Owner Gates)** | Zero unauthorized live reads, zero recurring provider sync activated, `O-MEDIA HOLD` preserved |
| **6-Persona Formal Human UAT** | **`PENDING` (`O-PILOT HOLD`)** | Candidate qualification stack & 12 populated 4-viewport screenshots ready; automated Playwright never substitutes for human usability acceptance |

---

## 2. Summary of Wave I Deliverables Implemented & Verified

### A. Exact-Artifact & Version-Controlled Deployment Governance (Section 1)
- Moved qualification orchestration out of temporary scratch directories into version-controlled `product/infra/production/qualification/` (`docker-compose.qualification.yml`, `realm-north-start.qualification.template.json`, `Caddyfile.qualification`, `bootstrap-qualification-env.mjs`).
- Added `.gitignore` rule for `product/infra/production/qualification/.runtime-qual/`; rotated all qualification secrets & certs; **0 pre-created users or passwords** in realm templates.
- Wired `CONTENT_DIGEST_MASTER_KEY_BASE64` (HKDF `hkdf-v1`) into both production and qualification Compose so newly self-onboarded enterprises immediately ingest Knowledge documents and Leads without static key re-deployment.
- Verified `production-infra.test.mjs` **8/8 PASS**, sync-worker restart recovery, and live `pg_dump`/`pg_restore` drill (`Q12`).

### B. Complete Real Account Self-Registration & Dedicated Onboarding UX (Section 2)
- Separated **New Enterprise Creation** (`frontend/src/modules/settings/CreateEnterprisePage.tsx`) from **Employee Invitation Acceptance** (`frontend/src/modules/settings/InviteAcceptPage.tsx`) in `frontend/src/App.tsx`.
- Proved in real browser qualification (`Q03`, `Q04`, `Q07`) that both a brand-new Enterprise Founder and a brand-new invited Employee self-register through **Keycloak 26.1.4**, verify their email via **Mailpit SMTP**, authenticate via OIDC PKCE S256, and complete onboarding entirely through the UI (zero pre-created accounts, zero SQL shortcuts).

### C. Eliminated Obsolete Dev-Era Restrictions & Hardened HTTP + Non-HTTP AuthZ (Sections 3–5)
- Fixed `product/src/infra/distribution/distribution-feature-config.ts` and `product/src/infra/attention/attention-feature-mode.ts` with explicit production-only multi-tenant opt-ins (`DISTRIBUTION_ALLOW_ALL_ENTERPRISE_WORKSPACES=true`, `ATTENTION_ALLOW_ALL_ENTERPRISE_WORKSPACES=true`, preserving fail-closed allowlists & denying `demo*`) and enabled `DISTRIBUTION_ENABLED=true`, `ATTENTION_ENABLED=true`, `WORKFLOW_AUTOMATION_WORKER_ENABLED=true`, and `WORKFORCE_SCHEDULE_WORKER_ENABLED=true` in production Compose (`Q09`: `200 OK` on Distribution, Attention/SLA, and `201` + approval on Knowledge).
- Added bounded `agent_schedule_state` cron tick execution in `product/src/scripts/sync-worker.ts` respecting `enforceAgentExecutionPolicy` and I-03 draft-only semantics.
- Closed unmapped HTTP routes in `route-capability-policy.ts` (`/ai-center/runs/marketing-intelligence` -> `ads:optimization_manage`, `/ai-center/core-brain/ask`, `/ai-center/copilot/stream`, `/ai-center/memory*`, `/copilot/*`), wired `EffectivePermissionEvaluation` directly into non-HTTP `CommercialToolRegistryService`, and scoped `attention_obligation` & `agent_action_proposal` in `getCommandCenterWorkHub(scope='my')`.
- Built Impeccable v4.13.16 `PermissionMatrixCard.tsx` (domain capability matrix, live impact preview, temporary delegation, approval policies + SoD) and `CommandCenterCard.tsx` (`Việc của tôi` vs `Toàn doanh nghiệp`, live Staff Workload, RACI matrix) inside `EnterpriseGovernancePanel.tsx`.

### D. Composable Commercial AI Task Completion & Offline Semantic Sidecar (Sections 6–10)
- Replaced mutually-exclusive resolver routing with the 5-stage composable pipeline (`copilot-commercial-resolver.ts` + `copilot-commercial-helpers.ts`, `< 480` lines), upgraded `CommercialSemanticLayerService.queryAdsPerformanceSummary` (multi-currency CTR/CPC + waste hypotheses), and fixed `extractRealUtterance` to inspect raw customer utterances.
- Verified all 6 previously weak EVAL-09 cases (`E9-MKT-01`, `E9-MKT-02`, `E9-MKT-05`, `E9-CUS-02`, `E9-SLS-02`, `E9-SRV-05`) on PG16 AND verified live multi-turn upsell blocking (unverified balance + open service case + marketing opt-out) inside the production qualification stack (`Q10`).
- Implemented isolated Python HTTP semantic sidecar (`product/infra/semantic-sidecar/server.py`, `Dockerfile`) + loopback/internal-only `HttpSemanticInferenceBridge` (`product/src/infra/assist/http-semantic-bridge.ts`, SSRF-hardened) and verified real offline `intfloat/multilingual-e5-small` (384d) + `cross-encoder/mmarco-mMiniLMv2-L12-H384-v1` inference with zero network calls.

### E. Impeccable v4.13.16 4-Viewport Visual Verification (Section 14)
- Frontend build & contract suite: `npm run typecheck` + `npm run build` + **153/153 tests PASS**.
- Captured 12 populated production-mode screenshots across `1920x1080`, `1440x900`, `1280x800`, and `390x844` (`0px` horizontal overflow, `0` uncaught page errors) and visually audited key surfaces (`CreateEnterprisePage`, `PermissionMatrixCard`, `CommandCenterCard`, `Overview`, `Revenue`, `Settings mobile`).
