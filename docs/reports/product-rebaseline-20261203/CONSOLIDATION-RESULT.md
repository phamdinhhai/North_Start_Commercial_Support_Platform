# Consolidation result

Status is ACTIVE DEVELOPMENT BASELINE WITH COMMERCIAL FENCING AND ADS VERTICAL SLICE — NOT BUSINESS ACCEPTED.

The [parallel delivery register](EXECUTION-REGISTER-20261207.md) records current candidate progress and the exact hosted-tested commits. The following entries preserve pre-candidate verification history.

## Historical candidates

- Branch integration/product-rebaseline-20261203
- Latest implementation candidate `a95770bfdfea81b15201a201d243a251000b006d`
- Latest hosted-tested candidate `a95770bfdfea81b15201a201d243a251000b006d`
- Hosted CI tested commit `6011376a71b1a996fb86833fc486cda5601af7ad`
- Fresh hosted CI run `47514894170` passed all four jobs on tested SHA `dab3804a8b3f44c0b2639ed31f46d77c6fed1975`.
- Fresh hosted CI run `47519491888` passed all four jobs on tested SHA `cdd653d5a69464f57a68e368e88c2a28ad62352d` after the durable persistence fence, campaign identity and J01 context changes.
- Fresh hosted CI run `47546999120` passed all four jobs on tested SHA `a95770bfdfea81b15201a201d243a251000b006d` after authenticated Google browser acceptance was added.
- Hosted CI run `47466296212`
- Latest hosted CI run `47471957049` passed all four jobs on documentation descendant `6fe4cdc5e3bf1ffb04e508a6af16ba03fa483014`; executable product/frontend trees are unchanged from the tested Ads candidate.
- Latest hosted CI run `47479527544` passed all four jobs on the current Google ingestion documentation descendant `8441d07`.
- Latest hosted CI run `47491401499` passed all four jobs after migration 033 provider-authority implementation, with focused J02/Ads PostgreSQL acceptance passing.
- Latest implementation commit tree `acdfd2f1af1ab6981e495f23f75073b129dc3543`
- Latest product tree `81113a067b154d60d252d0ad8fc09cf69e947712`
- Latest frontend tree `b7b0f2ab15c701817ba6166e4a27c54a63b0374f`

## Latest verification disposition

- Hosted run `47500826293` tested `f4ee6242979135784941fcc8e4ddf9e9a810d6ff` and failed only at the PostgreSQL registration gate because `src/adapters/hybrid-sdk/google-ads-managed.integration.spec.ts` was not listed in `scripts/ci-integration.mjs`. React, focused J02/Ads PostgreSQL and browser operator jobs passed. The missing suite is now registered in commit `381bfce8548a5628a7c442edd3e2e3605df9ab92`.
- Commit `381bfce` adds the authenticated `POST /v1/ads/reporting/acquire` application bridge. It resolves an active Google reporting connection, dispatches through the managed reader, requires the credential fence, normalizes nullable campaign facts, persists through `GoogleAdsReportingIngestService` and the existing `PgAdsReportingStore`, and keeps the existing reporting GET/UI projection as the readback path.
- The bridge has local typecheck, lint, registry, managed-reader, ingest and bridge unit verification. The fresh hosted run verifies the registered PostgreSQL gate, while endpoint-level Google acquisition readback remains pending a dedicated application scenario.
- Fresh run `47514894170` passed the full registered product PostgreSQL gate, focused J02/Ads PostgreSQL gate, browser operator job and React frontend job. The run verifies repository and integration gates after the bridge and suite-registration correction. It does not by itself execute the new Google acquisition endpoint or establish continuous J02-A business acceptance.
- Fresh run `47519491888` also passed the full registered product PostgreSQL gate, focused J02/Ads PostgreSQL gate, browser operator job and React frontend job on the submitted descendant.
- Local isolated application acceptance now executes the endpoint through Nest HTTP and PostgreSQL. Three synthetic acquisitions covered exact replay and changed metrics. GET `/v1/ads/reporting` returned the durable Google campaign row with `customers/1234567890/campaigns/42`, USD/micros, nullable clicks, UNKNOWN completeness, attribution and revenue. Persistence fencing rejects a revoked or superseded credential before the reporting write. The test is registered as `src/infra/integration/google-ads-acquisition.integration.spec.ts`.

## New P0 capability

The Meta J02-A seam now:

- Rejects review-queue results when the server-held provider grant workspace differs from the authenticated operator workspace.
- Adds a protected server-side contact resolution endpoint with operator workspace and test-only grant checks.
- Projects an eligible signed receipt separately from first-seen receipt selection.
- Uses the eligible receipt in the CRM qualification flow.
- Persists provider creation time as commercial envelope source-capture time.
- Checks admitted envelope, native observation, and provider Lead identity together on the admission-backed qualification path.

The public resolver contracts remain unchanged. Raw contact values remain outside technical receipts and general audit records.

## Subsequent delivery

