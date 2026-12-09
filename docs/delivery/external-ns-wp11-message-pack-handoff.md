# External message pack handoff

## NS-WP-00, NS-WP-01/02/04

Core and External audits agree on the cumulative candidate `2007581eb643b04ba08f1c49493c45fe47b84f60` for controlled review. Core is informed per Owner. The local Core audit in `docs/reports/dual-agent-product-audit/core-product-reality-audit.txt` and visible refs establish `2995001eb9551e06fe00f62aab1c559bfe27965e` as the included Core increment and merge-base. A newer reviewed Core ref, explicit shared-file assignment or Core baseline acceptance was not observed.

The independent candidate `candidate/external-message-pack-20261202` carries the runtime `c2312c5b022338b185649c11ac6538675cc90958`, one commit after the cumulative base. It adds one optional technical store method and read-only endpoint. Migration 029, readiness, credential authority, checkpoint transactions, normal action composition, React, lockfiles, Chromium harness and test registries are identical to `2007581`. The new PostgreSQL scenario extends the existing registered suite. For a future hosted acceptance lane, run the existing `product/e2e/external-platform/provider-reads.browser.mjs` after the pinned builds and registered PostgreSQL runner, using a fresh allowed `qa_browser_*` database, existing fixture isolation and a retained exact-SHA log. Hosted scheduling, shared registrations and Core review of the new technical contract remain pending.

## NS-WP-03 and NS-WP-11

`GET /v1/hybrid/pancake/message-reconciliation` requires the test-only webhook flag, a current signed Hybrid enrollment, an active issuing admin and the active matching synthetic source connection. The response is bounded to 100 committed deliveries. It groups by Page/conversation/message and separates receipt/capture identity from message identity. It returns matched sightings, webhook-only or history-only sightings, and conflicting lifecycle or known occurrence times. Missing timestamps alone do not create conflicts. Existing history comes from a committed HTTP-origin source receipt with append audit tied to the stream. The route itself reads allowlisted metadata and writes nothing. The existing fixture worker still has native intake's original synthetic Lead behavior.

| Field for future Core admission | Producer and treatment |
| --- | --- |
| Original technical receipt and capture | Webhook integration receipt UUID and capture ID. History uses immutable source receipt key and stream audit linkage. Distinct historical capture ID is unavailable, so it stays null. |
| Workspace, source connection and principal | Exact signed enrollment tuple, current active issuing admin and active source connection. History has an existing persisted service-principal audit linkage. Evidence consumers must reauthorize rather than trust a client copy. |
| Provider, API product, identity | `pancake-conversations`, canonicalized native Page/conversation/message tuple within that workspace and source connection. |
| Chronology and lifecycle | Original observed time per delivery, database record time separately, and provider occurrence time when supplied. Normalize equivalent precision for comparison only. Preserve both histories and keep unknown or incompatible facts visible. |
| Authority, completeness and verification | Separate signed synthetic webhook and synthetic HTTP history provenance. `UNVERIFIED` verification and `UNKNOWN` completeness at this technical view. `matched` means both channels sighted the message and known facts agree. |
| Digest and revision | Source rows and Hybrid receipts already retain their respective digest boundaries. The projection exposes receipt references, while an approval-time server adapter must validate each source digest/version without assuming equivalence. Provider revision is currently unavailable. Conflicting facts require review. |
| Content, speaker and direction | Metadata-only. The webhook retains text presence but no text; history raw payload and contact fields are never selected by this view. Speaker and direction are unestablished. |
| Revocation and quarantine | Active authority checked at read. History with quarantine is excluded. For future projection recheck current grant/connection and eligibility at commit and retain original history under approved visibility. |

**Decision for Core and Owner.** May one provider-technical Pancake message be admitted to explicitly selected existing Conversation/Lead context with no Lead seeding and no ownership transition? Proposed default is metadata-only plus explicit operator attachment through Core, with unchanged technical receipt denial for direct Link. Core chooses the admission shape, retention and subject permissions. Owner approves permitted fields and activation. This increment leaves commercial projection inactive.

Acceptance at `c2312c5` used the existing Pancake decoder, loopback provider history reader, durable page ledger, signed webhook and PostgreSQL receipts. The Nest/PG fixture sent a signed message, read two HTTP history pages, matched the same message, recovered one history-only message, preserved separate observation times, fenced source/enrollment revocation and disabled mode, and kept the Lead count unchanged across reconciliation. The synthetic history continuation belongs to the simulator. History management UX, dynamic conversation discovery, media/direction and provider-native recurring semantics remain open.

