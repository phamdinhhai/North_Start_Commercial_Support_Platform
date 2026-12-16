# PDX → Main Agent Semantic Integration & API Contract

**Date:** 2026-12-16 ICT  
**PDX Branch:** `candidate/pdx-ui-excellence` (worktree `D:\AI-for-Enterprise\ns-pdx-workstream`)  
**Accepted Checkpoint Anchor (Preserved):** `c7976e5c428d79b545ffed17485bfd12adcc3520`  
**Base Ancestor:** `96cb66f449a6fe3acdc929ad5f588bf58e3069ce`  
**Integration Lead:** Main Agent (`D:\AI-for-Enterprise\ns-integrated-candidate`)  
**Promotion / Merge Governance:** HOLD — PDX branch is NEVER promoted or merged independently into protected `main` or local `:3000`.

---

## 1. Zero-Touch Isolation Guarantee

Across both `c7976e5` and PDX Wave 2 additive commits on `candidate/pdx-ui-excellence`:

- **0 files modified** under `product/` (Main Agent owns all backend AI, Ads, Auth/IAM, Persistence, and Security remediation).
- **0 files modified** under `docs/canonical/`.
- **0 files modified** in `D:\AI-for-Enterprise\ns-integrated-candidate` or `D:\ns-runtime\releases\*`.
- **§24 Permanent Account-First UX Non-Regression Gate** (`integrations/*.test.mjs`) and **live Chrome CDP security test** (`protected-conversation-context.test.mjs`) remain **100% PASS** (`119/119` frontend tests, `0` skipped, `0` failed).
- Every modified frontend source file strictly obeys `< 500` lines and zero hardcoded secrets.

---

## 2. Copilot Persistence Classification & Durable Backend Seam (Coordination Required)

### Honest Governance Classification
- Current `frontend/src/modules/assist/copilot-thread-store.ts` (`INTERIM_SESSION_COPILOT_STORE`, `kind: 'interim_session_storage'`) is strictly an **interim client-side UX continuity cache** keyed by `workspaceId + userId` inside `window.sessionStorage`.
- It solves single-browser tab reload loss (`GR03-J22`), **NOT** durable server-side conversation history, cross-device continuity, audit export, or tenant-retained thread governance.

### Drop-In Backend Seam Already Exported by PDX
`frontend/src/modules/assist/copilot-thread-store.ts` exports:

```ts
export type CopilotPersistenceKind = 'interim_session_storage' | 'server_durable_api';

export interface CopilotThreadStorageAdapter {
  readonly kind: CopilotPersistenceKind;
  load(workspaceId?: string, userId?: string): PersistedCopilotState | Promise<PersistedCopilotState>;
  save(workspaceId: string | undefined, userId: string | undefined, next: PersistedCopilotState): void | Promise<void>;
}
```

### Recommended Durable Server API Contract for Main Agent
When Main Agent ships PostgreSQL-backed Copilot threads (with tenant isolation `workspace_id`, RBAC scoped to `user_id`, and PII/secret redaction), implementing the following endpoints lets PDX swap `INTERIM_SESSION_COPILOT_STORE` to a `server_durable_api` adapter with zero UI rewrite:

| Method & Path | Purpose | Expected JSON Shape |
|---|---|---|
| `GET /v1/ai-center/copilot/threads?limit=20` | List user's threads in active workspace | `{ items: StoredCopilotThreadSummary[], nextCursor?: string }` |
| `GET /v1/ai-center/copilot/threads/:threadId` | Load full thread turns, citations, traces & artifacts | `{ thread: StoredCopilotThread }` |
| `POST /v1/ai-center/copilot/ask` | Existing ask endpoint; accepts optional `threadId` & `routeContext` | Returns `StoredCopilotReply` including server-assigned `threadId`, `turnNumber`, `trace`, `artifact`, `citations`, `suggestedActions` |
| `DELETE /v1/ai-center/copilot/threads/:threadId` | Soft-archive/delete user's thread (append-audited per I-05) | `{ deleted: true, threadId: string }` |

**Fail-Closed Requirements:**
- Returning `403`/`404` on `GET /v1/ai-center/copilot/threads/:threadId` must clear any displayed thread body immediately (same fail-closed guarantee verified in `J-KEYBOARD-INBOX-RECOVERY`).
- `POST /v1/ai-center/copilot/ask` `503`/timeout errors are handled cleanly by the inline **`Thử lại` (Retry)** recovery path in `UniversalCopilotDrawer.tsx` (`data-testid="universal-copilot-error"`, `universal-copilot-retry`).

