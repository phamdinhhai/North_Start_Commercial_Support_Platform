# North Start — OD-03 Reconciled Dry-Run & Full 60-Group PG16 Rehearsal (§8 / Part B §12)

- **Date:** 2026-12-18 ICT
- **Decision Gate:** `OD-03` (Historical Operational Data Repair — Per-Message Seeded Pancake Leads)
- **Operational DB Status:** **`north_start_op` (`127.0.0.1:55460`) UNMUTATED — strictly read-only inspection (`SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY`)**
- **OD-03 Operational Execution Status:** **HOLD — PENDING EXPLICIT OWNER APPROVAL**
- **PII Compliance:** Zero customer names, phone numbers, email addresses, message bodies, or raw conversation identifiers printed in this report.

---

## 1. Exact Reconciliation of Prior vs Current Audit Denominators (`468` vs `489`, `104/106` vs `100`, `6` vs `0`)

Verified directly via read-only per-workspace SQL against `north_start_op` on 2026-12-18:

| Workspace ID in `north_start_op` | Total `lead` Rows | Receipt-Seeded Leads (`source_receipt`) | Native CRM Leads | Total `pilot_work_item` | WorkItems on Receipt Leads | Total `crm_customer_lead_link` | Customer Links on Receipt Leads |
|---|---:|---:|---:|---:|---:|---:|---:|
| `owner-demo-education-telesales` | **468** | **462** | **6** | **106** | **100** | **6** | **0** |
| `owner-demo-general-sales` | 7 | 0 | 7 | 6 | 0 | 6 | 0 |
| `acceptance-education-9d39aa63` | 5 | 0 | 5 | 6 | 0 | 2 | 0 |
| `acceptance-general-9d39aa63` | 9 | 0 | 9 | 1,258 | 0 | 2 | 0 |
| **ALL WORKSPACES (`north_start_op`)** | **489** | **462** | **27** | **1,376** | **100** | **16** | **0** |

### Exact Explanation of Prior Discrepancies (100% Closed)
1. **`468` vs `489` Leads:** `468` is the exact `lead` count in **`owner-demo-education-telesales`** (`462` receipt-seeded + `6` native CRM Leads). `489` is the whole-database total across all 4 workspaces (`468 + 7 + 5 + 9`).
2. **`104/106` vs `100` WorkItems:** `owner-demo-education-telesales` has `106` total WorkItems (`100` attached to receipt-seeded Leads + `6` attached to the 6 native CRM Leads). Earlier audit snapshots observed `104` workspace WorkItems before 2 subsequent native manual WorkItems.
3. **`6` vs `0` Customer Links:** `owner-demo-education-telesales` has `6` `crm_customer_lead_link` rows — **all 6 belong exclusively to the 6 native CRM Leads**; **0** belong to the 462 receipt-seeded Leads.

---

## 2. Exact Conversation-Group Classification (All 60 Groups in `owner-demo-education-telesales`)

| OD-03 Classification Bucket | Conv Groups | Receipts | Distinct Leads | Surplus Leads (`N-1`) | Linked WorkItems | Customer Links | Recommended Action Under OD-03 |
|---|---:|---:|---:|---:|---:|---:|---|
| `SINGLE_LEAD_NO_ACTION` | **31** | 41 | 31 | 0 | 0 | 0 | **No action required** |
| `MULTI_LEAD_SAFE_APPEND_ONLY_CONSOLIDATION_CANDIDATE` | **21** | 353 | 318 | **297** | **0** | **0** | **Eligible for `OD-03-SAFE-21` append-only `source_episode_link` consolidation** (zero `DELETE`s, immutable `origin_lead_id`, subject to fresh pre-execution recheck & backup) |
| `MULTI_LEAD_WITH_WORKITEMS_REPARENT_REVIEW` | **8** | 226 | 113 | **105** | **100** | **0** | **HOLD FOR EXPLICIT HUMAN REVIEW** — never auto-consolidated |
| **TOTAL** | **60** | **620** | **462** | **402** | **100** | **0** | **297 safe surplus candidates** + **105 WorkItem-gated surplus Leads** |

> **Important Denominator Disclosure:** Append-only `source_episode_link` remaps effective receipt-to-Lead associations without deleting `lead` rows (preserving I-05/I-07/I-12). Raw `SELECT COUNT(*) FROM lead` remains `468`; operational Lead list/funnel/pipeline read models must filter or tag superseded legacy receipt-seeded Leads distinctly so report denominators are truthful. Forward intake is already protected by `PAN-02` + `AG-02` (`evaluateCommercialIntakePolicy()` wired directly into `PgSourceIntegrationStore.intake()` + Migration `072` allowing `lead_id IS NULL` for non-commercial conversations).

