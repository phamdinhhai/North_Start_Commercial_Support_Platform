# External Platform resource manifest

Wave starting from `8e7ce37` on Windows, 02/12/2026. This register covers the 25 confirmed External-owned sibling checkouts inventoried at startup. The two nested External-named checkouts and other repository worktrees remain outside that count. Ownership of the nested assets was unconfirmed.

Worktree paths in the table are relative to `D:/AI-for-Enterprise`. Sizes are approximate MiB of regular files observed before cleanup, including dependency files. Some checkouts used junctions, so size totals do not represent exclusive storage. Historical rows list the last known worktree HEAD and its surviving branch. Asterisk marks this wave's reused checkouts.

| Path | Package and owner | Base or shared ancestor | Last HEAD and branch | MiB | Disposition |
| --- | --- | --- | --- | ---: | --- |
| `ns-ep-1202`* | Cumulative integration, External Lead | `8e7ce37` | `8fd8e30` runtime, `candidate/core-external-interaction-20261202` | 580 | HANDOFF_PENDING. Retain one complete product/frontend installation, builds, fixture outputs and active handoff. |
| `ns-ep-archive3` | Attention restore, External archive agent | `0e68182` | `fb39ce8`, `feat/external-archive-attention` | 344 | RETIRED. Build and dependency cache dropped. Verified branch and integrated archive evidence retained. |
| `ns-ep-commerce4` | POS variations, External provider agent | `0cae53c` | `025a976`, `feat/external-pos-products4` | 564 | RETIRED. Build and dependencies reproducible from retained lockfiles and refs. |
| `ns-ep-custodyarchive4` | Credential restore, External archive agent | `0cae53c` | `f844a99`, `feat/ext-custody-archive-wave4` | 344 | RETIRED. Versioned fixture and integrated archive result preserved. |
| `ns-ep-governed3` | Governed recovery, External sync agent | `0e68182` | `29eb4a6`, `feat/external-governed-intake-recovery` | 337 | RETIRED. Ref, handoff and installed test evidence already carried into integration. |
| `ns-ep-leads4`* | Lead discovery, discovery agent | `8e7ce37` | `6dd43f7`, `feat/external-form-discovery5` | 337 | RETIRED. Prior recovery branch `838a42a` retained. Both commits integrated, dependency junction unlinked, owned DB dropped. |
| `ns-ep-managedmeta4` | Messenger custody, External messaging agent | `0cae53c` | `c257f42`, `feat/ext-managed-meta-wave4` | 337 | RETIRED. Package and PostgreSQL evidence carried into candidate. |
| `ns-ep-message3` | Meta form discovery, External provider agent | `0e68182` | `ac68842`, `feat/external-meta-lead-forms` | 542 | RETIRED. Generated artifacts only, branch and integrated Chromium evidence retained. |
| `ns-ep-messaging4`* | Inbound Pancake, inbound agent | `8e7ce37` | `9171805`, `feat/external-pancake-inbound5` | 564 | RETIRED. Prior Messenger branch `c0368ab` retained. Dependency junctions unlinked and owned DB dropped. |
| `ns-ep-ops3` | TikTok inventory, External provider agent | `0e68182` | `117e6eb`, `feat/external-tiktok-inventory-runtime` | 543 | RETIRED. Both implementation and Chromium harness available in Git. |
| `ns-ep-schedule4` | Scheduled worker, External sync agent | `0cae53c` | `1c4f644`, `feat/external-scheduled-acquisition4` | 344 | RETIRED. Runner and tests survive in Git. A temporary process harness was not separately copied before retiring the checkout. Prior recorded process evidence survives in the handoff. |
| `ns-ep-sync3` | Pancake history acquisition, External sync agent | `0e68182` | `e50e913`, `feat/external-pancake-provider-cursor` | 337 | RETIRED. Only dependencies locally, versioned test proof retained. |
| `ns-ext-action` | Simulated action revocation, External actions agent | `e62a295` | `4b9b6c7`, `feat/external-governed-revocation` | 307 | RETIRED. Branch and integrated test retained. |
| `ns-ext-google-groups` | Google Ads ad groups, External provider agent | `e62a295` | `ae6b2c7`, `feat/external-google-ad-groups` | 313 | RETIRED. Adapter, provenance and logs available through existing candidate handoff. |
| `ns-ext-oauth` | Initial OAuth lifecycle, External auth agent | `e62a295` | `b10460e`, `feat/external-oauth-lifecycle-20261202` | 313 | RETIRED. Branch and earlier acceptance survive. |
| `ns-ext-oauth-refresh` | Credential refresh, External auth agent | `b10460e` | `b10460e`, `feat/external-oauth-refresh` | 306 | RETAINED. Five dirty source files. Preserve entire checkout pending explicit patch disposition. |
| `ns-ext-sync` | Offline incremental sync, External sync agent | `e62a295` | `8e72f32`, `feat/external-incremental-sync` | 306 | RETIRED. Versioned handoff and fixture retained. |
| `ns-ext-tk-ops` | TikTok operations, External provider agent | `e62a295` | `7e606ac`, `feat/external-tiktok-operations` | 321 | RETAINED. Inspect ignored Companion profile and test results for unique evidence before retirement. |
| `ns-external-cross-spawn-20261201` | Dependency fix, External dependency owner | `8b0d1d7` | `e62a295`, `fix/external-cross-spawn-dev` | 305 | RETIRED. Remediation ref remains reachable and integrated. |
| `ns-external-google-20261201` | Google Ads adoption, External provider agent | `74e74db` | `44f50f6`, `feat/external-google-ads` | 312 | RETIRED. Clean generated outputs and dependencies only. |
| `ns-external-governed-20261201` | Governed proposal, External actions agent | `74e74db` | `5745c33`, `feat/external-governed-proposal` | 251 | RETIRED. Versioned handoff retained. |
| `ns-external-operations-20261201` | Integrations UI, External operations agent | `74e74db` | `6b57ff8`, `feat/external-integration-operations` | 223 | RETIRED. Frontend source and contracts remain on the branch. |
| `ns-external-pancake-20261201` | Pancake POS, External provider agent | `74e74db` | `9d32c2d`, `feat/external-pancake-pos` | 257 | RETIRED. Adapter and licensing assets retained in Git. |
| `ns-external-tiktok-20261201` | Meta lead runtime, External provider agent | `74e74db` | `d5f61ad`, `feat/external-meta-lead-ads-runtime` | 259 | RETAINED. Inspect ignored Companion smoke artifacts before retirement. |
| `ns-external-zalo-20261201` | Zalo OA, External provider agent | `74e74db` | `cc26dd6`, `feat/external-zalo-oa` | 257 | RETIRED. Scope and provenance survive in retained refs. |

