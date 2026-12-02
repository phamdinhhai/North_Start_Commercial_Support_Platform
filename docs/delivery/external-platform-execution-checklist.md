# External Platform execution checklist

Owner directive received 01/12/2026. Controlled base `74e74db61b85205d5ce17cca9b22fc1464e2ae2b`. External implementation candidate `8b0d1d7cf5818e882f71a3989e651d5345b251fe` is pinned by `candidate/external-platform-20261201`. Core integration target `candidate/controlled-20261201` pointed to the base when checked. This document on `feat/external-meta-proposal-wiring` is the handoff artifact.

## Work packages

| Package | First executable scope | Status and remaining work |
| --- | --- | --- |
| WP-EXT-00 | Meta reporting facts and durable receipt replay | SYNTHETIC_VERIFIED · exact decimal spend, bounded facts, original HubSpot/Pancake omission preserved. Shared reconciliation still compares whole payloads in its aggregate view. |
| WP-EXT-01 | TikTok advertiser-scoped daily campaign report | ADAPTED / SYNTHETIC_VERIFIED · two-page read, rate-limit retry and receipt replay. Advertiser discovery runs in the adapter. Continuous provider sync and broader operations remain. |
| WP-EXT-02 | Google Ads customer-scoped GAQL campaign and metrics | ADOPTED / SYNTHETIC_VERIFIED · two-page search, exact int64 strings and receipt readback. Date-scoped acquisition and Ads surface expansion remain. |
| WP-EXT-03 | Pancake POS shop-scoped order detail | ADAPTED / SYNTHETIC_VERIFIED · POS detail yields a receipt, list has loopback adapter coverage. Conversations keep their existing read path. POS list runtime, embedded apps, official/community MCP transport and uncertain-send follow-up remain. |
| WP-EXT-04 | Signed synthetic Meta Lead Ads event, scoped retrieval and durable metadata | ADAPTED / SYNTHETIC_VERIFIED · wrong signature or Page/form/lead fails before provider dispatch, PII excluded, same capture replays. Pages, Messenger, Instagram, WhatsApp and broader Meta operation coverage remain. |
| WP-EXT-05 | Activepieces Google reporting action and Facebook Leads trigger | UPSTREAM_EXECUTABLE · two actual bundled pieces ran through isolated loopback tests. Adopted the narrow Meta source component. Evaluated larger runtime and deferred it for this scope. Airbyte and Nango remain candidates for future sync and connection requirements. |
| WP-EXT-06 | Zalo OA account info | ADAPTED / SYNTHETIC_VERIFIED · actual read, scoped OA verification and receipt. Official response shape remains to be confirmed in an authorized sandbox. KiotViet, additional OA capabilities and remaining Vietnam ecosystem are demand-driven. |
| WP-EXT-07 | Pancake tag draft and simulated effect recovery | SYNTHETIC_VERIFIED in explicit test composition · proposal, separate human approval, one dispatch, UNKNOWN, then independent verified readback. Standard application requires the optional proposal provider and returns 404 without it. Browser Companion Chromium MV3 smoke ran separately. [Governed handoff](external-governed-proposal-handoff.md) |
| WP-EXT-08 | Workspace-scoped synthetic receipt status in Integrations | SYNTHETIC_VERIFIED · Chromium with fixture OIDC, North Star HTTP, PostgreSQL and React. Admin saw the persisted Zalo receipt and completeness UNKNOWN. A separate workspace could not see it. UI supports activity visibility. Operator invocation uses the authorized HTTP path. |

Live authorization and live verification remain separate requirements. These operations use fabricated credentials, local emulators and North Star synthetic gates. Read receipts keep `UNKNOWN` completeness. Existing commercial authority, Customer/Lead identity, and source-linked commercial evidence remain owned by Core. The new hybrid receipts are technical provider evidence.

## Component decisions