---

## 3. Full 60-Group / 462-Lead / 100-WorkItem Isolated PG16 Rehearsal Proof

Executed on disposable PostgreSQL 16 (`ns-unified-qa-pg`, schema `072`) via CI-registered [`od03-rehearsal.integration.spec.ts`](file:///D:/AI-for-Enterprise/ns-gr03-pdx/product/src/infra/source-continuity/od03-rehearsal.integration.spec.ts):

1. **Exact Full-Topology Seeding:** Seeded all **60** conversation groups (**31** single-Lead + **21** safe multi-Lead = **318** Leads / **297** surplus + **8** WorkItem groups = **113** Leads / **105** surplus / **100** `pilot_work_item` rows) + **6** native CRM Leads with **6** `crm_customer_lead_link` rows (**468** total workspace Leads).
2. **Rehearsed `OD-03-SAFE-21` Apply (297 append-only relinks):** Executed all **297** `PgSourceEpisodeLinkStore.command()` version-1 relinks → verified 52 single-Lead groups (`31 + 21`), 8 untouched WorkItem groups (**100** WorkItems 100% intact), **468** `lead` rows preserved (0 deletes), and all **6** native CRM Customer links untouched.
3. **Rehearsed Full Reversible Rollback (297 version-2 relinks):** Executed all **297** rollback commands → verified post-rollback classification matched pre-apply baseline **100% identically** with all **594** append-only `audit_record` events (`297 apply + 297 rollback`).

---

## 4. Exact Redacted 297-Candidate Mapping, FK Dependency Audit & Effective Lead Funnel Projection (Part B §8)

- **Redacted Zero-PII Mapping Artifact:** [`od03-safe21-redacted-mapping-2026-12-18.json`](od03-safe21-redacted-mapping-2026-12-18.json) (generated strictly read-only from `north_start_op` on `127.0.0.1:55460`; **zero mutations**, **zero PII** — conversation IDs hashed via MD5, only Lead UUIDs, timestamps, and statuses recorded).
- **Exact Dry-Run Snapshot Identity (SHA-256):** `9b507dc699b64e8d0402595ed15ba892b61e91fc682a36fb8308d1d7abfd14ab` (must be re-verified immediately before any separately authorized operational execution).
- **Canonical Selection Rationale:** Deterministic earliest Lead (`created_at ASC, id ASC`) per `conversation_id` across the 21 safe groups (`0` WorkItems, `0` Customer links). Note: 60 conversations do **NOT** imply 60 legitimate commercial opportunities — ordinary support threads are preserved independently as conversations and only explicitly qualified opportunities belong in active Sales pipeline.
- **Exact Foreign-Key Dependency Audit on All 297 Surplus Leads (Read-Only from `north_start_op`):**
  - `pilot_work_item`: **0** · `crm_customer_lead_link`: **0** · `crm_deal`: **0** · `crm_quote`: **0** · `crm_order`: **0** · `commercial_event`: **0** · `handoff`: **0** · `outcome`: **0** · `attribution_record`: **0**
  - `source_receipt`: **330** (relinked append-only via `source_episode_link` without deleting raw `lead` rows)
  - `attention_obligation`: **50** (**CRITICAL FINDING:** 50 `attention_obligation` rows reference surplus Leads in the 21 safe groups; therefore `source_episode_link` append-only relinking — which triggers `attention_source_link_reconciler` to reconcile `effective_lead_id` without deleting raw `lead` rows — is mandatory!)
- **Effective Lead / Sales Pipeline / Reporting Funnel Projection (Verified on PG16 in `od03-rehearsal.integration.spec.ts`):**
  - Before `OD-03-SAFE-21` apply: Raw `lead` rows = **468** · Effective active Lead funnel = **468**
  - After `OD-03-SAFE-21` apply (297 append-only relinks): Raw `lead` rows = **468** (**0 deleted**, I-05/I-07 preserved) · **Effective active Lead funnel = `171`** (`468 - 297`: 31 single + 21 consolidated canonical + 113 excluded WorkItem-8 + 6 native CRM Leads) · Native CRM Customer links = **6** (untouched) · Excluded WorkItem-8 groups = **8** / **105 surplus** / **100 WorkItems** (untouched)
  - After reversible rollback (297 version-2 relinks): Effective active Lead funnel returns to **468** identically (`594` append-only audit events).

---

## 5. Explicit Owner Decision Required (Still HOLD)
- **Approve `OD-03-SAFE-21`** (after operational `pg_dump` + restore verify + fresh pre-apply recheck shrinking scope if any of the 21 groups acquired new dependencies), OR keep **HOLD** while forward intake (`AG-02`) prevents any new amplification.
