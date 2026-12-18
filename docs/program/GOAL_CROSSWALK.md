# North Start — Authoritative Goal Crosswalk (W00-02)

> Single crosswalk proving zero dropped scope across all historical goals (`G01–G16`), Extended North Star, PDX, AI Excellence, Finance W2 (`OD-07-W2`), Fulfillment W3 (`OD-08`), GR02/GR03 findings, and all **30 data streams + 2 avatar enrichment tracks** mapped into `docs/program/TASK_REGISTER.json`.

## 1. Master Programs & Historical Goals (`G01–G16`, Extended North Star, PDX, AI, W2/W3)

| Origin Program / Goal | Scope Summary | Mapped Task IDs in `TASK_REGISTER.json` | Owner Gates / Disposition |
|---|---|---|---|
| **Baseline & Consolidation** (Single-Owner Order, GR02/GR03) | Single candidate branch, zero competing branches, clean tree, worktree housekeeping | `W00-01`, `W00-02`, `W00-03`, `W00-04` | `O-CLEANUP` (`W00-04` nonblocking) |
| **G01 / P02 Foundation** (Adaptive Acquisition, Contracts, Custody, Privacy, Coverage, Gap Repair, Import/Export) | Pinned OpenAPI/Meta/TikTok contracts, unified credential broker, immutable grants, durable leasing/checkpointing, canonical receipts, recursive PII privacy, dynamic coverage, executable gap repair, canonical CSV/JSON reconciliation | `W01-01` .. `W01-09` | `O-CRED`, `O-PAN`, `O-META`, `O-TIK`, `O-SYNC` |
| **G02–G04 / P02 Pancake Native & POS** (14 streams + 2 avatar tracks + calibration + context + webhook) | Pages, Durable Customer Directory, Conversations, Native History (`current_count` calibration + continuity), Media, Tags, Staff, Page/Tag Stats, Customer Notes, Posts & Comment Records, Call Log Metadata (`sip_call_logs`), Staff Performance, Ad Referrals, POS Orders/Returns, POS Catalog/SKU, Legacy CRM Import, Page/Customer Avatars, Full `MessagesResponse`, Durable Webhook + Catch-up | `W02-01` .. `W02-21` | `O-PAN`, `O-MEDIA`, `O-SYNC`, `O-EXTRA` |
| **G05 / P02 Meta Ads Native** (8 streams + sync/async/reconciliation) | Ad Accounts, Campaigns, Ad Sets, Ads, Ad Creatives/Thumbnails, Daily/Breakdown Insights, Leadgen Forms (page-gated), Async Insights Reports, Continuous Updates & CSV Reconciliation | `W03-01` .. `W03-09` | `O-META`, `O-MEDIA`, `O-EXTRA`, `O-SYNC` |
| **G06 / P02 TikTok Ads Native** (8 streams + async + v1.3/v2.0/families) | Advertisers, Campaigns, Ad Groups, Ads, Creatives/Thumbnails, Reporting Insights, Instant Form Leads (POST task-gated), Bulk Async Reporting, Continuous Updates & CSV Reconciliation, Standard/Smart+/Spark/GMV Max & Reporting Subscription | `W04-01` .. `W04-10` | `O-TIK`, `O-MEDIA`, `O-EXTRA`, `O-SYNC` |
| **G07–G08 / P03 Commercial Data Integrity & Identity** (I-01..I-12, OD-03, Attribution) | Canonical native identity, Mandatory commercial intake boundary (0 Leads for support/zero-msg), Cross-route chronology & revisions, Read-only OD-03 historical impact & proposal, Reversible repair rehearsal & effective projections, Exact-decimal attribution & revenue conservation, Commercial metric consistency, Identity quality monitoring | `W05-01` .. `W05-08` | `O-REPAIR` (`OD-03` HOLD) |
| **G09 / PDX Product Design Excellence** | Shared Design System & IA, Inbox conversation/history, Inbox media & Customer 360, Marketing Performance Explorer, Creative & Acquisition Intelligence, Integration Center operator workflow, Manager Cockpit & Executive Reporting, Embedded AI interaction patterns | `W06-01` .. `W06-08` | None for engineering; `O-PROMOTE` for `:3000` |
| **G10–G11 / AI Excellence & Core Brain** (H1–H3, OD-06) | Multi-provider gateway & catalog, Model Management & credential custody, Durable Core Brain & typed tools, Governed Knowledge & semantic RAG (E5 + mMARCO verified + explicit fallback test), Durable memory & Universal Copilot, Independent AI evaluation & regression closure, OD-06 hosted qualification readiness | `W07-01` .. `W07-07` | `O-CRED`, `O-AI` (`OD-06` HOLD) |
| **G12–G13 / Workforce Agents & Governed Automation** | Durable shared Workforce runtime, Customer & Sales agents (`AG04`/`AG06`), Marketing Intelligence agent, Manager & Knowledge agents (`AG03`/`AG09`), Natural-language automation builder, Approval Inbox & governed action dispatch | `W08-01` .. `W08-06` | `O-ACTIONS` |
| **G14–G15 / Commercial Core, Finance W2, Fulfillment W3, Golden Journeys & Extended North Star** | Commercial domain & role lifecycle (General Sales + Education/Telesales), Finance W2 (`OD-07-W2`) engineering & synthetic rehearsal, Fulfillment W3 (`OD-08`) engineering & synthetic rehearsal, Golden Journey A (Marketing -> Revenue), Golden Journey B (Customer Lifecycle), Golden Journey C (Manager Operations), Customer Success / Retention / remaining Extended North Star outcomes | `W09-01` .. `W09-07` | `O-FIN`, `O-FUL`, `O-PILOT` |
| **G16 / QA, Security, Performance, Readiness & Final Exit** | Independent security & privacy verification, Reliability/backup/restore/upgrade rehearsal, Performance & realistic workload acceptance, Full composed browser & role regression (4 viewports), Owner packet consolidation & qualification tooling, Single candidate final engineering exit dossier | `W10-01` .. `W10-06` | `O-MAIN`, `O-PROMOTE`, `O-PILOT`, `O-PROD` |

