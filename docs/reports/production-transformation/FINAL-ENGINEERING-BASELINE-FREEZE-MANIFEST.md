# NORTH START — FINAL ENGINEERING BASELINE FREEZE MANIFEST

- **Program:** Final Product Integration, Generative AI Qualification, Engineering Baseline Freeze & Ultimate AI Core Priority 1
- **Repository:** `North_Start_Commercial_Support_Platform`
- **Workspace:** `D:/AI-for-Enterprise/ns-unified-runtime-closure`
- **Branch:** `candidate/unified-runtime-closure`
- **Frozen Executable SHA:** `72a0d2651a7c60260596315cece0930c8a7321e6`
- **Hosted CI Run:** `51119343138` — **4/4 `SUCCESS`** (`product`, `Browser operator workflow`, `React frontend build and contract`, `Focused J02 and typed Ads PostgreSQL acceptance`)
- **Independent Read-Only QA:** **`PASS` (`0 P0, 0 P1, 0 P2, 0 P3`)**
- **Image Tags:** `north-start-api:baseline-freeze-v1`, `north-start-api:losa247-v5`
- **Image Digest:** `sha256:46c95b4d6674a34f5503521efe8b6d318817b94c847fc19383be5606706ba3ca`
- **Schema Head:** `105_connected_data_quality_and_qualification_continuity` (`87` reversible up/down migration pairs)
- **Protected Losa247 Workspace:** `cong-ty-co-phan-losa247` (`https://app.qual.localhost:3595/v1/app/`, DB `north_start_qual`) — **UNTOUCHED & HEALTHY** (`4|18|26442|10145|450|441|672|0`)
- **Owner Gates:** **`17/17 HOLD`** (`\$0.00` hosted LLM spend, zero unauthorized external provider calls, zero live binary media fetches)
- **Formal Production Release Verdict:** **`NO-GO`** (awaits Owner-gated live qualification, human SME AI grading, 6-persona human UAT, and production cutover approval)

---

## 1. Exact Lineage & Frozen Artifacts

| Milestone | Exact Git SHA | Scope Summary |
|---|---|---|
| Losa247 V3 Accepted Baseline | `08d4e2ded579e3e847ba566d5e523e0e4d879618` | Connected Intelligence closure, Migration 105, EVAL-10 holdout, 4-mode RAG (`Recall@1=96.43%`) |
| Final Product Integration & 9-Path Security Containment | `dc918856` → `21721f5f` → `d3c088cd` | Governed generative synthesis seam, 9-path KB/RAG/Workforce security containment, Inbox AI Qualification E2E (`Lead + 4h SLA WorkItem`), Marketing-to-Revenue multi-touch deduplication + UI, 7-consumer `ConnectedDataQualityStrip`, pre-105 resume fix, raw internal gate cleanup, `EVAL-11` frozen 21-case corpus |
| **Ultimate AI Core Priority 1 (Frozen Candidate)** | **`72a0d2651a7c60260596315cece0930c8a7321e6`** (`51efe1fe` → `c352b2f4` → `72a0d265`) | Full LLM-centric `CoreBrainService` cognitive loop, Layer 2 Gateway DB-managed routing deadlock fix, PG16 budget ledger + env caps on managed adapters, fail-closed DB-persisted emergency stop across restarts (`GET/POST /gateway`, `CoreBrain`, `UniversalCopilot`), 9/9 tool parity (`ads.read_campaign_summary` + `inbox.read_conversation_summary` with I-09 scoped totals), strict HTTP body allowlist on `/core-brain/ask`, pre-Brain I-09 entity auth & fenced user memory/priorTurns, multi-version RAG conflict preservation, Ads 720px above-fold layout fix, AI Command Center 11-pillar Studio alignment |

---

## 2. Authoritative Evidence Index (Strict Current vs. Inherited Classification)