The two nested checkouts under `.claude/worktrees/external-platform-baseline` and its nested `meta-proposal-wiring` checkout remain UNKNOWN_OWNER for resource disposal. Main, Core, release and other unclassified worktrees were preserved. The worktree prune dry-run returned no candidates. No global Git or Docker cleanup ran. Docker Linux engine was unavailable, so container or volume inventory could not be confirmed.

The earlier non-forced retirement exposed shared Windows dependency junctions. The root dependency contents became unavailable during cleanup. Reinstalled the two root lockfile trees once from the same pins. The final two reused checkouts had their junctions removed without traversal before non-forced retirement, and both root dependency entry points were verified afterward. No new worktree or donor clone was created. Existing ChatbotX research caches `ns-research-chatbotx-sashi` and `ns-research-chatbotx-sashi-phase2` were preserved without assuming asset ownership. PostgreSQL 16.16 binaries, prior runtime logs and MV3 evidence remain in `ns-ep-pg16-1202`. A bounded npm cache and test temp root on D keep new verification writes off the pressured C drive.


## End-of-wave reconciliation

| Resource | Before | After | Delta |
| --- | --- | --- | --- |
| Disk free | C 7.19 GiB, D 9.57 GiB | C 1.26 GiB, D 14.32 GiB | C −5.93 GiB, D +4.75 GiB |
| External-owned worktrees | 25 confirmed siblings | 4 | −21 |
| Active execution worktrees | No startup count captured | 0 | Reused 3 during the wave, then closed execution |
| Retained worktrees | No startup retention count captured | 4 physically retained | 1 HANDOFF_PENDING and 3 RETAINED |
| Disposable test clusters | No startup count captured | 0 wave-owned clusters running | Stopped 1 cluster and retained its data directory |
| Owned background processes | No startup count captured | 0 matching wave runtime processes | Browser and worker harnesses exited and PostgreSQL stopped |

