# GRAND-REVIEW-02 — Full 66-ID Backlog Expansion & Proposed Playbook v2.0 Delta

- **Status:** `PROPOSED` execution amendment to Strategic Execution Playbook v1.0 (zero edits to `docs/canonical/**`; canonical scope/ADRs remain unchanged until Owner ratification).
- **Denominator Integrity:** All **66 Playbook IDs**, **20 ECDOE IDs**, **11 Gates (`G0..G10`)**, and **15 Journeys (`GR02-J01..J15`)** are listed individually with zero grouped rows and zero unsupported completion percentages.

---

## 1. Proposed Playbook v2.0 Structural Delta (Compact)

1. **Five Parallel Delivery Trains Replacing Ad-Hoc `R4.x` Checkpoints:**
   - **Train A (Integrity, Backup, Security & Ops Foundation):** `A2-1` (done in Batch 2) → `A2-2` → `G0/G1`.
   - **Train B (Native CRM Pilot & Daily Operations — RCX):** `B2-1` (done in Batch 2) → `B2-2` → `G2 → PILOT-02 (G9)` **strictly independent of external providers**.
   - **Train C (Per-Provider EPX/ECDOE Vertical Slices):** `C2-1` (done in Batch 2) → `C2-2` (Pancake/Meta/TikTok/Google contract & emulator closure) → per-row `OD-04` → `G4 → G5`.
   - **Train D (Commercial Core Expansion — CCX W1–W5):** Compatible catalog/price integrity continues now; W1 Direct Order/Lines/Quote gated on `OD-01/07-W1`; W2 Receivables/Allocations/SoD gated on `OD-07-W2`; W3 Fulfillment/Stock gated on `OD-08`.
   - **Train E (AI Live Qualification & Production Hardening):** Offline deterministic checks continue; paid LLM gated on `OD-06`; Production remains **NO-GO** until `G10 + OD-09`.
2. **Mandatory Engineering Promotion Rules:** Zero unwired migrations; dynamic all-migration `RESTORE_TABLES` check + `npm run test:backup` inside Hosted CI; real allowlist & PG16 tests on every boundary; single candidate writer & sequential migration allocator; `C:` capacity emergency threshold (`15–20 GiB` target before heavy local writes; Hosted CI for disposable PG/Chromium runs).

---

## 2. All 66 Playbook v1.0 IDs Expanded Individually

