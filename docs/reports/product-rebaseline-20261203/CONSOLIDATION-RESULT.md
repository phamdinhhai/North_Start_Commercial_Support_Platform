# Consolidation result

Status is ACTIVE DEVELOPMENT BASELINE WITH COMMERCIAL FENCING AND ADS VERTICAL SLICE — NOT BUSINESS ACCEPTED.

## Candidate

- Branch integration/product-rebaseline-20261203
- Current development HEAD `36ef48d68322dac219e2d0e17ca11361573a6431`
- Hosted CI tested commit `6011376a71b1a996fb86833fc486cda5601af7ad`
- Hosted CI run `47466296212`
- Latest hosted CI run `47471957049` passed all four jobs on documentation descendant `6fe4cdc5e3bf1ffb04e508a6af16ba03fa483014`; executable product/frontend trees are unchanged from the tested Ads candidate.
- Latest hosted CI run `47479527544` passed all four jobs on the current Google ingestion documentation descendant `8441d07`.
- Latest hosted CI run `47491401499` passed all four jobs after migration 033 provider-authority implementation, with focused J02/Ads PostgreSQL acceptance passing.
- Current commit tree ba620b1c95d1fb0aeffd3dbd9655d576bb511449
- Current product tree 11c49850e5b8c39cb9c40b1be481eac5f5668ceb
- Current frontend tree 887558571d638ee757a0beee78289918b60b5753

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

## Verification

- Product typecheck PASS.
- Frontend typecheck PASS.
- Registry validation PASS.
- Affected provider, J02, qualification and distribution tests PASS. Full product suite last completed with 1,819 passing tests and one parallel Google Ads timeout. The isolated Google Ads rerun passed 18/18. Subsequent workflow-fencing regression passed 78 tests across 14 files.
- Product and frontend typechecks pass. Frontend build and contract tests pass.
- Historical hosted CI run `47286180787` stopped at the Attention suite with two failures. Those failures were corrected and superseded by passing run `47466296212`.
- PostgreSQL, authenticated browser, full J02-A journey, C1, live-provider and production acceptance remain open.

## Remaining limitations

Hosted CI run `47466296212` passed all four jobs on the current candidate. The focused commercial job executed five isolated PostgreSQL suites with 16 passing tests covering Meta admission, qualification, Distribution and Ads reporting. The full product job also passed its registered PostgreSQL gate after the bounded Attention fixes. This is durable technical acceptance evidence, not continuous J02-A business acceptance.

The Attention failures were independent. PostgreSQL timezone lookup now canonicalizes the accepted `Asia/Saigon` alias to `Asia/Ho_Chi_Minh`, and the acceptance fixture uses an injected deterministic clock so lifecycle assertions do not depend on wall time. Qualification SQL now binds the native observation explicitly and the Ads fixture supplies the required active connection status. J02-A still needs a single Meta Form-to-Sales Nest HTTP/OIDC/CSRF and React journey through handoff, RecipientAcceptance, ContactAttempt, WorkItem and manager review. Ads now has additive provider authority and reporting connection composition, but still needs credential-bound reader execution and recurring scheduler/lease execution before its durable projection can replace fixture rows. J02-B remains a separate backlog package. The local `tabs-layout` History harness remains a reproducible harness failure while hosted browser acceptance stays passing.
