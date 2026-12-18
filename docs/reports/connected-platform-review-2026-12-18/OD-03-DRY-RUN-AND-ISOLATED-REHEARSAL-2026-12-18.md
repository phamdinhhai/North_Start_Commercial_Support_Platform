# North Start — OD-03 Read-Only Operational Dry-Run & Isolated PG16 Rehearsal (§8)

- **Date:** 2026-12-18 ICT
- **Decision Gate:** `OD-03` (Historical Operational Data Repair — Per-Message Seeded Pancake Leads)
- **Operational DB Status:** **`north_start_op` (`127.0.0.1:55460`) UNMUTATED — strictly read-only inspection (`SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY`)**
- **OD-03 Operational Execution Status:** **HOLD — PENDING EXPLICIT OWNER APPROVAL**
- **PII Compliance:** Zero customer names, phone numbers, email addresses, message bodies, or raw conversation identifiers printed in this report.

---

## 1. Exact Read-Only Inventory of `north_start_op` (`127.0.0.1:55460`)

Verified directly via read-only SQL against `north_start_op` on 2026-12-18:

| Operational Metric | Exact Count | Notes |
|---|---:|---|
| Total `lead` rows | **489** | 462 receipt-seeded + 27 native CRM Leads |
| Total `source_receipt` rows | **620** | Across 60 distinct `(workspace_id, native_system, page_id, conversation_id)` groups |
| Distinct Leads seeded from `source_receipt` | **462** | Pre-`PAN-02` per-message Lead amplification |
| Existing `source_episode_link` rows | **0** | Zero prior append-only consolidations applied |
| Total `pilot_work_item` rows | **1,376** | **100** attached to receipt-seeded Leads; 1,276 attached to native CRM Leads |
| Total `crm_customer_lead_link` rows | **16** | **0** attached to receipt-seeded Leads (all 16 on native CRM Leads) |
| Total `crm_identity_link_record` rows | **0** | No identity merges affected |
| Total `copilot_thread_history` rows | **0** | No persisted Copilot threads affected |

---

## 2. Exact Conversation-Group Classification (All 60 Groups Accounted For)

Every single one of the **60** conversation groups (`620` receipts, `462` distinct Leads, `402` surplus Lead candidates) is classified below:

| OD-03 Classification Bucket | Conv Groups | Receipts | Distinct Leads | Surplus Leads (`N-1`) | Linked WorkItems | Customer Links | Qualifications | Attribution Records | Commercial Events | Recommended Action Under OD-03 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `SINGLE_LEAD_NO_ACTION` | **31** | 41 | 31 | 0 | 0 | 0 | 0 | 0 | 0 | **No action required** (already 1:1) |
| `MULTI_LEAD_SAFE_APPEND_ONLY_CONSOLIDATION_CANDIDATE` | **21** | 353 | 318 | **297** | **0** | **0** | **0** | **0** | **0** | **Eligible for automated append-only `source_episode_link` consolidation** to earliest conversation Lead (zero downstream refs, zero `DELETE`s) |
| `MULTI_LEAD_WITH_WORKITEMS_REPARENT_REVIEW` | **8** | 226 | 113 | **105** | **100** | **0** | **0** | **0** | **0** | **HOLD FOR EXPLICIT HUMAN REVIEW** — requires WorkItem review/re-linking plan before consolidating so zero WorkItems become orphaned or silently reassigned |
| **TOTAL** | **60** | **620** | **462** | **402** | **100** | **0** | **0** | **0** | **0** | **297 safe surplus Leads** + **105 WorkItem-gated surplus Leads** |

### Key Factual Findings from Read-Only Inspection

1. **Zero Customer Links / Qualifications / Attribution / Commercial Events on Surplus Leads:** All 16 `crm_customer_lead_link` records in `north_start_op` belong exclusively to native CRM Leads, not to the 462 receipt-seeded Leads.
2. **Zero Destructive Deletion Required (I-05, I-07, I-12):** Canonical `PgSourceEpisodeLinkStore.command()` performs consolidation purely by appending version `1` rows to `source_episode_link` (`effective_lead_id = canonical_lead_id`, immutable `origin_lead_id` preserved) with `audit_record` entries (`source.episode-link.appended`). No `lead` or `source_receipt` row is ever overwritten or deleted.
3. **8 Conversations with 100 WorkItems Strictly Isolated:** Automated OD-03 consolidation will NOT touch those 8 conversation groups (105 surplus Leads, 100 `pilot_work_item` rows) unless the Owner explicitly authorizes a separate human-reviewed WorkItem transfer step.

---

## 3. Isolated PG16 Rehearsal & Full Reversible Rollback Proof

Executed on disposable PostgreSQL 16 (`ns-unified-qa-pg`, `127.0.0.1:55501`, schema `071`) via automated CI-registered integration suite [`od03-rehearsal.integration.spec.ts`](file:///D:/AI-for-Enterprise/ns-gr03-pdx/product/src/infra/source-continuity/od03-rehearsal.integration.spec.ts) (**1/1 PASS**, 425 ms):

1. **Pre-Consolidation Baseline:** Seeded 3 groups mirroring `north_start_op` topology:
   - `conv-safe-A`: 3 per-message Leads, 0 WorkItems (`MULTI_LEAD_SAFE_APPEND_ONLY_CONSOLIDATION_CANDIDATE`)
   - `conv-work-B`: 2 per-message Leads, 1 `pilot_work_item` attached to surplus Lead (`MULTI_LEAD_WITH_WORKITEMS_REPARENT_REVIEW`)
   - `conv-single-C`: 1 Lead (`SINGLE_LEAD_NO_ACTION`)
2. **Rehearsed Append-Only Apply (Safe Group Only):**
   - Appended `source_episode_link` version `1` relinking `rcpt-a2` and `rcpt-a3` → canonical earliest Lead `a1.leadId` via `PgSourceEpisodeLinkStore.command()`.
   - Verified `conv-safe-A` collapsed cleanly to **1 effective Lead** (`linkedReceipts` = `['rcpt-a2', 'rcpt-a3']`), `conv-work-B` remained untouched with its `pilot_work_item` intact, and total `lead` table rows remained **6** (zero destructive deletes).
3. **Rehearsed Full Reversible Rollback:**
   - Appended `source_episode_link` version `2` restoring each receipt's `effective_lead_id` back to its immutable `origin_lead_id`.
   - Verified post-rollback group classification matched pre-consolidation baseline **100% identically**, WorkItem reference integrity remained **100% intact**, and `audit_record` captured all **4** append-only transitions (`2 apply + 2 rollback`).

---

## 4. Explicit Owner Decision Required to Execute on `north_start_op`

- **Option 1 (Recommended — Safe Batch Only):** Approve `OD-03-SAFE-21` to execute append-only `source_episode_link` consolidation on the **21 zero-WorkItem conversation groups (297 surplus Leads)** after fresh operational `pg_dump` backup + restore check, keeping the **8 WorkItem groups (105 surplus Leads / 100 WorkItems)** untouched for human review.
- **Option 2 (Defer):** Keep `OD-03` HOLD; forward intake is already protected by `PAN-02` and `commercial-intake-policy.ts`.
