# North Start Unified Runtime Closure Checkpoint

Date: 2026-12-18 ICT

## Candidate

- Branch: `candidate/unified-runtime-closure`
- Current pushed SHA: `49d07d3436c9bd38e8bde8f86598c55d718c1c7f`
- Integration base: Antigravity `9462687f7fb87e12f3121a1bc0d2e754a41bf645`
- Codex work was cherry-picked into the base with migration `090_ai_model_management` retained after `072_adaptive_grants_and_proposals`.
- Codex `091_conversation_only_intake` remains removed. Conversation-only behavior is represented by the existing `072` schema and application policy.
- Commercial Stable `b426fba`, port 3000, remains isolated.

## Delivered on the unified branch

- PostgreSQL-backed model management and model assignment resolution, including qualification checks for `offline_verified`, `offline_contract_verified`, `synthetic_verified`, and `live_verified`.
- Synthetic loopback endpoint challenge and endpoint normalization.
- Core Brain model planning and synthesis with a bounded optional second authorized read-only tool step.
- Conversation-only intake policy wired into source ingestion without fabricating a Lead for support interactions.
- Latest-source-activity Inbox ordering.
- Durable adaptive route, job, lease, fencing, checkpoint, reconciliation, repair proposal, media and Lead Form stores from the Antigravity base.
- Live dispatch grant validation remains separate from offline fixture execution. Missing credentials are rejected by the canonical live governance store.
- Migration `072` now permits the `conversation_only` receipt disposition while preserving its down migration.

## Local verification

- `npm run typecheck` PASS.
- `npm run architecture:check:strict` PASS with 0 findings.
- Focused Core Brain tests PASS, 2/2.
- Focused adaptive governance tests are skipped locally when `TEST_DATABASE_URL` is absent.
- The prior hosted run on `e661241` failed one PostgreSQL integration assertion because migration `072` did not allow the new `conversation_only` disposition. This was corrected in `9208049`.

## Hosted CI

- Run `50256006365` is running for SHA `49d07d3436c9bd38e8bde8f86598c55d718c1c7f`.
- The preceding run exposed one remaining stale sync assertion expecting three automatically seeded Leads from support-only history. That assertion now reflects conversation-only retention.
- The prior run `50254262311` passed the focused J02/Ads and frontend jobs. Its PostgreSQL job exposed a second stale assertion in fabricated-delivery intake expecting a Lead for a support-only synthetic receipt. That expectation now reflects the approved conversation-only policy.
- Run `50252782026` also exercised migration `072` and passed the focused J02/Ads job, but its browser Inbox job was still in progress when this report was superseded.
- Previous run `50250874816` reached frontend and focused PostgreSQL success, but the product job failed in `pancake-webhook.integration.spec.ts` with `persistence-failed` caused by the missing `conversation_only` migration constraint.

## Evidence classification

- The adaptive browser and PostgreSQL journeys inherited from Antigravity are composed offline synthetic evidence.
- No provider-live calls, hosted model spending, external writes, webhook registration, production workers, OD-03 mutation, OD-04 execution, OD-06 activation, protected-main merge, or promotion occurred.
- The current Core Brain response still reports `persistedReceipt: false`. Durable agent runtime exists separately, but a persisted Core Brain execution receipt is not yet wired into this service.

## Remaining Owner-gated or open work

- Confirm Hosted CI 4/4 on the current SHA.
- Replace adaptive synthetic dispatch's fabricated repair observation with the connector adapter protocol and real durable raw receipt/reconciliation path.
- Complete composed media RBAC and provider-linked retrieval evidence, full Ads scope parity, expanded 30-stream inventory, corrected OD-04 packets, OD-03 effective funnel rehearsal, application-connected RAG, and locked OD-06 retest.
- Keep `CRED-2026-12-17-MCP-01` OPEN pending issuer-side revocation/rotation and sanitized access-log review.
- No live qualification or operational promotion is authorized by this checkpoint.