| # | ID | Train | Lane | Highest Evidence Tier | Disposition | Dependencies / Gate | Notes at Batch 2 |
|---|---|---|---|---|---|---|---|
| 1 | `REL-01` | A | L0/L9 | `Product-verified` | `REMEDIATE` | `OD-CAP-01`, `OD-02C` | Remote/CI/runtime/Keycloak/capacity reconciled; live `:3000` still R3.1 `b110d40` |
| 2 | `REL-02` | A | L0/L9 | `Implemented` | `READY` | `OD-02A` | Superseding Draft PR packet prepared in Doc 02 (`OD-02A`) |
| 3 | `REL-03` | A | L0 | `GATED` | `GATED` | `OD-02B` | Protected merge to `main` & PR #2/#8 disposition |
| 4 | `INT-01` | A | L5/L9 | `Product-verified` | `COMPLETE_VERIFIED` | — | Fingerprint `80994713...01`, 1,252 matching, 0 new dups since `056` |
| 5 | `INT-02` | A | L5/L9 | `Regression-verified` | `COMPLETE_VERIFIED` | — | Disposable PG rehearsal verified (retain 3, cancel 1,249, exclude 12) |
| 6 | `INT-03` | A | L5/L0 | `GATED` | `GATED` | `OD-03` | Operational cancellation strictly held for Owner authorization |
| 7 | `INT-04` | B | L5/L4 | `Regression-verified` | `REMEDIATE` | `B2-2` | Reconcile Overview `verifiedRevenue` & Manager count drilldowns |
| 8 | `INT-05` | B | L5/L9 | `Regression-verified` | `REMEDIATED_B2` | `OD-05`, `OD-02C` | `GR02-B-01` fixed for scoped `pilot`; awaits runtime promotion |
| 9 | `OPS-01` | A | L9/L2 | `Regression-verified` | `REMEDIATED_B2` | `OD-CAP-01`, `OD-02C` | Dynamic all-table `RESTORE_TABLES` + CI `test:backup` added; live DB restore separate |
| 10 | `OPS-02` | C | L2/L9 | `Regression-verified` | `REMEDIATED_B2` | `C2-1` (D4 E2E) | `PgExchangedOAuthGrantStore` wired into OAuth & MCP + 2-instance PG race tests |
| 11 | `EPX-01` | C | L1/L2 | `Product-verified` | `COMPLETE_VERIFIED` | — | Baseline UX & `ECD-01` disabled-banner diagnosis complete |
| 12 | `EPX-02` | C | L1/L2 | `Integrated` | `REMEDIATE` | `C2-2` | 3-stage wizard shipped; fix `syncWindowDays` drop (`GR02-D-03`) |
| 13 | `EPX-03` | C | L2/L9 | `Regression-verified` | `REMEDIATE` | `C2-2` | Scoped admission & Pancake fallback fixed; exclude `zalo-personal-companion` |
| 14 | `EPX-04` | C | L2/L1 | `Integrated` | `REMEDIATE` | `C2-2` | Honor workspace `redirectBaseUrl` & `expectedConnectorId` |
| 15 | `EPX-05` | C | L1/L2 | `Regression-verified` | `REMEDIATED_B2` | `C2-1` | Durable OAuth custody wired + `bindReportingAccount` on activate/refresh |
| 16 | `EPX-06` | C | L2/L1 | `Integrated` | `REMEDIATE` | `C2-2` | Discovery/selection wired; close `syncWindowDays` & TikTok UI readback |
| 17 | `EPX-07` | C | L1/L2 | `Integrated` | `REMEDIATE` | `C2-2` | Connection lifecycle works; fix Google MCP rotate `loginCustomerId` |
| 18 | `EPX-08` | C | L3a/L2 | `Regression-verified` | `REMEDIATE` | `C2-2` | Meta MCP PG admission proven; Meta OAuth binding fixed in `C2-1`; upgrade API v22→v25 |
| 19 | `EPX-09` | C | L3b/L2 | `Regression-verified` | `REMEDIATE` | `C2-2` | Official `report_integrated_get` fixed in Batch 1; complete Layered/Flat PG→UI proof |
| 20 | `EPX-10` | C | L3c/L2 | `Implemented` | `REMEDIATE` | `C2-2` | Package managed pinned `google-ads-mcp` sidecar & recheck Developer Token per method |
| 21 | `EPX-11` | C | L3d/L2 | `Regression-verified` | `REMEDIATE` | `C2-2` | Retained fallback fixed; verify official Pancake pagination (`GR02-E-03`) |
| 22 | `EPX-12` | C | L2/L9 | `Regression-verified` | `REMEDIATE` | `G3`, `C2-2` | Historical fixtures preserved; close per-method emulator→PG→UI parity |
| 23 | `EPX-13` | C | L3d/L9 | `BLOCKED_EXTERNAL` | `GATED` | `C2-2`, `OD-04` | Pancake first authorized live read-only Page (`G4`) |
| 24 | `EPX-14` | C | L3a/L9 | `BLOCKED_EXTERNAL` | `GATED` | `OD-04` | Meta Ads first authorized live read-only account (`G4`) |
| 25 | `EPX-15` | C | L3b/L9 | `BLOCKED_EXTERNAL` | `GATED` | `C2-2`, `OD-04` | TikTok Ads first authorized live read-only advertiser (`G4`) |
| 26 | `EPX-16` | C | L3c/L9 | `BLOCKED_EXTERNAL` | `GATED` | `C2-2`, `OD-04` | Google Ads first authorized live read-only account (`G4`) |
| 27 | `EPX-17` | C | L2/L9 | `Regression-verified` | `REMEDIATE` | `C2-2`, `G5` | Add checkpoint leases on remaining 3 Ads connectors; live S10 gated on `G4` |
| 28 | `EPX-18` | C | L1/L9 | `Integrated` | `KEEP` | `C2-2` | Guide & drawer exist; responsive/keyboard verification in `C2-2` |
| 29 | `EPX-19` | C | L2/L3 | `Implemented` | `REMEDIATE/DEFER` | `C2-2` | Fix Meta Lead Ads token kind (`GR02-E-05`); HubSpot remains `DEFERRED` |
| 30 | `EPX-20` | C | L0/L2 | `Not Started` | `DEFER` | Separate RFC | Outbound provider mutations strictly prohibited |
| 31 | `RCX-01` | B | L4/L9 | `Product-verified` | `COMPLETE_VERIFIED` | — | 7-persona → 4-role capability matrix verified |
| 32 | `RCX-02` | B | L4 | `Product-verified` | `REMEDIATED_B2` | `B2-2` | Catalog filter reset & USD 100x fixed; complete remaining UX polish |
| 33 | `RCX-03` | B | L4/L5 | `Product-verified` | `COMPLETE_VERIFIED` | — | Daily Work Center inline commands verified on PG16 + Chromium |
| 34 | `RCX-04` | B | L4/L5 | `Regression-verified` | `REMEDIATED_B2` | `B2-2` | SQL Sales RBAC-before-LIMIT (>200 rows) + Vietnamese/phone/email search verified on PG16 |
| 35 | `RCX-05` | B | L4/L5 | `Regression-verified` | `REMEDIATED_B2` | `OD-05` | Manager cockpit + scoped `pilot` Attention gate ready |
| 36 | `RCX-06` | B | L4/L5 | `Product-verified` | `REMEDIATED_B2` | `B2-2` | 4 cohort reports + `seed-education` gated to Education profile |
| 37 | `RCX-07` | B | L4/L2 | `Product-verified` | `REMEDIATE` | `A2-2` | Admin invite/Viewer deny verified; restrict/retire `/v1/operator` |
| 38 | `RCX-08` | B | L4/L9 | `Product-verified` | `REMEDIATE` | `B2-2`, `G2` | Manager/Sales Chromium passes; add Care, Marketing, Viewer & 5-viewport suite |
| 39 | `RCX-09` | B | L4/L9 | `GATED` | `GATED` | `G2`, `OD-10` | 5-day representative pilot cohort baseline (`G9`) |
| 40 | `RCX-10` | B/D | L4/L6 | `Integrated` | `REMEDIATED_B2/GATED` | `OD-01/07` | Catalog + read-only price history fixed; Quote/Finance UX gated on W1/W2 |
| 41 | `CCX-01` | D | L6/L7 | `Product-verified` | `COMPLETE_VERIFIED` | — | Research recovered & gap audit in `04-ccx-domain-rfc.md` |
| 42 | `CCX-02` | D | L6/L0 | `Product-verified` | `COMPLETE_VERIFIED` | `OD-01/07` | W1–W5 RFC & split W1 vs W2 Owner packet published |
| 43 | `CCX-03` | D | L6/L0 | `GATED` | `GATED` | `OD-01`, `OD-07-W1` | Canonical scope delta for Direct Order / Order Lines / Quote |
| 44 | `CCX-04` | D | L6/L4 | `Regression-verified` | `REMEDIATED_B2` | `B2-2` | Catalog CRUD + `063` durable `revision_no` + seed snapshots + PG16 triggers verified |
| 45 | `CCX-05` | D | L6 | `Not Started` | `GATED` | `OD-01`, `OD-07-W1` | Typed line-item orders & direct customer order (no fake Lead) |
| 46 | `CCX-06` | D | L6/L4 | `Not Started` | `GATED` | `OD-01`, `OD-07-W1` | Optional versioned Quote → Order |
| 47 | `CCX-07` | D | L6/L9 | `Not Started` | `GATED` | `CCX-04..06`, `G6` | W1 end-to-end UI-only acceptance (`G6`) |
| 48 | `CCX-08` | D | L7/L6 | `Regression-verified` | `REMEDIATED_B2/GATED` | `A2-2`, `OD-07-W2` | `GR02-F-01` PG causal `revision_seq` & cancelled-order guard fixed; W2 design ready |
| 49 | `CCX-09` | D | L7/L6 | `Not Started` | `GATED` | `CCX-05`, `OD-07-W2` | W2 payment schedules, receivables & allocation conservation |
| 50 | `CCX-10` | D | L7/L4 | `Not Started` | `GATED` | `CCX-09`, `OD-07-W2` | W2 Finance workbench, verification, refund/dispute & SoD |
| 51 | `CCX-11` | D | L7/L9 | `Not Started` | `GATED` | `CCX-09..10`, `G7` | W2 UI-only Sales→Finance negative & reconciliation suite (`G7`) |
| 52 | `CCX-12` | D | L7/L6 | `Implemented` | `KEEP (Design)` | `OD-08` | Goods vs service fulfillment & availability model design |
| 53 | `CCX-13` | D | L7/L4 | `Not Started` | `GATED` | `CCX-07`, `OD-08` | W3 partial/full goods delivery & service handoff with evidence |
| 54 | `CCX-14` | D | L7/L9 | `Not Started` | `GATED` | `CCX-12`, `OD-08` | Optional native basic stock ledger/reservations (demand-led; no full WMS) |
| 55 | `CCX-15` | D | L6/L7 | `Not Started` | `GATED` | `CCX-07`, `OD-01` | W4 optional contract versions, milestones & renewals |
| 56 | `CCX-16` | D | L7/L4 | `Not Started` | `GATED` | `CCX-07`, `CCX-13` | W4 support/entitlement/Customer Care workbench & repeat/renewal |
| 57 | `CCX-17` | D | L8/L6 | `Not Started` | `GATED` | `CCX-07/11/13/16` | W5 commercial intelligence & Copilot structured queries |
| 58 | `CCX-18` | D | L2/L7 | `Not Started` | `DEFER` | Demand RFC | Accounting/e-invoice/carrier/payment/LMS specialized integrations |
| 59 | `AI-01` | E | L8/L9 | `Regression-verified` | `REMEDIATE` | `A2-2` | Deterministic 10/10 + untrusted `source_receipt` fence mitigated; Knowledge GIN/draft fix in `A2-2` |
| 60 | `AI-02` | E | L8/L2 | `Implemented` | `DEFER (Pre-OD-06)` | `OD-06` | Durable pre-call budget ledger & DNS-rebinding guard required before live LLM |
| 61 | `AI-03` | E | L8/L9 | `GATED` | `GATED` | `AI-02`, `OD-06`, `G8` | 20-case Vietnamese live benchmark (LLM hard-disabled) |
| 62 | `PILOT-01` | B | L0/L9 | `Implemented` | `KEEP` | `B2-2` | Pilot metrics & clean-workspace segregation definitions |
| 63 | `PILOT-02` | B | L4/L9 | `GATED` | `GATED` | `G2`, `OD-10` | 5-day Native CRM business pilot (independent of external providers) |
| 64 | `PILOT-03` | C | L2/L9 | `GATED` | `GATED` | `G4/G5`, `OD-04/10` | Authorized external-data pilot |
| 65 | `PROD-01` | E | L9/L0 | `Implemented` | `REMEDIATE` | `OD-CAP-01`, `G10` | Production blocker list maintained (Keycloak healthcheck/TLS/KMS/WAL/sessions) |
| 66 | `PROD-02` | E | L9/L0 | `GATED` | `NO-GO` | `G10`, `OD-09` | Production cutover strictly prohibited |

