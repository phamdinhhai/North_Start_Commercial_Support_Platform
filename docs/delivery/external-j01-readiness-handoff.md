# J01 provider readiness follow-up

## Receipt contract and protected fixture

The technical paths use one message metadata contract. The signed webhook verifies the fixture HMAC before decoding and normalizing. The on-demand and managed recurring readers normalize the same provider message fields, and recurring acceptance selects the same allowlisted fields inside the existing fenced transaction. New receipts record `SIGNED_WEBHOOK`, `ON_DEMAND_HISTORY` or `MANAGED_RECURRING_HISTORY`. Older history receipts without an acquisition marker retain their known `history` classification. The exact reader verifies the current enrollment and source, and binds the selected receipt and message inside the authorized workspace, Page and conversation.

| Fact | Meaning in the fixture contract |
| --- | --- |
| Message type | `INBOX` or `COMMENT` from the individual message. |
| `original_message` | Nonblank original text reports `PRESENT`. An explicit blank string reports `EMPTY`, and an omitted or unsupported value stays `UNKNOWN`. Only availability is persisted. The rendered `message` field does not establish original text availability. |
| Provider and observation time | Provider `inserted_at` and transport observation time are separate. A capture can contain multiple messages. |
| `has_phone` | Provider phone detection on this message. `false` reports `NOT_DETECTED`, while an omitted field contributes no fact. A phone value, ownership, permission and consent remain unknown. |
| `attachments` | Presence or explicit absence from an array. Attachment URLs, values and content remain outside the receipt. |
| `parent_id` | A bounded native parent-comment reference on a `COMMENT`. Inbox reply links remain `UNKNOWN`. |
| Sender and direction | `from` and its native IDs describe a provider sender. Page identity is scope. Staff and automation hints cannot independently verify customer role, inbound or outbound direction, or echo. |

