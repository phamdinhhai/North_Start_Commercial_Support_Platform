# ADR-ADAPTIVE-ACQUISITION-001: Multi-Route Adaptive Data Acquisition, Deterministic Policy & Cross-Route Reconciliation

- **Status:** Proposed Engineering Architecture (Non-Canonical — does not modify frozen `docs/canonical/**` or resolve OPEN decisions `CE-1..LG-1`)
- **Date:** 2026-12-18 ICT
- **Parent Directives:** Connected Platform Deep Review & Execution Order; Post-Promotion Execution Order V2; Adaptive Data Acquisition & Synchronization Addendum
- **Baseline Anchor:** `d95ff2ba41bbde9b2a83830783a831232c36d428` (`candidate/gr03-pdx-integrated`, Hosted CI `50125090134` 4/4 `SUCCESS`)

## 1. Context & Problem Statement

Assuming a single REST or MCP connector covers an entire external platform creates silent data gaps, excessive polling cost, rate-limit throttling, missing fields, and operational fragility:
- **Pancake** splits operational truth across Public API v1/v2, POS API, Webhooks (configured-secret push), CRM exports, POS downstream sync (Google Sheets / Lark), and human-authorized browser sessions. Historical experiments (`adaptive-integration-2026-11-14`, `hybrid-browser-runtime`, `browser-companion`) proved that private WebSocket observation drops frames and lacks replay proof, and that MV3 extensions MUST remain metadata-only under ADR-009.
- **Meta Ads** splits reporting across Graph Insights API (with delayed attribution revisions), independent `/campaigns`–`/ads`–`/adcreatives` metadata, Lead Ads webhooks/backfill, native UI CSV exports, and comparative ELT/warehouse connectors (Airbyte Facebook Marketing, BigQuery Data Transfer).
- **TikTok Ads** splits reporting across synchronous/asynchronous `report/integrated/get` (30-day partitions), `/campaign/get` metadata (Smart+ / Spark Ads), Instant Forms, Ads Manager scheduled CSV exports (which may require user-authenticated download — never assume an emailed link is auto-downloadable), and comparative ELT (Airbyte TikTok Marketing).

## 2. Decision

Adopt a **Shared Adaptive Acquisition Control Plane** built on existing North Start canonical stores and sync/job ledgers (no Kafka, no new external data warehouse, no extra orchestration service):

1. **Per-Stream Route Registry (`AdaptiveRouteRegistry`):** Every `(provider, accountOrResource, objectType, routeFamily)` is registered explicitly with `fieldCoverage`, `allowedScope`, `acquisitionMode` (`backfill`, `ongoing_events`, `on_demand_enrichment`, `reconciliation`, `manual_import`), `qualificationState` (`QUALIFIED_OFFLINE`, `QUALIFIED_LIVE`, `RESEARCH_ONLY`, `UNSUPPORTED`, `SUSPENDED`, `DENIED`, `EXPIRED`), `freshnessTargetMinutes`, `retentionPolicy`, `costEstimate`, `rateLimitBehavior`, `replaySupport`, `authorityPrecedence`, `lastSuccessAt`, and `lastFailureReason`.
2. **Deterministic Policy Engine (`AdaptivePolicyEngine`):**
   - Selects ONLY routes that are qualified for the active execution mode (`offline/synthetic` vs `live`), within the workspace's active authorization, scope, non-expired credentials, and budget.
   - Prioritizes `ongoing_events` > `on_demand_enrichment` > `gap_repair` > `bounded_backfill` over full repeated crawls.
   - **AI Agent Governance:** AI agents query canonical data only and may emit a structured `AdaptiveJobProposal` (e.g., to repair a missing date partition or enrich unnamed campaigns). The deterministic policy engine validates every proposal; AI can NEVER grant permissions, bypass budgets, or select `RESEARCH_ONLY`/`DENIED`/`EXPIRED`/`UNSUPPORTED` transports.
3. **Strict Permission & Privacy Boundaries:**
   - Transport alternatives are NEVER permission bypasses.
   - **Private WebSocket protocols** (Pancake Phoenix `pages:<page>`) remain **`RESEARCH_ONLY`** — zero production/operational scheduling, zero cookie/session-token extraction.
   - **Browser Companion / Hybrid Browser Runtime (`MV3`)** strictly preserves **ADR-009** (metadata-only capture, explicit operator consent, zero raw DOM/message body/media scraping without a separate approved data-processing contract; official UI export preferred over DOM scraping; zero CAPTCHA/MFA bypass).
   - **Managed/OSS ELT (Airbyte, BigQuery Transfer) & Downstream Destinations (Google Sheets, Lark Base):** Evaluated as comparative / future options only — they inherit upstream API permissions, cannot replace authorization, and require license/security/cost approval before activation.
4. **Cross-Route Immutability, Zero Double-Counting & Visible Conflicts (`CrossRouteReconciler`):**
   - Every observation retains an immutable source receipt per delivery, field-level provenance (`field -> routeId + receiptId + authorityPrecedence`), `occurredAt` (source time), and `ingestedAt`.
   - Identical observations arriving via multiple routes (e.g., Webhook + REST backfill, or REST Insights + Bulk CSV export) merge provenance (`observedViaRoutes[]`) with **ZERO double-counting**.
   - Conflicting values across routes are persisted explicitly as **`CONFLICT_VISIBLE`** (never silently overwritten) and resolved only under explicit authority precedence / business semantics.
   - Partial, denied, expired, schema-drifted, and missing-partition states are persisted explicitly; completeness is reported as **`UNKNOWN`** whenever an upstream denominator cannot be verified.

## 3. Consequences

- **Positive:** Independent per-route qualification (an unavailable webhook or blocked provider never stalls Native CRM or other qualified routes); deterministic gap repair; provable parity across route families; full auditability.
- **Trade-offs:** Slightly higher metadata tracking per observation (`observedViaRoutes`, `fieldProvenance`, `conflictRecords`), offset by eliminating duplicate crawl spend and silent data corruption.
- **Preserved Holds:** Does not alter `docs/canonical/**`, `OD-02B`, `OD-02C`, `OD-03`, `OD-04`, `OD-06`, `OD-07-W2`, `OD-08`, `OD-10`, or `CRED-2026-12-17-MCP-01`.
