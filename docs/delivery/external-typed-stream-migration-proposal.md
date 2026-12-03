# Typed provider-stream migration proposal

The current `sync_stream` and source/credential migrations accept Pancake Conversations and Meta Page identities. TikTok and Google Ads must receive additive typed identities. They must not be stored under a legacy Pancake or Meta provider tag.

## Proposed additive contract for Core review

Add a provider-purpose discriminator with values `pancake-conversations`, `pancake-technical-history`, `meta-lead-forms`, `tiktok-ads-reporting` and `google-ads-reporting`. Keep the existing provider column and constraints compatible for existing rows, then add a purpose-specific binding table or typed columns with a unique key over workspace, connection, native account and purpose.

Each binding must include the native account or advertiser ID, optional Page/form or customer ID, credential class, reporting timezone where applicable, and an explicit capability. Reporting streams also carry period semantics and currency at observation time. A cursor remains provider-specific and completeness remains `UNKNOWN` unless provider evidence supports a stronger value.

The acceptance transaction must fence workspace, connection, purpose, credential version and lease together. Receipt, page ledger and checkpoint changes remain atomic. Existing Pancake and Meta streams retain their current behavior. Migration numbering, shared schema ownership and registry updates remain Core decisions.

## TikTok and Google minimum facts

TikTok requires advertiser identity, account timezone, currency, reporting period, native dimensions, metric units and API-product provenance. Google requires customer or manager scope, developer-token access level, account timezone, currency, reporting period, native dimensions, metric definitions and units. Neither stream infers attribution or revenue.

This proposal is a compatibility seam, not a migration. No durable third stream is enabled by this document.
