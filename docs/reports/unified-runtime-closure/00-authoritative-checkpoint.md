# North Start Unified Runtime Closure — Authoritative Checkpoint

**Date:** 2026-12-18 ICT  
**Single-Owner Integration & Execution Owner:** Antigravity (Codex retired as an independent agent per Owner Directive)  
**Canonical Workspace:** `D:/AI-for-Enterprise/ns-unified-runtime-closure`  
**Single Active Integration Branch:** `candidate/unified-runtime-closure`  
**Protected Commercial Stable Runtime:** `http://127.0.0.1:3000` (`b426fba`, migration `070`) — untouched  
**Protected AI Lab Runtime:** `http://localhost:3100` — untouched  
**Protected Operational Database:** `127.0.0.1:55460/north_start_op` — untouched (read-only)  
**Security Incident:** `CRED-2026-12-17-MCP-01` remains **OPEN** (`OWNER_REVOCATION_PENDING`)

---

## 1. Phase 0 Consolidation Status (Unified Baseline)

- **Consolidated Sources:**
  - Unified base (`candidate/unified-runtime-closure` @ `6213d19b6995842c3b3549b7f936d805c50c0326`, carrying Codex PG16 Model Management, migration `090`, Core Brain bounded optional follow-up tool step, migration `072` `conversation_only` check constraint, latest-source-activity Inbox ordering).
  - Restored all 25 missing Antigravity artifacts & implementations from `candidate/gr03-pdx-integrated` @ `8e478e61f697297cba27d7d02417f6640c855525` (`adaptive-connector-dispatcher.service.ts`, `adaptive-connector-dispatch.integration.spec.ts`, `pinned-ip-media-fetcher.ts`, `media-rbac-and-transport.integration.spec.ts`, `ads-scope-chart-plan.ts`, `AdsTrendAndCoverageRow.tsx`, 30-stream 5-layer inventory, 30×9 route comparison matrix, 4 genuine `OD-04` packets, `OD-03` redacted 297-candidate mapping + 60-group/462-lead/100-workitem rehearsal).
  - Reconciled the single overlapping file (`product/src/infra/source-integration/pg-source-integration.store.ts`):
    - Enforces central `evaluateCommercialIntakePolicy` on ALL live ingress (`!o.synthetic`), NEVER trusting caller-supplied `sales_inquiry`/`strict`/`hasExplicitCommercialTrigger` markers and verifying actual open vs closed (`Won`/`Lost`) Lead status (`ID01`).
    - Tightens leadless conversation & media RBAC (`ID02`) so unassigned non-admin/manager roles fail closed (`CONVERSATION_NOT_FOUND` / `403`).
    - Preserves non-commercial conversation-only semantics across automated sync/webhook pipelines (`sync-worker:*`, `fabricated-service:*`) and explicit strict synthetic tests while keeping legacy direct R4.11–R4.16 synthetic fixtures intact.
  - Remediated both Hosted CI `50256410763` failures with semantic regression protection:
    - `pg-runtime-restart-sync.integration.spec.ts`: verifies `0` accidental Leads on non-commercial restart-sync fixture while retaining full checkpoint/lease/fencing/overlap/restart/readback assertions AND adds an explicit commercial fixture proving 1 Lead creation & reuse across 2 messages.
    - `product/e2e/oidc/native-inbox.browser.spec.ts`: preserves Lead-linked legacy operator inspection (`claimResponsibility: true`), adds `finally` connection revocation preventing leak into Test 2 (exact 56 canonical articles with deterministic timestamps), and adds a dedicated leadless conversation admin-allowed / unassigned-sales-denied step.
  - Pinned official Pancake specifications in `docs/research/p02-pancake-official-specs-2026-12-18/`:
    - `openapi.yaml` (`192,093` bytes, SHA-256 `DD94FEE2F0F2F0360707165A60CFA2FB66571039E32F4340267914E21F7F4825`)
    - `webhook.yaml` (`41,826` bytes, SHA-256 `1C6914028A8C51902E5F5F22D8BFA3E288D56C3D0B7042C2F069A33F4F947AA3`)
    - `SPEC-CHECKSUMS-AND-MAPPING.md`

---

## 2. Local Verification Matrix (Pre-Push Phase 0 Unified Tree)

| Gate | Command / Scope | Result |
|---|---|---|
| Product Typecheck | `npm run typecheck` | **PASS** |
| Strict Architecture | `npm run architecture:check:strict` | **PASS** (0 findings) |
| Security Audit | `npm run security:audit` | **PASS** (0 waivers) |
| Product Build & Identity | `npm run build` | **PASS** |
| Backup / Restore Scripts | `npm run test:backup` | **PASS** |
| PG16 Integration Gate | `CI=true node scripts/ci-integration.mjs` (fresh empty `north_start_ci`) | **PASS — 96 suites, 371 tests, 0 skips** |
| Product Unit Suite | `npm test` + individual `google-ads-reader.spec.ts` | **PASS — 379 unit files** (93 PG integration files executed in PG16 gate above) |
| Frontend Typecheck | `npm run typecheck` | **PASS** |
| Frontend Contracts | `npm run test:contract` | **PASS** (`129` tests, `0` fail) |
| Frontend Build | `npm run build` | **PASS** |

---

## 3. Evidence Classification & Open Workstreams

- **Evidence Level:** `PG_VERIFIED` + `OFFLINE_CONTRACT_VERIFIED` for this unified SHA; Hosted CI 4/4 verification triggered upon push. Previous AG composed browser PASS labels are NOT carried over and will be re-run on the unified SHA.
- **No Owner Gates Crossed:** `0` live provider calls (`OD-04`), `0` hosted LLM calls (`OD-06`), `0` operational DB mutations (`OD-03`), `0` webhook subscription writes, `0` protected `main` merges (`OD-02B`), `0` local promotions (`OD-02C`).
- **Next Immediate Phases (In Execution):**
  1. **Phase 0.4:** Confirm Hosted CI 4/4 `SUCCESS`, publish `branch-consolidation-manifest`, create verified local git bundle backup, and safely remove only verified clean redundant dev branches/worktrees.
  2. **Phase 1 (P02):** Close `D01`, `D02`, `D03`, `D04`, `D05`, `PAN01–PAN04`, `META01` + native Meta/TikTok contracts (reusing validated MarCom-OS `4f9e58b5` guardrails).
  3. **Phase 2 (P03):** Complete route-independent identity/reconciliation verification, exact-decimal attribution contract, `OD-03` funnel freshness check, and updated `OD-04` packets bound to exact unified SHA.
  4. **Phase 3 (AI Core Brain / Model Center / RAG):** Wire `CoreBrainService` `persistedReceipt: true` to durable PG16 run store, implement real contract-tested multi-provider adapters (OpenAI, Anthropic, Google Gemini, OpenRouter, OpenAI-compatible, Ollama) with model-specific capability qualification, and connect local E5 + mMARCO reranker to governed RAG.
  5. **Phase 4:** Run clean-tree composed multi-viewport Chromium acceptance on the final unified SHA and verify Hosted CI 4/4 `SUCCESS`.
