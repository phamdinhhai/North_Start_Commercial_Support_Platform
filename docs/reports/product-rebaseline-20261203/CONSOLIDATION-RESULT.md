# Consolidation result

Status is ACTIVE DEVELOPMENT BASELINE WITH COMMERCIAL FENCING AND ADS VERTICAL SLICE — NOT BUSINESS ACCEPTED.

## Candidate

- Branch integration/product-rebaseline-20261203
- Commit 3d409021d543609b3514015cf463867c72d63e21
- Product tree 6aadecdd1309bd57714ed941001b361fd462ca72
- Frontend tree 52b5dc0e5841145b115d6d424bfd2e0f198f8e20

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
- Reporting delivery and revision writes are transaction-fenced. PostgreSQL runtime acceptance remains pending.

## Verification

- Product typecheck PASS.
- Frontend typecheck PASS.
- Registry validation PASS.
- Affected provider, J02, qualification and distribution tests PASS. Full product suite last completed with 1,819 passing tests and one parallel Google Ads timeout. The isolated Google Ads rerun passed 18/18. Subsequent workflow-fencing regression passed 78 tests across 14 files.
- Product and frontend typechecks pass. Frontend build and contract tests pass.
- Hosted CI run `47286180787` executed on the pushed candidate. Browser operator and frontend build/contract jobs passed. Product unit/domain checks passed, then isolated PostgreSQL integration stopped in the existing Attention suite with two failures: `Asia/Saigon` timezone catalog expectation and an `OPEN_SCHEDULED` versus `BREACHING` lifecycle expectation. This is fresh runtime evidence and does not establish full PostgreSQL or J02-A acceptance.
- PostgreSQL, authenticated browser, full J02-A journey, C1, live-provider and production acceptance remain open.

## Remaining limitations

The eligible-receipt query, migration 032 and Ads store still require PostgreSQL integration evidence after the Attention blocker is resolved or independently bounded. J02-A still needs Nest HTTP/OIDC/CSRF, PostgreSQL, React interaction, handoff, RecipientAcceptance, ContactAttempt, WorkItem and manager review in one synthetic journey. J02-B remains a separate backlog package. Hosted CI is now invoked, with the exact failed suite retained above.
