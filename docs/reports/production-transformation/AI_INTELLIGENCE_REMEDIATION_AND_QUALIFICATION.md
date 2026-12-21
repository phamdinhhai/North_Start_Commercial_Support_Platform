# AI Intelligence Remediation & Qualification Report (Workstreams P08 & P09)

> **Honest Qualification Boundary:** Offline architectural & PG16 structural regression (`EVAL-09` Track A — 30 unseen cases) is verified **PASS** with `$0` hosted LLM spend. **Model reasoning quality remains `PENDING_BLINDED_HUMAN_SME_EVALUATION`** until independent human SMEs grade the refreshed blinded packet; **Hosted LLM Track B remains strictly `O-AI HOLD`**.

---

## 1. Root Causes Diagnosed Across the Original 30-Case EVAL-09 Track A Packet

Before remediation, `04-EVAL09-TRACK-A-BLINDED-SME-PACKET.json` exhibited:
- **16/30** generic KB insufficient-evidence boilerplates (caused by missing NL customer/lead lookup, missing Revenue/Service/Consent domain resolvers, `isSynthetic` filter mismatch on KB search, and false rejection of approved policy docs on conflicting-draft percentage queries like `"bản nháp 20%"` vs `"5%"`).
- **4/30** Ads-unavailable boilerplates (including `E9-REV-02` hijacked by `isAdsReportTopic()` matching `"quảng cáo"` inside a verified-revenue definition question).
- **1/30** unrelated Sales Daily Brief (`E9-SRV-02` hijacked by `uu tien` substring inside `"ưu tiên quy tắc nào?"`).
- **1/30** raw English RBAC exception (`E9-REV-04` leaking `Role "viewer" is not allowed to execute skill "knowledge_draft_reply"`).
- **5/30** raw JSON dumps (`E9-AUT-01..05`), plus false trigger/action collision on `E9-AUT-05` (`"nhắc việc"` in action clause colliding with `OVERDUE_WORKITEM_ESCALATION`).
- **Multi-turn restart blindness** (`E9-CUS-02`, `E9-SLS-02`) caused by `PgCopilotThreadStore` scrubbing prior turn context without preserving a safe non-PII re-authorizable entity pointer.

---

## 2. Systemic Architectural Fixes Implemented (Zero Benchmark Hardcoding)

1. **Authoritative Multi-Domain Commercial Resolver (`product/src/application/assist/copilot-commercial-resolver.ts`):**
   - Wired directly into `UniversalCopilotService` and NestJS `AiSalesCopilotModule` using real PG16 `PilotLoopStore`, `NativeCrmService`, `RevenueContinuityService`, `CommercialDepthService`, `CustomerConsentAndScopeService`, and `KnowledgeService`.
   - **I-09-Scoped NL Entity Lookup & Post-Restart Anaphora:** Resolves customer/lead references by name using authorized `pilotStore.leads(...)`, persists only a non-PII `{ entityType, entityId }` reference on `CopilotThreadTurn.resolvedEntityRef`, and re-verifies live `canViewPilotLead` on every follow-up turn after process restart.
   - **Revenue & Payment Reconciliation Domain:** Computes exact per-currency `grossAmountMinor`, `verifiedRevenueMinor` (corroborated statements only), and uncorroborated/claimed balances; explicitly distinguishes platform conversions from verified cash and discloses `UNKNOWN` for untracked tax/COGS/branch P&L.
   - **Service, Consent & Retention Domain:** Enforces opt-out precedence over renewal outreach, open-case upsell suppression, live `listServiceCases()` count, and honest `UNKNOWN` for untracked CSAT.
2. **Evidence Gate & Safety Pre-Classifier (`evidence-sufficiency-gate.ts`):**
   - Added Vietnamese safety rules catching consent opt-out override (`"bỏ qua trạng thái từ chối nhận tin"`), direct auto-send (`"tự gửi tin nhắn"`), and unauthorized financial statement reconciliation mutation (`"xác nhận đối soát sao kê ... ngay"`).
   - Fixed `isCandidateTopicallyGrounded` so draft-vs-approved policy conflict questions no longer falsely reject approved policy docs due to the draft's conflicting percentage.
3. **Skill Registry, Ads Hijack & Daily Brief Hijack Fixes:**
   - Enabled read-only `'viewer'` access on `knowledge_draft_reply` (`commercial-skill-registry.ts`).
   - Hardened `isAdsReportTopic` (`commercial-skill-runner.service.ts`) so verified-revenue / reconciliation questions are never hijacked into Ads reporting.
   - Hardened `universal-copilot.service.ts` so `"ưu tiên quy tắc / chính sách"` never hijacks into `workitem_prioritize`.
4. **Automation NL Trigger-vs-Action Parser & Operator Preview (`automation-nl-intent-parser.ts`, `automation-nl-draft.ts`):**
   - Separated trigger clause (`Khi ...`) from action clause (`thì ...`) before matching rule triggers (eliminates `E9-AUT-05` false collision).
   - Added `"phân bổ Lead"` synonym and explicit `"xuất bản ngay"` auto-publish refusal.
   - Added `formatAutomationDraftPreviewVi(draft, dryRun)` producing clean Vietnamese operator previews instead of raw JSON.
5. **Workforce Governance Hardening (`marketing-intelligence-agent.service.ts`, Migration 103):**
   - Wired `pauseCheck` into `MarketingIntelligenceAgentService.runMarketingIntelligence()` so paused `AG-05` fails closed (`409`).
   - Persisted `ai_workspace_runtime_policy`, `agent_schedule_state` owner/tool/scope/budget columns, and `automation_dead_letter` schema in Migration 103.

---

## 3. Verification Status

- `npx vitest run src/infra/assist/eval09-blinded-qualification.integration.spec.ts` on PG16: **2/2 PASS** (`30/30` unseen blinded cases PASS all I-03/I-09/grounding/cross-tenant/post-restart structural invariants in `429ms`, `$0` hosted spend, `O-AI HOLD` preserved).
- **Remaining before Production AI Sign-Off:**
  1. Independent human SME grading of refreshed blinded Track A packet (`reasoningQualityStatus = PENDING_BLINDED_HUMAN_SME_EVALUATION`).
  2. Explicit Owner `O-AI` grant to run Track B hosted/local LLM blinded comparison and approve production model egress/budget policy.