---

## 3. Verification of 20 ECDOE IDs, 11 Gates & 15 Journeys (Individual Status)

- **ECDOE (`ECD-01..20`):**
  - `ECD-01` (`COMPLETE_VERIFIED`), `ECD-02` (`REMEDIATED_B2` — Pancake fallback fixed, `zalo-personal` allowlist pending `C2-2`), `ECD-03` (`REMEDIATED_B2` — durable OAuth wired), `ECD-04/05/19` (`COMPLETE_VERIFIED` registers, `C2-2` API currency updates), `ECD-06` (`Integrated` — 3-stage UI), `ECD-07` (`Regression-verified` — Meta MCP PG + Meta OAuth binding fixed in `C2-1`), `ECD-08` (`Regression-verified` — TikTok official `report_integrated_get`, `C2-2` Layered/Flat UI proof), `ECD-09` (`Implemented` — Google sidecar packaging in `C2-2`), `ECD-10` (`Regression-verified` — Pancake REST pagination `GR02-E-03` in `C2-2`), `ECD-11` (`Integrated` — Ads/Inbox entrypoints), `ECD-12` (`Regression-verified` — truthful server receipts), `ECD-13` (`REMEDIATED_B2` — durable OAuth D1–D3 wired & race-tested), `ECD-14` (`REMEDIATE` — 3 Ads connectors checkpoint leases in `C2-2`), `ECD-15..18/20` (`Integrated` — wizard/guide/lifecycle, `syncWindowDays` fix in `C2-2`).
