# Typed provider-stream migration proposal

Migrations 018, 022 and 029 limit the current source, stream and credential identities to Pancake and Meta Page. Migration 022 also limits `capability` to `synthetic-messages` and makes `(workspace_id, connection_id, capability)` unique. TikTok and Google Ads need distinct provider identities, resource scopes and acceptance sinks.

## Proposed additive contract for Core review

1. Add and backfill an explicit purpose discriminator for legacy native intake, Pancake technical history and Meta form acquisition. Use the immutable binding audit records as the source of truth. A conflicting or incomplete audit binding keeps the stream ineligible for a typed worker until reviewed.
2. Add the `tiktok-ads` and `google-ads` provider, connection route and credential identities to the source, stream and custody boundaries. Keep migration-029 encryption, version, refresh and revoke semantics. Scope TikTok to the advertiser and Google to the customer and authorized login customer where applicable. Google Cloud project access level and OAuth project binding are authority facts. A developer-token custody field is not required.
3. Replace the single-capability uniqueness restriction after dual-read compatibility is demonstrated. The logical key is workspace, connection, provider, purpose and native resource binding. Keep all existing stream IDs, leases, cursors and ledger versions through backfill. Accept through the technical receipt sink, with no native commercial intake call.

## TikTok reporting sink contract

Start with `/open_api/v1.3/report/integrated/get/`, scoped to one authorized advertiser, a closed advertiser-local day, campaign-level reporting and an explicit versioned query shape. Persist the window, timezone, currency and query shape for continuation. Provider page index is progress within that window. Observation identity includes scoped advertiser, campaign, local day and named dimension values, with report type, data level, filters, selected dimensions and metric definitions bound by the query shape. Preserve provenance including run, committed page, receipt, acquisition time, authenticated scope and credential version. The history remains `UNKNOWN`. [Official Reporting API SDK contract](https://github.com/tiktok/tiktok-business-api-sdk/blob/main/js_sdk/docs/ReportingApi.md)

| Input | Technical disposition |
| --- | --- |
| Same durable delivery key and same accepted page digest | Replay the original receipt and checkpoint result. No new delivery or checkpoint movement. |
| Same durable delivery key and different digest | Delivery-key collision. Reject without changing the ledger. |
| New delivery, same row identity and identical normalized facts | Preserve the new receipt as a duplicate observation linked to the existing observation version. A credential rotation is delivery provenance and has no bearing on semantic equality. |
| New delivery, same row identity and changed impressions, clicks or spend | Append a metric revision linked to prior evidence. Preserve the prior value and the time of each sighting, without treating receipt order as provider revision order. |
| Same pinned query/window with conflicting immutable account, currency, timezone, units or attribution settings | Fail scope or immutable-context validation. Retain prior evidence and the bounded failure reason. Provider-confirmed context changes require a new reporting context. |
| Changed query shape, dimension values or period | Use a separate observation identity. Avoid aggregating across distinct definitions. |

Use versioned metric definitions, integer counts and decimal strings in the observed currency. Distinguish absent values from zero. Fence workspace, connection, purpose, credential version and lease together. Commit the technical receipt, observation disposition, page ledger and checkpoint atomically. Migration 030 is reserved by Core's qualification work at inspection. Final migration numbering, registry and shared-schema decisions belong to Core.

## TikTok and Google minimum facts

TikTok requires advertiser identity, account timezone, currency, reporting period, native dimensions, metric units and API-product provenance. Google requires Cloud project identity/access level, customer or manager scope, OAuth project binding, account timezone, currency, reporting period, native dimensions, metric definitions and units. Neither stream infers attribution or revenue.

Verified 2026-12-03. Google sunset developer tokens on 2026-09-09. Use OAuth from the enabled Google Cloud project with the appropriate API access level, the customer ID and `login-customer-id` when authenticating through a manager. Preserve Google Search page-token semantics and cost in integer micros. [Sunset and migration](https://developers.google.com/google-ads/api/docs/api-policy/developer-token) · [Access levels](https://developers.google.com/google-ads/api/docs/api-policy/access-levels) · [OAuth](https://developers.google.com/google-ads/api/docs/oauth/overview) · [Call structure](https://developers.google.com/google-ads/api/docs/concepts/call-structure)

Core owns shared migration numbering, binding compatibility review and the official registry. External owns the provider reporting normalizer and technical sink. Durable third-stream implementation is pending that schema decision.