Free RAM was 2.35 GiB of 15.73 GiB at the start and 2.42 GiB at closeout. Whole repository worktree count fell from 114 to 93. Created no worktrees, reused 3 and retired 21. The integration worktree remains the available execution environment after handoff. The three retained checkouts carry dirty source or unresolved Companion evidence. The table above records every retirement and retention, including the two ownership-unconfirmed nested worktrees outside the External-owned denominator.

Verified that `qa_interaction_wave5`, `qa_browser_interaction5`, `qa_pancake_inbound5` and `qa_form_discovery_leads` were absent before shutdown. No per-suite CI databases remained. The PG16 fixture cluster on port 55445 stopped, and its PID file and listener were gone. No listeners remained on ports 3440, 3441 or 5174 for the Nest, OIDC and Vite fixtures. Process inspection found zero Node, PostgreSQL or Chromium processes matching the wave paths or fixture names. Retained the reusable PostgreSQL distribution, cluster directory, browser evidence, npm cache and verification logs on D.

The execution tool blocked recursive cleanup of seven disposable unit fixture directories inside the wave temp root. They remain in place with unclassified browser temp files. No donor assets were removed. Retain the current npm and browser caches and reuse the existing verified toolchain. The next wave budget is one heavyweight integration checkout on D, serial database and browser lanes, and no new heavyweight allocation while C is below 10 GiB or a target drive lacks headroom. Remeasure before large writes. Unresolved ownership and protected worktrees remain cleanup boundaries.

## NS-WP-00 managed acquisition verification

These measurements bracket the resumed verification and handoff. The wider wave reused the same checkout and installed no dependencies.

| Resource | Before | After | Delta |
| --- | --- | --- | --- |
| Disk free | C 7.42 GiB, D 14.32 GiB | C 7.43 GiB, D 14.02 GiB | C +0.01 GiB, D −0.30 GiB |
| Available RAM | 4.70 GiB | 4.90 GiB | +0.20 GiB |
| External-owned worktrees | 4 of 93 total | 4 of 93 total | 0 |
| Active execution worktrees | 1 | 0 | 1 handed off |
| Retained worktrees | 3 in RETAINED | 3 RETAINED plus 1 HANDOFF_PENDING | No physical retirement |
| Disposable test clusters running | 0 | 0 | Reused and stopped one retained PG16.16 cluster |
| Owned background processes detected | 0 | 0 | Both exact Node workers exited. PostgreSQL PID file and port 55445 listener cleared. |

`ns-ep-1202` is HANDOFF_PENDING on `candidate/external-managed-acquisition-20261202`, External Lead, base `08cf535`, runtime `d53595c`. Both existing dependency trees are ordinary directories at their roots. Build output and exact logs are retained. The untracked Core audit text remains ownership-unconfirmed and outside the External commits. `ns-ext-oauth-refresh` still has five tracked status entries. `ns-ext-tk-ops` and `ns-external-tiktok-20261201` have clean tracked/untracked status and remain RETAINED for ignored Companion evidence. No prunable entries were reported. No new worktree, donor clone, npm installation or retirements.

Seven isolated `qa_ext15_*` databases and one `qa_pancake_schedule_*` database were dropped and verified absent. Early diagnostics used the pre-existing `north_start_ci` database on the retained External fixture cluster and left synthetic test rows there. Its prior state was unclassified, so the database was preserved. Evidence for the final runtime comes from freshly created isolated databases. Other existing databases and cached evidence remain retained. Reused the pinned PG server/client tools and D temp root. The before/after drive measurements capture host-wide free space. The observed D change was not attributed by process.

Next budget is one existing heavyweight checkout, one sequential Core/External heavy lane, and no heavyweight allocation while C remains below 10 GiB. Keep reusable donor research caches and unresolved Companion artifacts. [Exact-SHA handoff](external-managed-acquisition-handoff.md)


## NS-WP-00 message pack