- **Gates (`G0..G10`) at Batch 2:**
  - `G0` (`HOLD` — `C:` `2.75 GiB` + runtime at R3.1 + `OD-02A/B/C`), `G1` (`PASS_PENDING_CI` for `A2-1` — PG causal `062`, price history `063`, OAuth `061` + `test:backup` CI gate; `A2-2` residual triggers open), `G2` (`IMPROVED / IN PROGRESS` — `B2-1` closed SLA `pilot`, >200 RBAC, Vietnamese/phone/email search, Price History; `B2-2` closes remaining personas/viewports), `G3` (`PARTIAL` — `C2-1` durable OAuth wired; `C2-2` closes per-provider emulator→UI), `G4` (`NOT MET 0/17`), `G5` (`NOT MET 0/17`), `G6` (`GATED OD-01/07-W1`), `G7` (`GATED OD-07-W2/OD-08`), `G8` (`DISABLED OD-06`), `G9` (`GATED OD-10`), `G10` (`NO-GO OD-09`).
- **Journeys (`GR02-J01..J15`):** `J01/J02` PASS (CI Chromium); `J03` (`>200` RBAC + Vietnamese/phone/email search) PG-PASS (`B2-1`), browser reload in `B2-2`; `J04` (Catalog/Price History) PG + contract PASS (`B2-1`), browser E2E in `B2-2`; `J05` (PG causal equal-timestamp + concurrent attribution) PG-PASS (`A2-1`); `J06` (`A2-2`/`OD-07`); `J07` (102-table restore + CI `test:backup`) PASS (`A2-1`); `J08` (Durable OAuth two-instance restart + race + Ads binding) PG-PASS (`C2-1`), browser HTTP E2E in D4; `J09/J10/J11/J12` (`C2-2`); `J13` (Copilot untrusted fence) PASS (Batch 1); `J14` (`OD-04`); `J15` (`OD-10`).
