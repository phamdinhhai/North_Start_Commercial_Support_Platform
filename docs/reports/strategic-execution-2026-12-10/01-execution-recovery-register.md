# Strategic Execution 2026-12-10 — Execution Recovery Register

**Document ID:** `01-execution-recovery-register`  
**Prepared:** 2026-12-11  
**Purpose:** Preserve an auditable recovery boundary for the strategic execution candidate. This is a register, not an approval, release declaration, or live-pilot proof.

## 1. Authoritative snapshot

| Item | Evidence / status |
|---|---|
| Candidate repository | `D:\AI-for-Enterprise\ns-integrated-candidate` |
| Candidate branch | `candidate/strategic-epx-rcx-r1` |
| Candidate `HEAD` | `77e9a6e7645acb247cc9fbb846e28f395da90f36` (`fix(epx,rcx): trigger calm unavailable view in disabled dev mode, remove viewer revenue card, strip md trailing spaces`) |
| Candidate working tree | **WIP / uncommitted: 56 dirty paths** at inspection. No source or canonical path was changed by this recovery task. |
| Comparison anchor | `origin/main` at `be8000cbe14d6802e3ddee111ac5b0d7d8d73b93`; comparison anchor only, not a claim that candidate is releasable. |
| Isolated `a93ae09` | `a93ae097a5bb27908837e7efe00b8636b601faf0`, `fix(ecd-02): scope disabled provider activation`, branch `fix/ecd-02-scoped-live-activation`; registered in an isolated worktree. **Merge/rebase/integration status: UNKNOWN / BLOCKED pending owner verification.** |
| Runtime / live status | **UNKNOWN / BLOCKED.** Repository reads cannot establish running service, database state, credentials, provider reachability, pilot approval, or live verification. Existing registers explicitly state North Start `LIVE_VERIFIED = 0/17` until independently credentialed and verified. |

### Known commit chain and boundaries

The candidate history contains the recent strategic delivery chain `e12ac10` (EPX/RCX/CCX/P0 delivery), `e3fb5d4`, `452e6e0`, and `77e9a6e`. The isolated fix `a93ae09` is **not represented as an integrated commit in candidate `HEAD`** merely because its worktree exists. Treat it as a separate lane until a human owner records an integration commit and validation evidence. The earlier controlled-pilot baseline is `be8000c`; it is not evidence that the current dirty candidate or `a93ae09` is production-ready.

## 2. Dirty-tree reconciliation (preservation ledger)

The 56 paths are intentionally preserved as WIP and must not be discarded, reset, stashed, squashed, or selectively copied without the owning lane's approval.

- **50 tracked modifications:** integration connection guide; app shell/layout and design-system navigation/test; Ads pages/reporting; Education pipeline; integration connect wizard, steps, field input, guide drawer, integrations page, provider catalog, universal MCP panel, EPX eligibility/profiles/tests, MCP helper/tests; lead orders; governed MCP read; Google Ads/Pancake/POS/source-integration/universal MCP controllers; OAuth lifecycle E2E; ads protocol helpers/tests and connector registries/services; Google OAuth and service-account tests; integration eligibility; official MCP profiles; Pancake token/connector; provider-scoped activation; TikTok connector tests; universal remote MCP helpers/OAuth/service/tests; source-integration service.
- **6 untracked additions:** `docs/reports/strategic-execution-2026-12-10/05-marcom-os-absorption-register.md`, `06-provider-intelligence-and-currency-register.md`; Ads reporting helper/test; CRM `ProductCatalogPage.tsx`; EPX recommendation helper/test.

This grouped ledger is reconciled against the read-only `git status --short` count of 56. The exact machine-readable path list remains the candidate worktree's status output; this document does not claim that any dirty path is tested, reviewed, merged, or safe to delete.

## 3. Lane ownership and handoff

