# North Start — Post-Impeccable Acceptance Reconciliation & Commercial Product Continuation Closure

> **Authoritative Current Checkpoint:** [CURRENT_CHECKPOINT.md](file:///D:/AI-for-Enterprise/ns-unified-runtime-closure/docs/program/CURRENT_CHECKPOINT.md)

- **Pinned Executable SHA:** `dce7b00028406d0abf1e3e7baf7f853d6471bf91`
- **Branch:** `candidate/unified-runtime-closure`
- **Hosted CI Run:** [`50592374027`](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/50592374027) — **4/4 `SUCCESS`** (`product`, `Browser operator workflow` 10m42s, `React frontend build and contract` 45s / 152 tests, `Focused J02 and typed Ads PostgreSQL acceptance` 1m33s)
- **Independent Read-Only QA (`8e6aa0ef`):** **`PASS_WITH_RESIDUALS` (0 P0/P1 blockers)** — Master Task coverage: `W06-01..W06-08`, `W07-04`, `W10-01`, `W10-03`, `W10-06`.
- **Scoped Reconciliation & Multi-Viewport Browser Evidence:** `docs/program/evidence/reconciliation-r01-r06-dce7b00.json` — **`18/18` assertions `PASS` (100%) · `22/22` viewports `0px` root overflow · `0` page/console errors · `6/6` reconciliation packets (`R-01..R-06`) `PASS`**

---

## 1. Resolution of Acceptance Contradictions (§2)

| Prior Failed Assertion (`cdbe6f5`) | Root Cause Found | Remediation (`dce7b00`) | Verified Retest Result |
|---|---|---|---|
| `NS25_AUTOMATION_DISTILLED` | `WorkflowTemplatesCard.tsx` still rendered raw `AUT-T01..03` eyebrow codes & `WorkItem`; `AutomationAiDraftCard.tsx` had duplicated `automation-nl-starter-chips` block. | Replaced eyebrow codes with business categories, kept `AUT-T01..03` only in `data-testid`/`title`, removed duplicate starter-chips block. | **`PASS`** (`noRawCodes=true`, `starterChipContainers=1`) |
| `NS38_AI_WORKFORCE_CUSTOMER_PICKER` | Two real defects: (1) duplicate `data-testid="workforce-ag04-customer-input"` on wrapper + inner `<Input>`; (2) `EntityPicker.tsx` sent `?q=` to `/v1/crm/customers`, which strictly requires `?search=` and returned `HTTP 400`! | Fixed `?q=` → `?search=` in both `SearchableCustomerPicker` and `SearchableLeadPicker`; deduplicated `inputTestId`; added outside-click/`Escape` dismiss & cached selection. | **`PASS`** (`uniqueTestIdCount=1`, `searchStatuses=[200]`, `dropdownOptions=20`, `ag04EnabledAfterSelect=true`) |
| `NS50_R01_SYNC_HISTORY_PARITY_AND_NO_DUP_PARTIAL` | Tab text newline + 19 stacked expanded `ConnectionJobsPanel` cards triggering 38 eager parallel network requests. | Built `SyncHistoryWorkbench.tsx` (compact searchable, origin-filterable master list + single active detail pane); reconciled exact count `19 == 19`. | **`PASS`** (`tab="Lịch sử đồng bộ 19"`, `listItems=19`, `dbActiveConns=19`, `mountedDetailPanels=1`, `noDupPartial=true`) |
| `R-01..R-06` left `IN_PROGRESS` in Walkthrough Register | Previous closure lacked scoped DB + API + UI packet proofs. | Executed automated read-only PG16 + HTTP API + live browser reconciliation (`reconciliation-r01-r06-dce7b00.json`). | **`6/6 PASS`** (`R-01..R-06` closed with exact counts & scopes) |

---

## 2. Canonical Inventory States, Operator Workflows, M098 Online Rebuild & Commercial AI (§3–§7)

1. **Canonical Inventory State Integrity (§3):** Added explicit `PortfolioInventoryState = 'loading' | 'authoritative' | 'partial' | 'stale' | 'unavailable'` in `provider-portfolio-model.ts` & `ProviderResourcePortfolio.tsx`. Eliminated the silent `3/3` / `7/7` fallback bug on smaller viewports (`discovered: null, eligible: null` when non-authoritative). Verified on live `:3500` across `1920`, `1280` (`3/29` & `7/8`), simulated HTTP `500` (`state=unavailable`, `"3 Page đã kết nối · Chưa tải danh mục nguồn"`, retry button), and `provider-portfolio-model.test.mjs`.
2. **Business-Friendly SLA Queue & Compact Sync History (§4):** Enriched backend `/v1/attention/obligations` (`pg-attention-read.helpers.ts`, `pg-attention.mappers.ts`, `conversation-attention.ts`) with authorized `customerDisplayName`, `pageName`, `nativeChannel`, `assigneeName`, and deterministic `waitingMinutes` (strictly `workspace_id` + `I-09` RBAC + `null` when absent). Verified **25/25** live SLA obligations enriched on Inbox (`AttentionReadPanel.tsx`) and Operations (`AttentionSlaTab.tsx`) with collapsible `Mã kỹ thuật`.
3. **Migration `098` Chunked Online-Safe Rebuild (§6):** Upgraded `rebuildConversationHeads` (`pg-conversation-head.helper.ts`) from one ~79s full-workspace transaction into bounded `batchSize=200` lock-first `FOR UPDATE` transactions (prevents stale-snapshot lost updates under PG `READ COMMITTED`, avoids 79s lock blocking, clears `latest_snippet` on `deletion-labelled`/`isRemoved`, deduplicates `message_count`, unions `referral.adId` + `original.adIds[]`). Verified all 7 PG16 regression checks in `conversation-head-readmodel.integration.spec.ts`.
4. **Commercial Intelligence & AI-Native Experience (§7):**
   - `CustomerIntelligenceSection.tsx`: Renders prioritized `recommendations[]`, open/accepted quote counts, and dynamic `generationMode` truthfulness.
   - `MarketingIntelligenceAgentCard.tsx`: Locale-formatted spend/clicks/impressions, provider-scoped buckets, deep-link `/ai-center?tab=proposals`.
   - `AiCenterPage.tsx`: URL-synced `?tab=` navigation and `Quản trị Model` strictly gated to `canManage` (separated from `sales` operator workspace).
   - `AiWorkspaceConversationView.tsx`: Integrated live 4-tier durable `CopilotMemoryInspector` (`Bộ nhớ ngữ cảnh`) backed by PostgreSQL migration `092`.

---

## 3. Honest Residuals & Preserved Owner Boundaries

- **P2 Non-Blocking Test Hygiene (`8e6aa0ef`):** Replace `'Anh Anh Sensei'` test fixture string in `provider-portfolio-model.test.mjs:67` with `'Demo Page Gamma'` in next tidy-up (zero customer PII/secret exposed).
- **Owner-Held Items Strictly `HOLD` / `READY_FOR_OWNER`:** `UX-QA-07` (5-user human usability validation), `UX-QA-08` (Owner release approval), all **17 Owner Gates** (`O-SYNC` 3 paused schedules / 0 active, `O-MEDIA` `false`, `O-AI`, `O-ACTIONS`, `O-MAIN`, `O-PROMOTE`), protected baselines (`:3000`, `:55460`, `:3100`, `main`), and Product naming (`North Start` unchanged without explicit Owner authorization).