### A. Fresh Exact-SHA Verification (`51efe1fe` / `21721f5f` / `d3c088cd`)
1. **Ultimate AI Core Priority 1 PG16 Contract Suite** — `product/src/infra/assist/ultimate-ai-core-cognitive-loop.integration.spec.ts` (**2/2 PASS on PG16 @ `51efe1fe`**; registered as #126 in `ci-integration.mjs`):
   - Proves full LLM-centric loop via DB-managed model (even with `MODEL_PROVIDER_MODE=disabled`), `ConnectedDataQualitySummary` + active workspace memory + multi-turn context injection, bounded replanning (`core_brain.replan`) across `ads.read_campaign_summary` & `inbox.read_conversation_summary`, `UNTRUSTED_CONTEXT_START..END` fencing, PG16 `ai_model_budget_reservation` debiting, dual output validator fail-closed, prompt-injection pre-gate, `O-AI HOLD` real-data egress block (`0` HTTP calls), and DB-persisted emergency stop surviving restart.
   - *Honest classification:* Engineering/contract verification using local loopback double — **NOT** live frontier-LLM reasoning qualification.
2. **Frozen `EVAL-11` Corpus & 9-Path AI Security Containment** — `product/src/infra/assist/eval11-generative-comparison.integration.spec.ts` (**3/3 PASS on PG16 @ `51efe1fe`**) & `docs/reports/production-transformation/EVAL11-SME-REVIEW-PACKET.json`:
   - `21` brand-new cases across `7` commercial domains, `0` ID overlap & `< 0.35` Jaccard vs BOTH `EVAL-09` and `EVAL-10`; `0` security leaks, `0` unauthorized mutations; hallucination fail-closed & `O-AI HOLD` real-data egress block verified; `humanSmeGradingStatus: PENDING_INDEPENDENT_HUMAN_SME`.
   - Read-only audit of `north_start_qual`: `1` total KB doc (`0` in Losa247), `0` `exclude_from_ai_retrieval=TRUE` docs, `0` audit events touching `exclude_from_ai` across `28,676` audit records (**zero historical disclosure**).
3. **Regression AI Suites on PG16 @ `51efe1fe`**:
   - `eval06-unseen-pg16.integration.spec.ts` (48 cases / 8 categories): **1/1 PASS**
   - `w07-w08-core-brain-and-marketing-agent.integration.spec.ts`: **2/2 PASS**
   - `pg-ai-model-runtime-and-rag.integration.spec.ts` (E5+mMARCO offline local bridge + AES-GCM custody): **3/3 PASS** (`hybrid_e5_semantic`, `rerankerUsed: true`)
   - Unit suites (`core-brain.service.spec.ts`, `eval05-e2e-holdout.spec.ts`, `wave-f-business-depth.spec.ts`, `commercial-intelligence-agents.service.spec.ts`): **14/14 PASS**
   - `typecheck`: **0 errors**; `architecture:check:strict`: **PASS (0 findings)**; `ci-integration.mjs --check-registration`: **126 required suites PASS**.
4. **Frontend Build & Contract Verification @ `51efe1fe`**:
   - `frontend` `tsc --noEmit` + `vite build`: **PASS**
   - `frontend` contract & browser suite (`npm test`): **154/154 PASS (`0` failures)** (including `protected-conversation-context.test.mjs` verified after defensive `ConnectedDataQualityStrip` hardening).
5. **Full Isolated No-Egress Operational Recovery Drill** — `docs/reports/production-transformation/OPERATIONAL-RECOVERY-DRILL-EVIDENCE.json` (executed at `21721f5f`, DB schema `105` & crypto custody unchanged at `51efe1fe`):
   - Restored App dump (`losa247-app-pre105-20261222-205325.dump`) + Keycloak dump (`losa247-kc-20261222-182957.dump`) inside `--internal` no-egress Docker network (`0` external calls), applied Migration `105`, booted Keycloak (`north-start`, `29` users, OIDC `200`), booted API (`200 ok`), performed **actual AES-256-GCM decryption of `18/18` `connector_credential` rows (`failed: 0`, zero secrets logged)**, verified `18` `connector_sync_checkpoint`, `672` media refs, exact Losa247 counts (`4|18|26442|10145|450|441|672|0`), and clean worker restart.
6. **4-Viewport Interactive Chromium UI Acceptance** — `docs/reports/production-transformation/BASELINE-FREEZE-BROWSER-ACCEPTANCE.json` (executed at `21721f5f`, `11` synthetic screenshots across `1920x1080`, `1440x900`, `1280x800`, `390x844`; followed by `d3c088cd` & `51efe1fe` UI refinements verified via `154/154` frontend build & contract tests):
   - `pageErrorCount: 0`, `maxOverflowPx: 0`, `rawInternalGateLeakCount: 0`; verified interactive Inbox AI Qualification → Promote Lead (`Lead + 4h SLA WorkItem`), Ads Marketing Continuity Multi-Touch warning (`10.000.000 ₫`), and `ConnectedDataQualityStrip`.
7. **Ultimate AI Core 12-Layer Architecture Audit & Roadmap** — `docs/reports/production-transformation/ULTIMATE-AI-CORE-ARCHITECTURE-AND-ROADMAP.md`.
8. **Synthetic-Only Model Qualification Packet & Measured Hardware Feasibility** — `docs/reports/production-transformation/GENERATIVE-AI-MODEL-QUALIFICATION-PACKET.md` (host measured: `i5-11400H`, `15.73 GiB RAM` / `1.45 GiB` free, `RTX 3050 4 GiB VRAM`, Ollama not installed).

### B. Valid Inherited Evidence (Unchanged Subsystems)
- **4-Mode Scaled RAG & Sizing Benchmark** — `docs/reports/production-transformation/LOSA247-SCALED-RAG-AND-INFRA-SIZING-REPORT.json` (`hybrid_e5_reranked Recall@1 = 96.43%`, lexical `p95 = 107.4ms`, `0` security leaks, `0` external calls, `2.18 GiB` combined stack).
- **Losa247 18-Resource Health & Propagation Matrix** — `docs/reports/production-transformation/LOSA247-18-RESOURCE-HEALTH-AND-PROPAGATION-MATRIX.json` (`11` `INITIAL_SYNC_COMPLETE`, `7` `PARTIAL_DATA` awaiting Owner-initiated post-patch resync, `439 + 2 = 441` identity proof, `139/149` TikTok ad-referral join `93.3%`).
- **Wave J Production-Mode Auth/RBAC Qualification** — `docs/reports/production-transformation/WAVE-J-PROD-QUAL-EVIDENCE.json` (12/12 PASS; re-run before `O-PROMOTE`).

---

## 3. Known Remaining Limitations & Concrete Owner Decisions Required

| Gate / Decision | Current Status | Exact Action Needed from Owner |
|---|---|---|
| **`O-AI` (Hosted Synthetic-Only LLM Qualification)** | **`HOLD` (`\$0` spent)** | Approve `\$5.00` USD synthetic-only packet (`GENERATIVE-AI-MODEL-QUALIFICATION-PACKET.md`) + API key custody to execute genuine frontier-LLM reasoning & blinded SME grading on `EVAL-11` (`EVAL11-SME-REVIEW-PACKET.json`). |
| **`O-PAN` / `O-TIK` / `O-SYNC` (Post-Patch Resync of 7 Partial Resources)** | **`HOLD`** | Trigger or authorize post-patch resumable sync for the `4` TikTok (`Tri Dang`, `EDURA01`, `JLPT01`, `Kaiwa 2`) and `3` Pancake (`Shiraki Hinako`, `Học tiếng Nhật cùng cô Yoko`, `Anh Anh Sensei`) partial resources, plus native CSV exports for `SOURCE_RECONCILED`. |
| **`O-MEDIA` (Live Binary Media Retrieval)** | **`HOLD`** | Authorize bounded binary media qualification after Pancake reference verification (`672` reference-only records currently safeguarded fail-closed). |
| **`O-PILOT` (6-Persona Human UAT & SME Grading)** | **`HOLD`** | Execute 6-persona human walkthrough + independent SME scoring of `EVAL-11` outputs. |
| **`O-PROMOTE` (Formal Production Cutover)** | **`NO-GO` / `HOLD`** | Configure real enterprise SMTP (replacing Mailpit), HTTPS/TLS topology, production secrets rotation, and complete above gates before lifting `NO-GO`. |