## NS-WP-13 and NS-WP-17

A standalone reply fixture adapter uses the existing GovernedAction action ports and `pancake.message.send` capability. It binds an immutable fabricated draft to one workspace, Page, conversation, reply-to message and conversation revision. GovernedActionService tests cover stable intent replay, changed draft conflict, distinct proposer/approver, dispatch timeout, verified matching readback, loss of the simulator effect store, and no redispatch. Boundary tests cover stale context, acknowledging without matching effect, wrong reply target and production disablement. A simulated effect is not human receipt or a commercial outcome.

The reply code is executed in the test composition. Core's normal Nest/React and proposal registration remain on the previously accepted tag fixture. The next integration needs a no-seed/explicit-context proposal seam and Core ownership agreement for the shared action/controller path, including stale execution recovery. NS-WP-17 has no full customer-care acceptance yet.

## Independent remaining packages

| Package | Current status and next eligible step |
| --- | --- |
| NS-WP-15 managed recurring acquisition | Existing fixture grants and scheduler remain. Resolve/refresh after a due lease, pin exact grant version for the fetched page, check version/scope with the existing credential row lock in the checkpoint transaction, and test max-one-client pool, late revoke/rotate and rollback. Do not reuse a callback that acquires a second client while holding source and stream locks. Core owns/shared-reviews the checkpoint hotspot. |
| NS-WP-16 Integration Operations | Existing configured selectors and status/revoke UX remain. Add workspace-scoped sync last attempt, last commit, gap/lag and retry from real operator health. A retry deadline is not the configured next run. Coordinate IntegrationsPage ownership. |
| NS-WP-20/21 Meta Lead | Existing Meta SDK/Activepieces signed delivery, known/unknown-ID recovery and cross-enrollment first-seen stay available. Next independent technical slice is the qualified observation view under stable form scope and bounded coverage. Core controls qualification/association. |
| NS-WP-23 and community reuse | Reviewed Chatwoot `5d1afdf3b2f32b88e21899d62fcde12f2c0c33d7` MIT community `lib/integrations/facebook/message_parser.rb` and its spec as a candidate dependency-light group for inbound, echo, delivery/read and reply references. Exclude Rails jobs, remote file fetch and direct CRM ownership. Field-vn/zalo MIT `18119e56514a84b9482a2a5bd36895254217ba03` OA `UserResource.php` profile/followers and `MessageResource.php` customer-service request are a separate eligible group. This increment reused North Star's existing provider adapters. No new upstream component shipped. |
| NS-WP-26 and NS-WP-30/31/32 | Existing Ads, POS and Companion preserve their prior evidence. New Commerce or tools acceptance stays open. Prioritize an explicit scoped shop/order consumer and authorized human follow-up. |

## Verification and resource reconciliation

Exact runtime `c2312c5b022338b185649c11ac6538675cc90958` passed typecheck, strict architecture, three focused files with 14 tests and one focused PostgreSQL 16.16 suite/test. The focused log and SHA stamp are under `D:/AI-for-Enterprise/ns-ep-pg16-1202/ns-wp11-focused-pg.log` and `ns-wp11-wp13-verified-sha.txt`. Earlier full gates, Chromium at `adaed48`, and archive at `a8188cc` remain historical exact-scope evidence. No combined, hosted or live gate was run.

| Resource | Before wave | After focused verification |
| --- | --- | --- |
| C free | 6.77 GiB | 7.38 GiB |
| D free | 14.32 GiB | 14.32 GiB |
| RAM free | 1.85 / 15.73 GiB | 2.15 / 15.73 GiB |
| Git worktrees | 93 total, 4 confirmed External | 93 total, 4 confirmed External. Reused `ns-ep-1202`. No worktree created or retired. |
| Fixture DB and runtime | Existing PG tools/cluster stopped | Named database `qa_pancake_message_pack` dropped and catalog absence verified. PG fast-stopped, PID file cleared, loopback simulator closed by test. |

The change in C free space is unclassified. No donor clone, new dependency tree or machine-wide cleanup occurred. Dirty OAuth, both Companion evidence worktrees, prior audit artifacts and unknown owners remain retained. Continue with one existing verification lane and controlled D temp/cache. Separate local technical completion from baseline approval, commercial acceptance, live rights and release.
