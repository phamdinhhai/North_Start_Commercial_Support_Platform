# 11 — Rebaselined Backlog, Delivery Roadmap, Batch 1 Packets & Owner Decision Board

- **Superseding Execution Structure:** Replaces ad-hoc `R4.1–R4.4` checkpoints with 5 dependency-ordered Delivery Trains (**Trains A–E**).

---

## 1. Rebaselined Delivery Roadmap (Trains A–E)

| Train | Scope & Objective | Exit Gate | Dependency / Auth |
|---|---|---|---|
| **Train A — Integrity, Backup, Security & Capacity Foundation** | **Batch 1 (NOW):** `GR02-D-01` (D1 PG `061` + store + PG test), `GR02-E-01` (TikTok MCP official allowlist), `GR02-E-02` (Pancake fallback gate), `GR02-F-03`/`C-01` (Catalog/Price History API+UI), `GR02-G-01` (Copilot untrusted fence), `GR02-H-03` (`RESTORE_TABLES` full `1..61`). **Batch 2:** `GR02-F-01` (`062` PG attribution `revision_seq`), `GR02-H-04` (`045/049/051/052/053` triggers/FKs), `ci.yml` `test:backup`, `GR02-H-06` export completeness, `GR02-A-01` `/v1/operator` removal/CSP, `GR02-G-02` durable AI budget ledger. | **G0 + G1 PASS** | Engineering authority (no `north_start_op` mutation) |
| **Train B — Native CRM Pilot Excellence (`RCX`)** | `GR02-B-01` (Attention SLA in `pilot`), `GR02-B-02` (phone/email + Vietnamese search), `GR02-H-05` (Sales RBAC-before-pagination + N+1), `GR02-F-02` (Price History PG tests + `revision_no`), `GR02-F-05` (multi-currency / `seed-education` guard / `verifiedRevenue`), 7-persona + 5-viewport Playwright suite. | **G2 PASS → `PILOT-02` (`G9`)** | Independent of external providers; `OD-02/03/10` for live business cohort |
| **Train C — EPX/ECDOE Per-Provider Live Closure** | Wire Durable OAuth D2–D4 + `activatePendingGrant` lock; fix `GR02-E-03` (Pancake `current_count` + allowlist bounds), `GR02-E-04/05` (Meta/TikTok OAuth `bindReportingAccount` + Lead Ads token kind), `GR02-E-06/07` (Google `developerToken` + managed MCP sidecar), `GR02-D-02/03` (checkpoint leases + `syncWindowDays`). Execute **Pancake-first G4**, then **Meta MCP G4**, then **TikTok/Google G4**. | **G3 → G4 → G5 (per provider)** | `OD-04` row-by-row approval |
| **Train D — Commercial Core Expansion (`CCX` W1–W4)** | Post-ratification vertical slices: W1 (Line-Item Orders, Direct Customer Order without fake Lead, Optional Quote) → W2 (Receivables, Allocations, Finance SoD) → W3 (Goods/Service Fulfillment, optional basic stock) → W4 (Contracts & Customer Success). | **G6 → G7** | **`OD-01`, `OD-07`, `OD-08`** |
| **Train E — AI Live Qualification & Production Hardening** | 20-case Vietnamese benchmark (`AI-03`), supported healthy Keycloak, TLS/DNS, KMS/rotation, off-host WAL/DR, durable `preMembership` sessions, security/load/pentest sign-off. | **G8 → G10** | **`OD-06`, `OD-09`** |

---

## 2. Batch 1 Executable Task Packets (Executing Immediately in Phase E)

All 6 packets execute on `candidate/gr02-remediation-batch1` (Commit 2), respecting `< 500` lines/file, zero `docs/canonical/**` edits, zero `north_start_op` mutations, and full 4/4 Hosted CI verification:

1. **Packet B1-01 (`GR02-D-01` / `GR02-H-01`):** Additive migration `061_oauth_exchanged_grant_hardening.up.sql`/`.down.sql` (`status DEFAULT 'pending'`, `ciphertext DROP NOT NULL`, `REFERENCES workspace(id)`); fix `PgExchangedOAuthGrantStore` (`create`, `updateDiscovery` `FOR UPDATE` + `key_id`, `finalize` scrub, `public()` omit `claimToken`); add real PG16 `pg-exchanged-oauth-grant.store.integration.spec.ts` registered in `ci-integration.mjs` (`85` suites); update `migrator.spec.ts` & `health.controller.spec.ts`.
2. **Packet B1-02 (`GR02-E-02`):** Tighten `source-integration.service.ts` retained-history fallback to require `!ctx.isDemo`, `identityMode ∈ {oidc-live, oidc-local-idp}`, non-synthetic workspace/flag, and `connector_credential` join in `pg-source-integration.store.ts`, with unit/regression tests.
3. **Packet B1-03 (`GR02-E-01` / `GR02-H-02`):** Rewrite `tiktok-ads-mcp-report.ts` to call official allowlisted `'report_integrated_get'`, resolve advertiser currency/timezone via allowlisted `'advertiser_info_get'` when discovery metadata is empty, parse `content[0].text` via `extractMcpResultPayload`/`parseMaybeJson`, fail closed on `isError: true`, paginate via TikTok `page`/`data.page_info.total_page`, normalize `"YYYY-MM-DD 00:00:00"` dates, and assert tool names against real `OFFICIAL_MCP_PROFILES['tiktok-ads-mcp']` in `tiktok-ads-mcp-report.spec.ts`.
4. **Packet B1-04 (`GR02-F-03` + `GR02-C-01`):** Add `assertUuid(productId, 'productId')` in `native-crm.service.ts:146`; fix `ProductCatalogPage.tsx` (`formatMoneyMinor` instead of raw `priceMinor`, clear `history`/`historyName` on `generation` change, request epoch fencing + `encodeURIComponent`, `"Xóa bộ lọc"` resets `statusFilter('all')`) + tests.
5. **Packet B1-05 (`GR02-G-01`):** Move raw `source_receipt` utterances inside `fenceUntrustedContext()` in `http-model-provider.ts` + regression test verifying customer utterance never appears in `AUTHORIZED_EVIDENCE`.
6. **Packet B1-06 (`GR02-H-03`):** Add all missing tables (including `001..029`, `crm_product_price_revision`, `oauth_exchanged_grant`) to `RESTORE_TABLES` in `restore-rehearsal.mjs` and update `restore-rehearsal.test.mjs` to check `extractCreatedTables(1, 61)`, verified via `npm run test:backup`.

---

## 3. Consolidated Owner Decision Board (`OD-CAP-01`, `OD-01 .. OD-10`)

