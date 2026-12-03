# Typed provider-stream migration proposal

Migrations 018, 022 and 029 limit the current source, stream and credential identities to Pancake and Meta Page. Migration 022 also limits `capability` to `synthetic-messages` and makes `(workspace_id, connection_id, capability)` unique. TikTok and Google Ads need distinct provider identities, resource scopes and acceptance sinks.

## Proposed additive contract for Core review

1. Add and backfill an explicit purpose discriminator for legacy native intake, Pancake technical history and Meta form acquisition. Use the immutable binding audit records as the source of truth. A conflicting or incomplete audit binding keeps the stream ineligible for a typed worker until reviewed.
2. Add the `tiktok-ads` and `google-ads` provider, connection route and credential identities to the source, stream and custody boundaries. Keep migration-029 encryption, version, refresh and revoke semantics. Scope TikTok to the advertiser and Google to the customer and authorized login customer where applicable. Developer-token custody is a distinct application credential requirement.
3. Replace the single-capability uniqueness restriction after dual-read compatibility is demonstrated. The logical key is workspace, connection, provider, purpose and native resource binding. Keep all existing stream IDs, leases, cursors and ledger versions through backfill. Accept through the technical receipt sink, with no native commercial intake call.

Start TikTok with a bounded advertiser-local closed-day campaign report. Persist the inclusive local date, timezone and reporting context for continuation. Let the provider page index be transient progress inside that window. Commit a stable advertiser/campaign/date/native-dimension identity with native count and decimal currency units. An overlap produces another technical delivery linked to the same identity. Preserve disagreements as provider observation conflicts and retain the original. Google uses its own search/page-token contract and integer micros for cost. Both carry `UNKNOWN` historical completeness.

The acceptance transaction must fence workspace, connection, purpose, credential version and lease together. Receipt, page ledger and checkpoint changes remain atomic. Existing Pancake and Meta streams retain their current behavior. Migration numbering, shared schema ownership and registry updates remain Core decisions.

## TikTok and Google minimum facts

TikTok requires advertiser identity, account timezone, currency, reporting period, native dimensions, metric units and API-product provenance. Google requires customer or manager scope, developer-token access level, account timezone, currency, reporting period, native dimensions, metric definitions and units. Neither stream infers attribution or revenue.

Core owns shared migration numbering, binding compatibility review and the official registry. External owns the provider reporting normalizer and technical sink. Durable third-stream implementation is pending that schema decision.