## 2. Complete 30 Data Streams + 2 Avatar Tracks Crosswalk

| # | Stream / Track ID | Provider | Task ID |
|---|---|---|---|
| 1 | `pancake.pages` | Pancake | `W02-01` |
| 2 | `pancake.customer_profiles` | Pancake | `W02-02` |
| 3 | `pancake.conversations` | Pancake | `W02-03` |
| 4 | `pancake.messages` | Pancake | `W02-04` |
| 5 | `pancake.media_attachments` | Pancake | `W02-05` |
| 6 | `pancake.tags` | Pancake | `W02-06` |
| 7 | `pancake.staff_users` | Pancake | `W02-07` |
| 8 | `pancake.statistics` | Pancake | `W02-08` |
| 9 | `pancake.customer_notes` | Pancake | `W02-09` |
| 10 | `pancake.posts_and_comments` | Pancake | `W02-10` |
| 11 | `pancake.call_logs` | Pancake | `W02-11` |
| 12 | `pancake.staff_performance` | Pancake | `W02-12` |
| 13 | `pancake.ad_referrals` | Pancake | `W02-13` |
| 14 | `pancake.pos_orders` | Pancake POS | `W02-14` |
| 15 | `pancake.pos_catalog` | Pancake POS | `W02-15` |
| 16 | `pancake.crm_customers_legacy` | Pancake CRM | `W02-16` |
| 17 | `meta.ad_accounts` | Meta Ads | `W03-01` |
| 18 | `meta.campaigns` | Meta Ads | `W03-02` |
| 19 | `meta.ad_sets` | Meta Ads | `W03-03` |
| 20 | `meta.ads` | Meta Ads | `W03-04` |
| 21 | `meta.ad_creatives` | Meta Ads | `W03-05` |
| 22 | `meta.insights` | Meta Ads | `W03-06` |
| 23 | `meta.leadgen_forms` | Meta Ads | `W03-07` |
| 24 | `tiktok.advertisers` | TikTok Ads | `W04-01` |
| 25 | `tiktok.campaigns` | TikTok Ads | `W04-02` |
| 26 | `tiktok.ad_groups` | TikTok Ads | `W04-03` |
| 27 | `tiktok.ads` | TikTok Ads | `W04-04` |
| 28 | `tiktok.ad_creatives` | TikTok Ads | `W04-05` |
| 29 | `tiktok.insights` | TikTok Ads | `W04-06` |
| 30 | `tiktok.lead_forms` | TikTok Ads | `W04-07` |
| A1 | `pancake.page_avatars` (Avatar Track 1) | Pancake | `W02-18` |
| A2 | `pancake.customer_avatars` (Avatar Track 2) | Pancake | `W02-19` |

## 3. Preserved Canonical Invariants & Frozen Thresholds

- All 12 frozen invariants `I-01`..`I-12` (`docs/canonical/DOMAIN_INVARIANTS.md`) and 7 open decisions (`CE-1`, `CE-2`, `MM-1`, `ID-1`, `ID-2`, `PM-1`, `LG-1`) remain untouched.
- Quality floors preserved: files `< 500` lines, backend line coverage `>= 80%`, `100%` security-critical assertions, Hosted CI 4/4 `SUCCESS`, clean-tree 4-viewport browser acceptance, zero silent semantic fallback, zero self-certified QA.
- All 17 Owner Gates in `OWNER_DECISION_QUEUE.json` remain `HOLD` unless explicitly approved in writing by the Owner.