| Decision ID | Priority | Exact Action Requested & Scope | Recommended Option | Consequence of Delay | Rollback / Stop Guard |
|---|---|---|---|---|---|
| **`OD-CAP-01` (NEW — URGENT)** | **P0 NOW** | Authorize safe disk reclaim on `C:` (`2.75 GiB` free): clean regenerable `npm-cache`/`Temp`, prune unused Docker images/build-cache + WSL2 VHDX compact (strictly preserving `ns-op-*`, `postmill-*`, `marcom-*`, `supabase_*_adport`), and review/prune obsolete clean worktrees in `North_Start_Commercial_Support_Platform\.claude\worktrees` (`10.86 GiB`). | **APPROVE** staged reclaim (npm/Temp → Docker unused+compact → verified worktree prune) | Imminent Docker/PG crash on Owner host; blocks safe runtime rebuild | Mandatory DB backup before stopping Docker; never touch protected volumes |
| **`OD-02` Release Convergence** | **P0 NEXT** | After `candidate/gr02-remediation-batch1` passes 4/4 Hosted CI, authorize opening & merging a finite Superseding PR to `main`, closing stale Draft PR #8 (CP-01) and PR #2, and rebuilding local `:3000` runtime (after `OD-CAP-01` + DB backup). | **APPROVE** finite Superseding PR post-Batch-1 green CI | Live `:3000` remains stuck on R3.1 (`b110d40`) with known bugs; branch drift grows | Keep `main` tag + pre-upgrade `north_start_op` dump + R3.1 build rollback |
| **`OD-03` Historical Duplicate Repair** | **P0 NEXT** | Authorize append-audited cancellation of `1,249` excess duplicate WorkItems in `acceptance-general-9d39aa63` matching verified fingerprint `80994713...01` (retaining `3` canonical + `12` legitimate, zero `DELETE`). | **APPROVE** after fresh backup & worker pause | Acceptance Manager/Overview counts remain distorted by 1,249 stale items | Full pg_dump restore + append-only cancellation audit |
| **`OD-04` Scoped Live Provider Pilot** | **P0 (Row-by-Row)** | Authorize read-only live pilot credentials/scope independently per provider: **Row 1: Pancake Chat REST** (1 test Page, read-only), **Row 2: Meta Ads MCP** (1 test Ad Account), **Row 3: TikTok Ads MCP**, **Row 4: Google Ads MCP**. | **APPROVE Row 1 (Pancake) first** after Batch 2 `GR02-E-03` fix, then Row 2 (Meta) | Live verification stays `0/17` indefinitely | Immediate token revoke + scoped allowlist disable + zero outbound writes |
| **`OD-05` Workspace Policies** | **P1** | Confirm existing scoped `600/900s` policy on `acceptance-general-9d39aa63`; authorize any expansion to additional pilot workspaces only after `GR02-B-01` fix. | **RETAIN** scoped approval; expand only per named workspace | SLA remains limited to 1 acceptance workspace | Per-workspace feature flag disable |
| **`OD-01` + `OD-07` CCX W1–W2 Semantics** | **P1** | Ratify canonical scope delta for Direct Customer Order (without fake Lead), Line-Item Orders, Optional Quotes (W1), and Receivables/Allocations/Finance SoD (W2). | **APPROVE W1 scope** so Train D can proceed post-Batch-2 | Commercial Core stays at gross Lead-only orders (~15% of W1) | Additive migrations only; backward-compatible gross legacy orders |
| **`OD-06` External LLM** | **P2 (HOLD)** | Keep `MODEL_PROVIDER_MODE=disabled` until `GR02-G-02` durable budget ledger + pinned model contract + 20-case Vietnamese benchmark are approved. | **HOLD DISABLED** | Zero business impact (CRM/EPX do not require paid LLM) | Kill switch + zero external egress |
| **`OD-08` Fulfillment & Basic Stock** | **P2 (HOLD)** | Defer W3 implementation until W1–W2 are accepted and real goods/service pilot demand is confirmed. | **DEFER until W1/W2** | Avoids premature ERP/WMS complexity | Demand-led gating |
| **`OD-10` Native CRM Business Cohort** | **P1** | Nominate representative real-user pilot cohort (roles, workspace, 5-day observation window) for Train B (`PILOT-02`, independent of external providers). | **SELECT COHORT** ahead of Batch 2 exit | Cannot measure real business adoption (`G9`) | Keep fixture workspaces strictly segregated |
| **`OD-09` Production Release** | **P3 (NO-GO)** | Maintain strict Production **NO-GO** until `G10` (TLS, KMS, WAL/DR, healthy Keycloak, durable grants/sessions, pentest). | **MAINTAIN NO-GO** | Prevents premature operational/security exposure | Explicit Owner gate |

---

## 4. Proposed Playbook v1.1 Amendment Delta (`PROPOSED` — Requires Owner Ratification)

1. **Formalize Dual-Track Trains (`Train B Native CRM Pilot` decoupled from `Train C Live Providers`)** so `PILOT-02` (`G2/G9`) is never stalled by `G4` external app reviews.
2. **Add Mandatory `G1-CI` Gate Criteria:** Every migration requires registered PG16 integration tests + `RESTORE_TABLES` coverage + `npm run test:backup` in `.github/workflows/ci.yml`.
3. **Add `OD-CAP-01` Local Host Capacity Gate** (`>= 15 GiB` free on `C:` & `D:`) as a mandatory `G0` preflight prior to local runtime rebuilds or Docker DB restores.
4. **Retire `R4.x` Checkpoint Naming** in favor of canonical `Trains A–E` and `CCX Waves W0–W5`.