Reconciliation keeps each delivery and reports `OBSERVED`, `UNKNOWN` or `DISAGREEMENT` by field across inspected upsert sightings. `OBSERVED` can represent one sighting. Observations from prior receipts remain immutable. Earlier signed webhook deliveries can replay from their original fingerprint. New receipts bind the minimized facts to the replay fingerprint, so new deliveries with divergent facts under the same capture key conflict. Historical completeness remains `UNKNOWN`. [Official Pancake REST](https://developer.pancake.biz/openapi/openapi.yaml) · [Official Pancake webhook](https://developer.pancake.biz/openapi/webhook.yaml)

`IntegrationIntake.resolvePancakeSyntheticConversation(auth, {receiptId, messageId})` resolves a source-controlled, fabricated evening English class inquiry, an example.invalid email and a requirement. Enable the existing `PANCAKE_J01_CONTACT_FIXTURE_ENABLED` fixture gate with both deployment and Node test mode. The **signed webhook** must carry the exact fabricated inquiry. Its technical receipt stores a marker only. The Core-side resolver returns the fabricated data and scope, native message, receipt, occurrence time, observation time and original enrollment provenance for the selected fixture. No audience-facing endpoint exposes the content. The exact fixture does not establish the actual sender or contact origin. A replay of an older receipt does not backfill the new marker.

Core may use the fixture in a synthetic admission test, keeping content and contact separate from append-only technical and commercial audit rows. Core owns current authorization, approved content retention, evidence eligibility and any human assertion. A deployable protected content reference still needs Core to specify the protected record type, permissible readers, expiry or deletion, and how it binds to admitted evidence under ADR-009. The existing workspace-keyed digester can compare content and cannot recover it. The research capture facility has separate authority and seven-day bounded retention for research. This scenario does not use it as commercial custody.

For a future Core contact-origin field, use separate evidence sources. `CUSTOMER_PROVIDED` and `STAFF_PROVIDED` require an admitted message plus an authoritative attribution to that role. `HUMAN_DECLARED` requires an explicit authorized human assertion with its own actor and provenance. `PROVIDER_PHONE_DETECTED` is a technical signal and can coexist with any origin. The current fixture reports `UNKNOWN` for attribution, including when it contains a fabricated contact value. A technical receipt cannot attach directly to a Lead. No canonical entities are created by the provider path.

## Stable J02 example for Core

Use a current authorized `meta-lead-forms` enrollment bound to the workspace and Page/Form, then select a `SIGNED_WEBHOOK` delivery in `readMetaLeadQualification`. With a test-only opted-in webhook lookup, `email: PRESENT`, and untruncated and agreeing inspected availability, the eligible delivery exposes `syntheticContactReference` equal to its receipt ID.

```ts
const observation = await intake.readMetaLeadQualification(auth, formId, nativeLeadId);
const delivery = observation.deliveries.find(row => row.syntheticContactReference === receiptId);
if (!delivery) throw new Error('No eligible fabricated contact reference');
const contact = await intake.resolveMetaLeadSyntheticContact(auth, formId, nativeLeadId, receiptId);
```

Use `contact.provenance` for synthetic validation. Core still associates the admitted evidence and records the operator's qualification decision. Wrong form scope, foreign or missing receipt and mismatched Lead deny. Revoked or expired enrollment or inactive principal deny at the receipt store. Truncation or disagreeing availability suppresses the reference. Live, production and pilot modes deny resolution. The bounded implementation and principal spec remain unchanged by this J01 work.

## Owner preparation for provider validation

| Provider | Supply before any provider activity | Single read-only scenario after authorization |
| --- | --- | --- |
| Pancake Conversations | Name the dedicated test Page, workspace, fabricated conversation, Page admin and credential custodian. Identify the owning application if webhook integration requires one. Confirm Page-level API entitlement, webhook subscription and authentication with the account owner. Approve the IDs, timestamps, type, detection flag, attachment presence and parent-comment reference. Use existing retention for minimized receipts. | One bounded history GET for that Page and conversation. The official v1 contract uses the Page-scoped `page_access_token` query parameter and documents `current_count`. North Star's loopback fixture uses a bearer refresh and `next_cursor`, and its synthetic webhook uses HMAC. Provider support for that bearer, cursor and signature behavior remains unverified. Stop on account mismatch, auth failure, unexpected data shape or real customer content. Do not send messages. |
| Meta Lead Ads | Name the Business Portfolio, app owner, test Page and Form, Page/Form owner and token custodian. Confirm Lead Access Manager assignments and any App Review or Advanced Access. Use the Lead Ads Testing Tool for a fabricated test lead. Confirm `leads_retrieval` and the `leadgen` subscription with `pages_manage_metadata` when webhook delivery is needed. Approve the exact IDs, timestamps and contact availability fields. Use existing retention for minimized receipts. | Read one known fabricated lead for the authorized Page/Form and reconcile its technical delivery. Use test data, with submissions created by the authorized asset owner in the official testing tool. Stop on scope, permission, signature or schema drift, or discovery of real data. Keep submitted values out of technical receipts. |

Credential custody is out of band. Application creation, provider reviews, permission changes and live execution require explicit authorization. [Pancake API](https://developer.pancake.biz/openapi/openapi.yaml) · [Meta Lead Ads retrieval](https://developers.facebook.com/documentation/ads-commerce/marketing-api/guides/lead-ads/retrieving) · [Meta test leads](https://developers.facebook.com/tools/lead-ads-testing/)

## Shared-lane follow-up for Core

Tested Core `fe3dab00fcf04ebea9a8f0de55bd04194a6c53b5`, helper blob `878ed8e4eafaad8e11934aa99251853ec7842810`, against two Node processes and a unique disposable scratch root. The paused loser hit `EEXIST`, winner exit was `0`, loser exit was `1`, the published winning state survived, and a foreign owner release exited `1`. A same-owner/candidate heartbeat with a different reservation token still exited `0`. A partial or interrupted-release marker with no `owner.json` reported `AVAILABLE` even though acquisition exited `1`. The remaining ownership contract needs tokens for heartbeat and release, truthful incomplete status, and lifecycle enforcement by the owner. This test did not start or stop PostgreSQL and removed its scratch files after completion.

A second injected-failure reproduction confirmed cleanup is still unsafe. The faulted loser observed the marker absent, paused before `mkdir`, then raised `EACCES` while the winner acquired and published `owner.json`. The winner exited `0`, the loser exited `1`, and both winner marker and owner state were deleted by the loser's non-`EEXIST` cleanup path. Cleanup needs proof of successful directory creation plus a reservation token or equivalent compare-and-delete. Error-code filtering alone does not establish ownership.

## TikTok reporting preparation

The existing TikTok SDK-derived request now uses an explicit versioned advertiser-local campaign query shape. The executable sink contract preserves the native integer and decimal strings, units, currency, timezone, scope, observation time and credential version. It distinguishes exact delivery replay, delivery-key collision, repeated observations, same-key metric revisions, immutable scope/context conflicts and different query identity. Numeric comparison is exact and retains the original provider strings. Completeness remains `UNKNOWN`. No new upstream dependency was adopted. Core's additive typed schema remains required before durable recurrence.

## Exact follow-up verification

The J01 readiness candidate is `1393ad8af8b47ebc8d0c9c19b6b85b8c959c0f6e` with product tree `9cb787727eb3eab0dbe3e11a16bf486df78da2f2`. It is a direct descendant of the fixed handoff `4d2923126e0795da28847df5a59bfa70696c4ce3`, which itself descends from `fe276a46d861b1c01e1b27ae1e79dc3ee5f6fd49`. The follow-up passed typecheck, strict architecture, changed-source ESLint, and 64 focused tests across nine suites. Evidence is `D:/AI-for-Enterprise/ns-ep-1202/j01-1393ad8-focused.log` for the six primary suites, plus the final nine-suite focused run. No PostgreSQL or live-provider acceptance was run.

Core `fe3dab00fcf04ebea9a8f0de55bd04194a6c53b5` remains clean at inspection. Merge base is `81746140eb53e67772c0c57afd95b5fd4aee0d86`; changed-path overlap is zero. The corrected Core lane helper preserves the winner marker under the race test. Its token and partial-marker gaps remain open. Closeout measured C 2.81 GiB, D 13.85 GiB and 1.36 GiB RAM available, with 93 worktrees. The retained marker, PostgreSQL PID and loopback listener were absent.