- Protected contact association checks the admitted Lead, workspace, native observation and selected receipt.
- Distribution qualification is authoritative for admitted J02 Leads. Manual, legacy and Pancake workflows remain available in the same deployment. Classifier failure fails closed.
- Migration 032 adds typed Meta, TikTok and Google reporting observations, deliveries, append-only metric revisions and immutable-context conflicts.
- Reporting delivery and revision writes are transaction-fenced. Migration 032 and the Ads store passed focused PostgreSQL acceptance in hosted CI run `47466296212`.
- Ads now exposes an authenticated workspace-scoped `GET /v1/ads/reporting` projection with provider and period filters, current metric revision selection, and explicit UNKNOWN attribution/revenue. The Ads page reads the durable projection status while preserving clearly labeled fixture rows until provider acquisition is connected.
- Google Ads now has a bounded `GoogleAdsReportingIngestService` that consumes the existing scoped synthetic reader, normalizes campaign rows into typed observations, preserves null metrics and UNKNOWN completeness, writes delivery provenance, and returns the provider cursor. Scheduler/lease composition is still open.
- Migration 033 adds read-only Ads provider authority for Google, TikTok and Meta Ads, extends credential/provider contracts, preserves shared custody, and records an `ads_provider_binding` purpose/scope boundary. Existing Pancake and Meta Page source behavior remains constrained to their current services.
- Reporting connection creation now accepts reporting routes for Ads providers while preserving synthetic source routes for Pancake and Meta Page. Credential custody and read-only capability admission accept the typed Ads identities.
- Commit `c97f4ec` adds an executable J02-A Nest/Fastify runtime checkpoint. It probes `/health/readiness` and reports PostgreSQL, OIDC and CSRF status without fabricating commercial outcomes. The checkpoint passes as an explicit blocked report because the current AppModule still lacks an OIDC verifier and CSRF hook.
- Fresh hosted CI run `47499839768` passed all four jobs after the provider-authority and J02 runtime-checkpoint changes. Focused PostgreSQL suites passed. The J02 checkpoint itself remains blocked at OIDC verifier and CSRF hook, as reported by its executable test.
- Commits `60394ba`, `b458e6c` and `559e432` add credential-bound synthetic Google Ads managed reads, a fencing integration test and typed nullable reporting facts. The reader dispatch now enforces workspace/connection/provider scope and credential fences. Durable ingestion still requires the application-level bridge from this managed reader to `GoogleAdsReportingIngestService`.
- Commit `381bfce` supplies that application-level bridge. It is synthetic and read-only, with no live provider access or advertising mutation. Recurring scheduler, lease, page-ledger and checkpoint composition remains open.
- Commit `915724a` binds durable reporting persistence to the active Ads provider binding, source connection and current synthetic credential version. Commit `7c6caef` preserves Google campaign display identity in typed dimensions. Commit `c9807d5` updates Ads Workspace durable-row labeling and campaign display while keeping fixture rows separate.
- J02-A.1 executed the existing signed Meta Lead Ads flow on disposable PostgreSQL with 12/12 tests passing. Evidence includes signed delivery 201, forged signature 401, wrong form 403, discovery 201, durable observation/reconciliation readback 200, foreign workspace denial 403, replay conflict 409 and revoked enrollment 401. J02-A.2 admission still requires a real Lead seed and the existing admission command. No M5 claim is made.
- Hosted browser acceptance now covers Google OAuth/CSRF, acquisition HTTP 201, durable reporting HTTP 200, native campaign identity, Ads Workspace rendering and screenshot capture. Durable rows remain separate from fixture rows.

## Verification

- Product typecheck PASS.
- Frontend typecheck PASS.
- Registry validation PASS.
- Affected provider, J02, qualification and distribution tests PASS. Full product suite last completed with 1,819 passing tests and one parallel Google Ads timeout. The isolated Google Ads rerun passed 18/18. Subsequent workflow-fencing regression passed 78 tests across 14 files.
- Product and frontend typechecks pass. Frontend build and contract tests pass.
- Historical hosted CI run `47286180787` stopped at the Attention suite with two failures. Those failures were corrected and superseded by passing run `47466296212`.
- PostgreSQL technical gates and authenticated Google browser acceptance now pass on fresh run `47546999120`. Local endpoint-level Google acquisition readback and the bounded J01 protected conversation-context package are implemented and verified. The full J02-A journey, C1, live-provider and production acceptance remain open.

## Remaining limitations

Hosted CI run `47466296212` passed all four jobs on its tested candidate. Hosted run `47500826293` was a later registration failure, with the product tests themselves reporting 1,826 passing tests before the gate stopped. Fresh run `47514894170` passes all four jobs on `dab3804`. This is durable technical evidence, not continuous J02-A business acceptance.

The Attention failures were independent. PostgreSQL timezone lookup now canonicalizes the accepted `Asia/Saigon` alias to `Asia/Ho_Chi_Minh`, and the acceptance fixture uses an injected deterministic clock so lifecycle assertions do not depend on wall time. Qualification SQL now binds the native observation explicitly and the Ads fixture supplies the required active connection status. The Google bridge and durable persistence fence execute through Nest HTTP, PostgreSQL and authenticated hosted browser acceptance, while recurring scheduler/lease execution remains open. J02-A.1 passes with the signed Meta evidence chain. J02-A.2 admission passes HTTP 201, while Qualification returns `422 EVIDENCE_NOT_RELATED` because the seeded Lead lacks the source envelope/evidence pointer linked to the Meta admission. The bounded J01 protected context endpoint is implemented. The local `tabs-layout` History harness remains a reproducible harness failure while hosted browser acceptance stays passing.