| Component | Reuse and implementation commit |
| --- | --- |
| TikTok Business SDK `f809c396520df2d7b201a9ccc5378d822b728ed3` | ADAPT · extracted and typed the advertiser-info and integrated-report GET operations and array serialization, retaining the MIT source notice. North Star supplies bounded loopback transport and parsing. This avoids the old SuperAgent dependency and resolves exact-file provenance independently of the upstream package's metadata. `9aa805a`. [Provenance](../../product/src/adapters/tiktok-marketing/vendor/PROVENANCE.md) |
| OpenPromo Google Ads `0.13.0`, MIT | ADOPT · pinned npm artifact and generated Google Ads v25 Search. A limited GAQL wrapper and injected transport bind the account and campaign, validate the output and preserve continuation. Compiled CommonJS invocation passed on Node 22.21.0. Verify runtime compatibility when targeting older Node 22 minors. `401396c`. [Package source](https://github.com/promobase/ad-platform-sdks/tree/8694b0468eeff530733e648c7f46fecd60be358a/packages/google-ads-sdk) |
| Pancake POS MCP `d064c12cfeabfaeedcace8dc1449a9b266a462b1`, MIT | ADAPT · reuse the read-only order request and parser concepts/code with the documented flat detail shape, runtime scope/schema validation, sanitized errors and one retry authority. No donor runtime or write tool registered. `e4fd2c5`. [Provenance](../../product/src/adapters/pancake-pos/UPSTREAM.md) |
| Activepieces source `c78e76c613f9b514e2714fb63b37e570a1f2bc76`, MIT | ADAPT · extract the Lead Ads request operation and minimize fields. North Star verifies exact signed bytes and Page/form/lead before provider I/O. `67e2b80`, `db0e467`, `8b0d1d7`. [Provenance](../../product/src/adapters/meta-lead-ads/vendor/PROVENANCE.md) |
| Activepieces published pieces `piece-google-ads@0.0.4`, `piece-facebook-leads@0.5.3`, npm `gitHead` `81cb18d81b7fb60173fa5ecb4972d7e8183803da` | STUDY runtime · actual `retrieveReport.run(context)` returned two pages, and actual `new_lead.run(context)` handled scoped lead lookup and rejected a mismatched form. Both ran in isolated Node processes with outbound transport redirected to loopback. Google piece supplied no developer-token seam in its request, the Meta trigger expected validated input and returned form answers, and direct execution relied on bundled internal registries. Thin component reuse replaces the targeted clients without introducing the engine. [Activepieces source](https://github.com/activepieces/activepieces/tree/81cb18d81b7fb60173fa5ecb4972d7e8183803da/packages/pieces/community) |
| `field-vn/zalo` `18119e56514a84b9482a2a5bd36895254217ba03`, MIT | ADAPT · OA request, response envelope, scoped ID and error handling. North Star excludes personal-account functionality and unneeded account details. `b70e92f`. [Donor implementation](https://github.com/field-vn/zalo/blob/18119e56514a84b9482a2a5bd36895254217ba03/src/Core/Channels/OA/OAChannel.php) |

## Shared change register

- Review the candidate as a linear range from the controlled base. Shared review covers `AppModule`, hybrid ports/config/intake, SourceIntegration controller and proposal service, Integrations Page, and product manifest/lockfile. The existing durable stores and migration registry are reused. Core applies the reviewed range to a compatible candidate and reruns checks against the resulting SHA. No direct Core communication occurred.
- Apply donor commits before the bridges at `0161600` and `8b0d1d7`. The Google package requires its matching lockfile. The synthetic proposal route is optional and has no production catalog change. The complete sequence is `git log --reverse 74e74db..8b0d1d7`.
- Disable synthetic work by leaving feature flags off and omitting scope/fixture configuration. To roll back adoption, revert the bridge before the corresponding adapter/dependency, preserving existing receipt records and append-only audit.
- Dependency handoff `e62a2955f8c100679ece8f7caa170847d9f314ec` on `fix/external-cross-spawn-dev`. The critical Windows advisory affects `cross-spawn >=7.0.0 <7.1.0`. Candidate `7.0.6` enters via `eslint@9.39.1`. The inspected workflow uses Ubuntu and plain lint. The separate lockfile-only commit refreshes exactly this package to `7.1.2`. A clean install and Windows lint passed, and audit dropped the critical finding with five moderate findings remaining. Production-only audit of the candidate had zero findings. Integrate the reviewed dependency patch through the shared owner. [Advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)

## Verification entry points

Use an isolated PostgreSQL test database and Node 22.21.0. From `product`, run the repository's `npm run test:integration:ci` with `CI=true` and `TEST_DATABASE_URL` pointing to an empty loopback `north_start_ci`. The suites exercise actual Nest/Fastify HTTP routing and PostgreSQL receipts. For a focused run, use a separate local database with `npx vitest run src/infra/integration/hybrid-receipts.integration.spec.ts src/infra/source-integration/source-intake.integration.spec.ts --no-file-parallelism`.

- The existing authenticated admin `POST /v1/integration/enrollments` selects an eligible server-allowlisted scope by connection ID. Fixture credentials and endpoints are server config. Read scopes specify exactly one target, either `campaignId`, `orderId`, or `oaId`, with a `fixture-<numeric-id>` value. Meta Lead Ads uses `leadId`. Limits and selection differ by provider.
- Submit `{ enrollmentId, captureId, sequence }` with the issued Bearer token to `POST /v1/hybrid/provider-read`. With browser fetch use `credentials: 'omit'` for the token request, since mixing the enrollment Bearer token and OIDC session cookie is rejected. Inspect receipts via `GET /v1/hybrid/reconciliation`. Exact replay after commit returns the durable receipt without provider re-fetch. Two workers may both read before either commits. The same capture/sequence retains the first committed observation and returns its receipt to both.
- The Meta Lead Ads fixture route at `POST /v1/hybrid/meta-lead-ads/fixture` additionally accepts `payloadBase64` and verifies the `x-hub-signature-256` header. See the app integration test for a complete isolated scope and signing example. Rotate the configured form using a fresh enrollment/connection when changing operation context. The same capture cannot replay against a different form binding.
- The receipt UI reads `GET /v1/integration/health` with the existing manager/admin workspace authorization. The visible counts reflect returned enrollment and receipt status. Use `npm run test:contract` and `npm run build` from `frontend`.

## Results for implementation SHA `8b0d1d7`

| Gate | Result |
| --- | --- |
| Product typecheck, lint, Nest build and strict architecture | PASS, zero architecture findings |
| Product unit lane via `npm test` | 192 files and 1,752 tests passed. The database suites were executed separately. |
| `npm run test:integration:ci` | 45 PostgreSQL 16.16 suites, 244 tests passed, zero skips. Isolated Windows PostgreSQL with ICU collation, distribution from `@embedded-postgres/windows-x64@16.16.0-beta.19`. |
| Backup/restore tests with PostgreSQL 16.16 | 13 passed, zero skips after the Nest build. This run exercised the repository's backup/restore tests. |
| Frontend contract and build | 11 passed, Vite build succeeded with existing chunky asset warning |
| Chromium with fixture OIDC and PostgreSQL | Existing signed health QA passed. Separate local flow issued an admin enrollment, executed the Zalo loopback provider read, persisted a receipt, and rendered it in React Integrations. A foreign workspace returned its own health report and did not display the Zalo receipt. |
| Browser Companion Chromium MV3 | PASS on artifact `b8c4b27f3cc1ed369c4eb9129d7ce2bad8bdb09c8778c1df5e7cd64af531511b` with loopback. Verified minimized capture, restart and sequence recovery. A short Windows drive mapping avoided the Chromium profile lock error from the nested worktree. |

The first Windows PostgreSQL 16.16 run used libc `C` locale and failed the existing Vietnamese search case. A local comparison showed that `lower()` left accented uppercase letters unchanged under that locale. The passing retry used ICU. No product code changed between those runs.

## Delivery checklist

- [x] Verify the External and controlled candidate refs and existing worktree state.
- [x] Assign isolated provider adapter work with one writer per worktree.
- [x] Record donor pin, license, dependency closure, actual operation and adapter commit.
- [x] Run actual Nest/Fastify routes through PostgreSQL receipt storage and replay.
- [x] Exercise tenant/resource mismatch, revocation, failure recovery and completeness for enabled reads.
- [x] Verify the combined candidate at its exact SHA and document commands and results.
- [x] Record independent commits, shared files, compatibility, order and rollback for Core handoff.
- [x] Converge with the latest compatible Core integration candidate in an isolated branch.

## 02/12/2026 expansion and Core convergence

`candidate/core-external-20261202` includes controlled Core `74e74db`, External `8b0d1d7`, handoff `fb8cf40` (applied as `9b74903`), and lockfile remediation `e62a295`. Merge `4f5dd8758d519328a8210a7f91eb2ab022c3673d` incorporates Core's subsequent `2995001eb9551e06fe00f62aab1c559bfe27965e`, including the Tabs layout fix and both Core frontend contract checks. The product implementation and verification target is `724f3e3706f3674dd9f0ee31e3a972c8b7d210ad`. The combined branch and this versioned record constitute the Core handoff.

| Operation | Implementation and reuse | Runtime and evidence | Remaining coverage |
| --- | --- | --- | --- |
| TikTok campaign read | `a7b60e5`, official SDK request definitions and typed parent filters from the same MIT donor pin as reporting. [Provenance and adapter](../../product/src/adapters/tiktok-marketing/vendor/PROVENANCE.md) | Campaign read exposed via a scoped enrollment and React. Campaign, ad group and ad adapters validated with loopback. | Ad group and ad routes, advertiser and lead entry points, live authorization |
| Google Ads ad-group read | `d260e9a`, existing OpenPromo v25 GAQL Search with customer/campaign checks and opaque pagination | Scoped ad-group read, technical receipt with campaign parent and React | Customer discovery, continuous reports, live authorization |
| Pancake POS order list | Existing MIT POS donor list implemented on the shop-scoped read path in `41301b6` | First bounded page, shop isolation, `morePages` and `UNKNOWN` surfaced through the receipt. Order detail remains available. | Incremental order and event coverage, Apps/SDK/MCP validation, live authorization |
| Meta Ads reports | Existing SDK and receipt route reused by `41301b6` | Admin runs reporting read from React. Dedicated Lead Ads signed route has a per-connection read budget. | Form discovery and messaging, provider-side live verification |
| Pancake Conversations incremental sync | `2d19308`, Airbyte MIT protocol model probe emits real RECORD/STATE fixture and existing PgSyncCheckpointStore commits receipts with page ledger, lease and fence | Offline worker with PG16 acceptance for failed page rollback, reload under a fresh lease, resume, and rejection of revoked/foreign input | Provider connector execution, scheduled worker and actual provider cursor. [Offline sync handoff](external-pancake-offline-sync-handoff.md) |
| Fixture OAuth and refresh | `cd1023f`, `41301b6`, `fcab519`. Existing test-only custody, bounded exchange utilities and SourceIntegration connection authority. Nango provider definitions served as reference. | Local HTTP start, PKCE callback, status, refresh and revoke. Callback state is one-use. Shared in-flight refresh is fenced by expected version, current source binding and revocation. Access and refresh secrets stay inside test-only memory. | Provider-specific live authorization and approved persistent custody. Hybrid read fixtures still use their own server-supplied static test credentials. |
| Governed campaign budget | `81d46bb` adds a last check of current authority, enablement and kill switch after the durable execution attempt is created. Test reuses the existing simulator and action store. | Revocation during the durable handoff records a verified no-dispatch result. A fresh authorized approval then produces one simulator dispatch and independent readback. | Standard app activation remains subject to existing catalog and authorization. |
| Browser Companion | `92040c1` corrects the fixture expectation for Meta API payload divergence while retaining browser, OIDC and database code | Packaged MV3 acceptance reaches durable technical receipts through real local OIDC/Nest/PG16. Protected Lead context flow also passed its separate browser lane. | Browser technical receipt needs an approved source evidence bridge before it can participate in canonical Lead association. |
| Zalo OA and HubSpot | Existing scoped OA info and HubSpot CRM reference retained | Covered through their distinct runtime regression paths | OA token lifecycle, resource discovery and messaging. HubSpot expansion remains demand-driven. |

| Core handoff item | Integration detail |
| --- | --- |
| Ownership and scope | External Platform owns these changes. Review the provider readers and allowlists, synthetic OAuth composition, receipt intake, governed dispatch, React Integrations routes and browser/test registry at the product SHA. Tables and migrations use the existing Core schema. |
| Dependencies | Keep the pinned OpenPromo package from the previous External candidate, the scoped `cross-spawn` lockfile remediation and Core's frontend dependencies. The handoff mirrors the existing OpenPromo pin in the package registry. The OAuth and offline sync slices add no runtime package or schema migration. [Package registry](../research/registry-2026-11-18/github-research-matrix.json) |
| Integration order | Use the combined branch to retain both parents. Apply the post-merge OAuth refresh and shared runtime fixes together with their coverage. Preserve Core Tabs layout and frontend checks. |
| Rollback | Retain the previous Core and External refs as rollback points. The synthetic routes depend on explicit fixture composition and gates. Disable the affected fixture path if needed. For an integration rollback, use the recorded prior candidate or revert the affected development commits without rewriting shared history. |
| Pending authority | Core candidate owner reviews the handoff. Provider sandbox/live grants, production secret custody, and the canonical source-evidence bridge are separate decisions. |

The independent shared-runtime review covered allowlists, fixture credential classes, current principal and revocation, replay identity, read bounds, compatibility and disabled mode. `724f3e3` addresses the concurrent legacy capture conflict and preserves the distinction between an exhausted search and a truncated search at the Meta and HubSpot page ceiling. The reader checks enrollment and credential state before each provider page. Meta Lead Ads uses a per-connection read budget. A provider call already in flight can finish within its timeout. PostgreSQL checks the binding again before each durable write. Concurrent valid first reads can reach the emulator twice and their capture commits converge on one receipt. OAuth custody, offline sync and governed action coverage are reported with their own tests.

The four-provider React journey at `product/e2e/external-platform/provider-reads.browser.mjs` uses a real local OIDC session, Nest HTTP, PostgreSQL, and loopback provider APIs. The admin action lists only configured targets and preserves enrollment/capture identity during retry. A separate workspace has no access to these targets or receipts. Gate flags and credential classes limit these results to synthetic authorization.

### Integrated verification

| Gate | Evidence for the integrated code |
| --- | --- |
| Node and product checks | Node `22.21.0`. `npm test` passed 1,771 tests in 194 files, with 247 tests in 45 DB suites deferred to the PostgreSQL lane. Typecheck, lint, Nest build and strict architecture passed with zero findings. |
| Official PostgreSQL registry | `npm run test:integration:ci` passed all 45 registered suites and 247 tests with zero skips on PostgreSQL 16.16 Windows x64. The cluster uses UTF-8 and ICU `en-US` and returns `273` for `ascii(lower(chr(272)))`. The successful retry ran without test timeout changes. A previous code checkpoint stopped at Attention suite teardown during a disk-sync spike. The first run of `724f3e3` reached migration 004 and timed out at the 5-second test limit during a 4.15-second server checkpoint. |
| Registry and audit | The registry initially rejected the existing OpenPromo adoption because the research matrix lagged `package.json`. The handoff updates the mirror. Registry validation, 22 registry tests and the repository dependency audit gate passed. |
| React and browser provider reads | Production frontend build and 14 contract tests passed, including Core Tabs. Actual Chromium with local OIDC and PostgreSQL invoked Meta reports, TikTok campaigns, Google Ads ad groups and Pancake POS order listing. Each produced one scoped receipt. The foreign session saw zero targets and receipts. |
| Browser Companion | Chromium MV3 smoke passed on package `b8c4b27f3cc1ed369c4eb9129d7ce2bad8bdb09c8778c1df5e7cd64af531511b`. The durable hybrid MV3 run passed 18 checks with 13 technical receipts and zero commercial Leads using package `856464a638708f252ad69db0aed37ddbf34a5ae40be1b9a8d1d7f0c29ac946df`. It exercised OIDC, concurrent replay, PostgreSQL rollback on process interruption, receipt readback, scope and revocation. |
| Core commercial context | `npx playwright test --config playwright.commercial-continuity.config.ts` passed 2/2 against an isolated database. It exercised persisted Conversation navigation to authorized Lead evidence and the admin source Link, Unlink and Reject flows. |
| Backup safeguards | All 13 tests passed with PostgreSQL configured and zero skips. This includes the migration 024, 025/026 and 027 fixture checks. |
| Full archive rehearsal | PostgreSQL 16.16 dump, archive listing and restore passed as a separate run. The restored snapshot covered 31 tables. Source, association, sync checkpoint and fabricated delivery replay passed together with the research, Attention and Distribution checks. Archive SHA-256 `d3d81d91baabac85ac61bca6495250f7ddc1c4bef4cd32d776260904029d80cc`. Restore took 879 ms and the full rehearsal took 1,866 ms. Production SLA remains unmeasured. |

### Security and restore handoff

The integrated tree resolves `cross-spawn@7.1.2` under `eslint@9.39.1`. Audit returned zero high or critical entries and six moderate entries as of 02/12/2026. Terser is the new sixth entry. The production-only audit returned zero entries. The affected build and lint chains are owned by the shared dependency owner. [Cross-spawn](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)

- Nest CLI loads glob and minimatch through its build dependencies. CI calls `nest build` with the checked-in TypeScript config. The current workflow contains no glob CLI invocation. Review alternate CLI scripts and project-controlled build configuration when testing a narrow remediation. [Glob](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) [Glob](https://github.com/advisories/GHSA-qxr8-q827-836c)
- ESLint's TypeScript parser reaches minimatch through typescript-estree. The lint script uses fixed source patterns. Pull requests can change checked-in lint and TypeScript configuration. Keep the finding scoped to build/lint and verify the parser and build on any compatible patch. [Minimatch](https://github.com/advisories/GHSA-g3hv-75wg-m249) [Minimatch](https://github.com/advisories/GHSA-c859-jr93-m5j4)
- Nest CLI brings in Terser through webpack and terser-webpack-plugin. The configured build uses TypeScript with no webpack override. Exposure through other build modes needs a separate check by the shared dependency owner. [Terser](https://github.com/advisories/GHSA-6jpm-p5cq-9q44)

The Windows setup uses matching PostgreSQL 16.16 client tools for the rehearsal. An earlier attempt with client 17 stopped at restore verification. Production archive transport remains unverified. [PostgreSQL 16 Windows runbook](external-postgresql-16-windows.md)

### Remaining acceptance

- [ ] Connect provider-specific OAuth configuration and approved persistent custody to provider reads. The current loopback path covers PKCE, account and scope checks, expiry, concurrent refresh and revocation during reauthorization in the synthetic store.
- [ ] Connect a provider-backed incremental stream and scheduled recovery to the existing page ledger. The current offline Pancake worker proves durable checkpoint and restart semantics with fixture input.
- [ ] Extend the scoped provider operation set. This includes TikTok ad group and ad runtime routes, Meta form discovery and webhook recovery, Google Ads customer discovery, Pancake POS incremental orders, and Zalo OA messaging and resource discovery.
- [ ] Finish continuation and reconciliation across separate source intake and proposal stages, including missing or conflicting readback for additional simulated actions. Preserve `SEND_UNRESOLVED`.
- [ ] Extend the existing Integrations Workspace with credential health, reconnect, sync status and governed effect visibility once their product runtime contracts are available. Browser Companion's source evidence bridge needs Core approval under the existing privacy and identity contracts.
