# Typed provider schema decision

Status **APPROVED FOR ADDITIVE IMPLEMENTATION, MIGRATION NOT YET APPLIED**.

## Allocation

Migration **032** is reserved for typed provider reporting. No branch in the audited refs currently allocates migration 032. Migrations 001–031 remain unchanged.

## Authority

Core owns migration numbering, canonical source and credential binding, registry registration, and commercial meaning. External owns provider-specific normalization and technical receipt preparation. The sink never calls legacy native commercial intake.

## Required additive shape

The schema must preserve provider identity and purpose, workspace, connection, credential version, native resource binding, advertiser/customer scope, reporting window, account timezone, currency, precision, units, query shape, native dimensions, metric definitions, immutable observation identity, delivery identity, duplicate sightings, mutable metric revisions, immutable context conflicts, page ledger, lease, checkpoint, receipt, provenance, and completeness.

The logical identity is workspace, connection, provider, purpose, native resource, reporting window, query shape, and named dimensions. Historical revisions remain append-only. Current projections do not sum revisions as separate commercial facts.

## Provider scope

Initial read-only sources are TikTok Ads and Google Ads. TikTok uses advertiser-local reporting day, currency, versioned query shape, and campaign dimensions. Google uses Cloud project API access level, OAuth customer or manager binding, customer timezone, currency, and micros. No developer-token custody field is introduced. Neither stream infers attribution or revenue.

## Gate

Implementation begins after the integrated candidate passes the applicable commercial integrity review and Core schema compatibility checks. No migration file, durable worker, credential store, or scheduler was added in this checkpoint.