---

## 3. Marketing Intelligence (`GET /v1/ads/reporting`) Additive Contract

`frontend/src/modules/ads/DurableAdsReporting.tsx` stays 100% backwards-compatible with existing responses while automatically upgrading when Main Agent's `GR03-ADS-01` full-scope server fields are present:

- **Preferred full-scope fields (optional):**
  - `summary?: { totalSpend?: number | null; totalImpressions?: number | null; totalClicks?: number | null; totalConversions?: number | null; currencies?: string[]; scope?: 'full' | 'loaded_page'; totalRows?: number }`
  - `dailySeries?: Array<{ date: string; spend?: number | null; clicks?: number | null; conversions?: number | null }>`
  - `coverage?: { connectedProviders?: number; totalCampaigns?: number; lastSyncedAt?: string | null; partialCount?: number; unknownMetricCount?: number }`
- **Honest fallback guarantee (I-08):** When `summary` is omitted or `scope !== 'full'`, UI explicitly discloses that totals reflect the currently loaded slice and never coerces `null` / `UNKNOWN` into `0`.

---

## 4. Wave 2 Native CRM & Reusable Primitive Contracts

All Wave 2 upgrades consume existing verified backend endpoints without requiring new migrations:

| Component | Path | Existing Endpoints Consumed |
|---|---|---|
| `EnterpriseDataGrid<T>` | `frontend/src/design-system/EnterpriseDataGrid.tsx` | Pure generic typed grid (`Cột hiển thị`, `Compact/Thoải mái`, `aria-sort`, visible-page vs full-scope selection disclosure, keyboard row activation, loading/empty/error+retry) |
| `Customer360RecordWorkspace` | `frontend/src/modules/crm/Customer360RecordWorkspace.tsx` | `/v1/crm/customers`, `/v1/crm/customers/:id`, `/v1/crm/deals`, `/v1/crm/quotes`, `/v1/crm/orders`, `/v1/pilot/work-items`, `/v1/ai-center/customers/:id/intelligence`, `/v1/source-integrations/conversations` |
| `PipelineDealListGrid` | `frontend/src/modules/crm/PipelineDealListGrid.tsx` | Shared filter + bulk-select state with `EducationPipelinePage.tsx` (`/v1/crm/deals`, `/v1/crm/deals/:id/stage`) |
| `LeadQuickPreviewDrawer` | `frontend/src/modules/crm/LeadQuickPreviewDrawer.tsx` | Read-only Side Peek over existing `LeadList` row state + `Escape` close + deep link to `/leads/:id/show` |
| `QuickCommandPalette` | `frontend/src/modules/layout/QuickCommandPalette.tsx` | `Ctrl+K` / `⌘K` route & action switcher respecting active RBAC navigation visibility |

---

## 5. Semantic Merge Checklist for Main Agent

When Main Agent integrates `candidate/pdx-ui-excellence` with `candidate/gr03-commercial-review`:

1. **Preserve Design Language & Primitives:** Keep `frontend/src/styles.css` tokens (`#2457D6`, `#17233B`, `#F5F7FB`, `#FFFFFF`, `#E2E8F0`, `#0D9488`, `@media (prefers-reduced-motion: reduce)`), `PageHeader` mobile stacking in `components.tsx`, `pdx-primitives.tsx`, and `EnterpriseDataGrid.tsx`.
2. **Check Merge Seams in `frontend/src/modules/assist/` and `frontend/src/modules/ads/`:** If GR03 modified `UniversalCopilotDrawer.tsx`, `AiCenterPage.tsx`, or `DurableAdsReporting.tsx`, preserve both GR03's API payload fixes and PDX's non-blocking drawer, inline retry recovery, mobile thread switcher bar (`ai-workspace-mobile-bar`), and `TabsList` mobile single-row horizontal scroll (`max-md:flex-nowrap max-md:overflow-x-auto`).
3. **Run Full Verification Gate Post-Merge:**
   - `cd frontend && npm run build && npm run verify:build-artifacts && npm test` (must remain `119/119` or higher, including `tabs-layout.test.mjs`, `protected-conversation-context.test.mjs`, and `§24` Account-First Non-Regression Gate).
   - `cd frontend && node scripts/pdx-interaction-acceptance.mjs` (must remain `7/7` journeys, `consoleErrors=0`, `unnamedButtons=0`).
   - Run Main Agent's full PostgreSQL integration suite + Playwright E2E against the unified candidate before requesting Owner promotion authorization.
