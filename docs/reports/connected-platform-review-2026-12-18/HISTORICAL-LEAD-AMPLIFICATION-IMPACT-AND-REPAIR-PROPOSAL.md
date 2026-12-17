# Historical Lead Amplification — Read-Only Impact Audit & Reversible OD-03 Repair Proposal

**Date:** 2026-12-18 ICT
**Finding:** `PAN-02` (Per-Message Lead Amplification on `PgSourceIntegrationStore.intake`)
**Authority:** STRICTLY READ-ONLY AUDIT — **ZERO operational database mutations executed**. Execution of repair remains **GATED behind Owner Decision `OD-03`**.

---

## 1. Exact Read-Only Quantification (`north_start_op` on `127.0.0.1:55460`)

Measured with `PGOPTIONS='-c default_transaction_read_only=on'` on `2026-12-18 ICT`:

| Metric | `owner-demo-education-telesales` | `owner-live-commercial` | Finding / Implication |
|---|---:|---:|---|
| Total `source_receipt` rows | `620` | `0` | `158` redeliveries/revisions across `462` unique messages |
| Distinct `message_id` | `462` | `0` | 1-to-1 ratio with seeded Leads (`462 == 462`) |
| Distinct `(page_id, conversation_id)` pairs | **`60`** | `0` | True upper bound of distinct conversation threads |
| Distinct `lead_id` referenced by `source_receipt` | **`462`** | `0` | **Every new message created a separate Lead!** |
| Total `lead` rows in workspace | `468` | `0` | `462` message-seeded + `6` non-message Leads |
| **Estimated Surplus Amplified Leads (`462 - 60`)** | **`402`** | `0` | **Up to `20` identical Leads per single conversation** |
| Leads with `crm_customer_lead_link` | `6` | `0` | Must be preserved as canonical anchors or explicitly reviewed |
| Leads with `pilot_work_item` dependencies | **`104`** | `0` | **Dependent WorkItems MUST NOT be deleted or orphaned** |
| Leads with `pilot_lead_qualification` records | `0` | `0` | Zero qualification rows affected |
| `commercial_envelope` rows containing raw HTML / entities | **`580 / 626`** (`92.7%`) | `0` | Confirms `PAN-01` across 92.7% of stored envelopes |
| `source_receipt` rows missing `observation->>'occurredAt'` | **`0 / 620`** (`0%`) | `0` | Proves `PAN-03` is a pure projection bug (`created_at` used instead of `occurredAt`) |

### Representative Worst-Case Conversations (Top 5 Observed)
- 8 distinct conversations in `owner-demo-education-telesales` each generated **`20` separate Leads** for `20` messages (display names duplicated 20× in UI).
- 1 conversation generated `19` Leads for `19` messages (`38` receipts); 1 generated `18` Leads for `18` messages (`36` receipts).

---

## 2. Root Cause Confirmed in Source Code

In `product/src/infra/source-integration/pg-source-integration.store.ts` (lines 152–166):
- `intake()` checked `source_native_message` strictly by `(workspace_id, native_system, page_id, message_id)`.
- Because each incoming message in an existing conversation has a new `message_id`, the `else` branch executed `INSERT INTO lead(...)` on **every single message**, amplifying 60 conversations into 462 Leads.

**Forward Fix Delivered (Isolated Dev Branch Only — Not Promoted):**
- `PgSourceIntegrationStore.intake()` now acquires a transaction advisory lock on `['source-conversation', workspaceId, nativeSystem, pageId, conversationId]` and reuses the existing conversation's canonical `lead_id` when a receipt for that `(workspace_id, native_system, page_id, conversation_id)` already exists, mapping `source_native_message` to the shared conversation Lead without creating duplicate Leads (still creating 1 Lead for a brand-new conversation or when `conversationId` is absent).

---

## 3. Proposed Reversible Repair Plan (GATED — Requires Explicit Owner `OD-03` Approval)

**Invariants Enforced:** `I-01` (Customer ≠ Lead), `I-05` (append-audited, reversible — no destructive deletion of `source_receipt` or `commercial_envelope`), `I-07` (immutable Lead IDs), `I-12` (raw immutable).

1. **Pre-Repair Snapshot & Dry-Run Table:**
   - Capture verified `pg_dump -Fc` with SHA-256 before any write.
   - For each `(workspace_id, native_system, page_id, conversation_id)` having `count(DISTINCT lead_id) > 1`:
     - Select **1 canonical surviving `lead_id`** deterministically: prefer any Lead linked in `crm_customer_lead_link`, else the Lead with the earliest `pilot_work_item` or earliest `created_at` + lowest UUID.
     - Classify the remaining `N - 1` Leads in that conversation as `amplified_duplicate` ONLY IF they share the exact same `(page_id, conversation_id)` AND have zero conflicting customer links or distinct handoff/deal commitments; flag any group with multiple distinct customer links or deals as `ambiguous_manual_review` (excluded from automated repair).
2. **Append-Only Reversible Execution (Zero `DELETE` on Raw Evidence):**
   - Preserve all `620` `source_receipt` and `626` `commercial_envelope` rows untouched (`I-12`).
   - Append `source_episode_link` (`action = 'link'`, `effective_lead_id = canonical_lead_id`, incremented `version`) pointing every amplified receipt to the conversation's canonical Lead (fully reversible by appending a superseding link version!).
   - Record before/after `lead_id` mapping in an immutable `audit_record` repair batch (`event_type = 'od03.lead_amplification.reconciled'`).
   - Mark surplus unlinked, deal-free Leads as `status = 'Archived'` (never `DELETE`), preserving foreign-key integrity for all `104` dependent `pilot_work_item` rows until WorkItem reassignment/consolidation is separately reviewed.
3. **Rollback Procedure:**
   - Append superseding `source_episode_link` entries restoring original `lead_id`s and restore `lead.status` from the `audit_record` repair batch — **zero data loss, 100% reversible**.
4. **Option A Alternative (`GR03-DATA-01`):**
   - Because `owner-demo-education-telesales` is now designated as the **historical evaluation workspace** and `owner-live-commercial` is clean (`0` Leads), Owner may choose to **defer `OD-03` repair on the historical demo workspace** and rely on the forward fix for all future `owner-live-commercial` onboarding.