Reused `ns-ep-1202` for `candidate/external-message-pack-20261202`. The cumulative `2007581` ref stays available for Core review. Inventory remains 93 worktrees, including four confirmed External-owned checkouts. No additions or retirements. No donor clone or dependency installation. `qa_pancake_message_pack` was dropped and its absence verified. The retained PG16 cluster was stopped and its PID file cleared. [Before and after measurements](external-ns-wp11-message-pack-handoff.md)

## NS-WP-03/11 and channel-pack verification

| Resource | Before | After | Delta |
| --- | --- | --- | --- |
| Disk free | C 10.55 GiB, D 14.02 GiB | C 10.54 GiB, D 13.94 GiB | C −0.01 GiB, D −0.08 GiB |
| Available RAM | 4.23 GiB | 4.16 GiB | −0.07 GiB |
| External-owned worktrees | 4 of 93 | 4 of 93 | 0 |
| Active execution worktrees | 1 | 0 | 1 handed off |
| Retained worktrees | 3 RETAINED and 1 in use | 3 RETAINED and 1 HANDOFF_PENDING | No retirements |
| Disposable test databases | 0 | 0 | 11 generated databases across diagnostics and final checks. Five belong to the exact runtime run. |
| Owned background processes | 0 | 0 | Verification workers, Nest and loopback providers exited. PostgreSQL was stopped. |

Reused `ns-ep-1202` with its existing dependencies. Stable integration branch `candidate/external-managed-acquisition-20261202` remains at `04863b1`. `candidate/external-channel-packs-20261202` is HANDOFF_PENDING with runtime `9e8a326`. Dirty OAuth, both Companion worktrees, unique evidence and untracked Core audit text remain preserved. Read-only sub-agents used the existing checkout and ended without owning any runtimes or worktrees. The dry-run prune listed no entries. No new worktree, donor clone, heavyweight dependency tree or database distribution was added.

The runner used the authorized local maintenance connection and disposed only its generated databases. Direct `north_start_ci` use was rejected before connection. The pre-existing database and its earlier synthetic rows were outside the run. The generated-database catalog check returned zero, the PID file was absent and port 55445 had zero listeners. Exact logs and the reusable runner remain available. Continue with a single controlled heavy lane and retire only after evidence and ownership are established. [Channel handoff and verification](external-channel-packs-handoff.md)

## NS-WP-00 continuous acquisition and contextual orders

| Resource | Before | After |
| --- | --- | --- |
| C free | 10.09 GiB | 10.03 GiB |
| D free | 13.94 GiB | 13.90 GiB |
| Available RAM | 4.94 GiB | 4.87 GiB |
| Repository worktrees | 93, four External-owned | 93, four External-owned |
| Owned verification processes | 0 | 0 |

Reused `ns-ep-1202`, its existing ordinary product/frontend dependency directories, the existing Chromium binary and the retained PG16.16 distribution. PostgreSQL suites and Chromium ran serially against separately provisioned databases on the retained loopback cluster. No new worktree, dependency installation, donor clone or retirement. Preserved the dirty OAuth checkout, both earlier Companion worktrees, unknown-owner resources and the untracked Core audit text. The resource numbers measure host-wide free space.

The final continuous wave measured C 10.12 GiB free, D 13.90 GiB free and 4.52 GiB available RAM. The worktree count remained 93. The final isolated regression lane dropped both generated databases, left no PG16 PID file and no listener on 55445. The final product checks passed 35 focused tests, strict architecture and lint. Frontend typecheck, build and 14 contract tests passed. No live provider or real customer data was used.

Exact runs disposed five generated PG suite databases and separate browser fixture databases. A canceled PowerShell start pipeline left a stale PID file for a confirmed dead process. The exact PID file was moved into the D evidence directory before reuse and the cluster started and stopped cleanly thereafter. The final corrected read-only catalog query confirmed zero matching generated databases. Port 55445 had zero listeners and the retained cluster's PID file was absent. The earlier diagnostic data in `north_start_ci` was outside the runs. Dev and exact screenshot evidence remain on D and no recursive cleanup was performed. `ns-ep-1202` is ready for controlled handoff. [Exact verification and artifact paths](external-continuous-context-handoff.md)
