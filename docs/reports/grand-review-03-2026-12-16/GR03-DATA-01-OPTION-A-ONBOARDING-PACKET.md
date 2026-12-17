# GR03-DATA-01 — Option A Fresh Adoption Onboarding & Governance Packet

**Date:** 2026-12-17 ICT
**Decision Reference:** Owner Execution Decision §5 (`GR03-DATA-01` — Option A Selected)
**Status:** `PREPARED_READY_FOR_FUTURE_ONBOARDING` — **ZERO credentials copied, ZERO records moved, ZERO historical evidence deleted, ZERO live sync enabled, ZERO real cohort created**

---

## 1. Workspace Role Designation (Option A)

| Workspace ID | Designated Role | Starter Kit Profile | Operational Posture | Data & Credential Rule |
|---|---|---|---|---|
| `owner-demo-education-telesales` | **Historical Evaluation & Reference Workspace** | Education & Telesales (`Sashi L0–L8`) | Preserved read-only reference (`2,037` Ads rows, `620` Pancake receipts, `468` Leads, active historical credentials) | **DO NOT delete, truncate, or copy credentials/records out of this workspace.** |
| `owner-demo-general-sales` | **General Sales Reference / UAT Workspace** | General Sales | Preserved independently (`OD-03` duplicate WorkItem repair remains gated) | **DO NOT mix with live commercial adoption.** |
| `owner-live-commercial` | **Designated Future Live Commercial Onboarding Workspace** | Selectable at onboarding (General Sales or Education/Telesales on shared core) | Clean & verified empty (`0` Ads rows, `0` Pancake receipts, `0` Leads, `0` parent connections) | **Clean slate for future authorized live onboarding once `OD-04` and `OD-10` are separately approved.** |

---

## 2. Account-First Onboarding Checklist (For Future `OD-04` / `OD-10` Activation)

1. **Workspace & Profile Initialization (`OD-10` gated):**
   - Confirm exact business name, Starter Kit profile, timezone (`Asia/Ho_Chi_Minh`), currency (`VND`), and real cohort roster (`Admin`, `Manager`, `Sales`, `Viewer`).
   - Issue Keycloak invitations through `/v1/workspace/invitations`; enforce least-privilege RBAC (`I-09`) and revoke unused test grants.
2. **Account-First External Connectivity (`OD-04` gated — currently DISABLED in Commercial Stable):**
   - Authenticate each approved provider **freshly inside `owner-live-commercial`** via the 3-stage Account-First flow (NEVER clone encrypted credential rows from `owner-demo-education-telesales`).
   - Discover resources first, then explicitly bind ONLY approved business resources via a workspace-scoped resource allowlist:
     - **Meta Ads:** allowlisted `act_*` ad account IDs only (read-only insights).
     - **TikTok Ads:** allowlisted `advertiser_id`s only (read-only reporting).
     - **Pancake Chat:** allowlisted active Page IDs only (read-only conversation & message ingestion; explicit rate-limit backoff).
     - **Outbound writes:** remain strictly prohibited (`I-03`, `I-10`, `I-11`, `I-12`).
3. **Source Completeness & Denominator Reconciliation:**
   - Every initial sync job MUST retain `completeness: UNKNOWN` until an operator reconciles platform-native totals against PostgreSQL readback (`PgAdsReportingStore.summarize()` and `source_receipt` distinct message counts).
   - Never mix synthetic fixtures (`isSynthetic: true`) with real commercial data (`isSynthetic: false`).
4. **Separate Gates Preserved:**
   - `OD-03`: Historical duplicate WorkItem repair — **HOLD**.
   - `OD-04`: Live external provider execution & scheduled sync worker — **HOLD** (`PROVIDER_EXECUTION_MODE=disabled`, worker OFF).
   - `OD-10`: Real staff account creation & commercial cohort launch — **HOLD**.