| Lane | Ownership boundary | Current evidence | Next owner action | Gate |
|---|---|---|---|---|
| **Lane 1 — MARCOM-ABSORB-CURRENCY (`ECD-04`, `ECD-05`, `ECD-19`)** | Provider contracts, currency/reporting truth, MarCom-OS absorption decisions. | Registers `05` and `06` are source/official-doc audited; candidate live verification remains `0/17`. | Integration owner must implement or explicitly defer each remediation; provider owner must independently test with North Start custody. | No donor live status, vault, customer data, or credentials may cross this boundary. |
| **Lane 2 — EPX / RCX** | EPX eligibility, provider connection UX, truthful unavailable/blocked states, RCX operator surfaces. | `e12ac10` and `77e9a6e`; loopback/regression evidence only. | UX/integration owner reconciles dirty changes, runs required tests, and records exact result. | Do not label synthetic/loopback evidence as live. |
| **Lane 3 — CCX / MarCom absorption** | Product/catalog and commercial-context research absorption. | `04-ccx-domain-rfc.md` and untracked `ProductCatalogPage.tsx` indicate WIP scope. | CCX owner decides additive vs owner-gated semantic changes; preserve canonical boundaries. | No canonical semantic mutation or open-decision resolution. |
| **Lane 4 — P0 repair / integrity rehearsal** | Duplicate work-item dry-run and governed repair evidence. | `01-p0-integrity-and-repair-rehearsal.md` says dry-run/read-only and OD-03 is required before apply. | Ops/data owner preserves dry-run fingerprint and obtains explicit authorization before any apply. | No mutation against `north_start_op` from this task. |
| **ECD-02 isolated lane (`a93ae09`)** | Disabled-provider activation scope fix. | Commit exists in separate worktree; candidate integration is not established. | Owner reports clean status, review, cherry-pick/merge decision, and targeted tests. | Treat as isolated WIP; no implicit promotion. |

Owners here are **lane roles**, not invented individual assignees. Assignment identity, pilot permission, and transition authority remain owner-controlled/open where not evidenced.

## 4. Preservation and non-escalation rules

1. Preserve candidate `77e9a6e` and all 56 dirty paths as an explicit WIP snapshot. Do not overwrite, reset, clean, or rebase the candidate to make this register fit.
2. Preserve `a93ae09` as a separate isolated status until its owner proves ancestry, clean/dirty state, review result, and tests. Do not infer merge status from a branch/worktree listing.
3. Do not modify `docs/canonical/**`, source code, migrations, credentials, vaults, database volumes, or runtime configuration. This task creates this report only.
4. Keep raw/immutable evidence and provenance. Do not fabricate provider rows, currencies, attribution, live accounts, successful OAuth, or runtime health. `UNKNOWN` is a valid surfaced result.
5. Keep AI draft-only and commercial actions governed. No autonomous activation, mutation, repair apply, credential entry, or provider write is authorized by this register.
6. Donor MarCom-OS evidence is reference/absorption evidence only. Never copy secrets, vaults, customer data, or donor `LIVE_VERIFIED` claims into North Start.
7. Open decisions and frozen invariants remain unchanged. This register does not decide CE-1, CE-2, MM-1, ID-1, ID-2, PM-1, or LG-1.

## 5. Exact evidence boundary

**Read-only repository evidence supports:** candidate branch/commit identity; the count and categories of dirty paths; commit subjects/statistics; existence of the isolated `a93ae09` worktree/branch; the scope and evidence-class statements already present in registers `01`–`06`.

**This task does not establish:** clean working trees for other worktrees; whether `a93ae09` has been cherry-picked or merged; CI or local test/build success; running process health; PostgreSQL contents or migration state; credentials; provider endpoint reachability; OAuth completion; live Ads/Pancake/TikTok/Google data; pilot authorization; production readiness; or business outcomes. These are **UNKNOWN / BLOCKED** until independently evidenced by the responsible lane owner using approved, read-only or explicitly authorized procedures.

**Evidence class:** repository/source-audited recovery register only. The timestamp is preparation time, not a runtime observation time.
