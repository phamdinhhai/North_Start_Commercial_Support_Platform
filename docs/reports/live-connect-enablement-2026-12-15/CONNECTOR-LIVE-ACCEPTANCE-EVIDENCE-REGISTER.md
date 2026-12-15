# Connector Live Acceptance Evidence Register (`G-CONNECT-01` .. `G-CONNECT-13`)

**Date:** 2026-12-15 ICT  
**Truthful Live Verification Count:** **`0 / 17`** (`0` live read-only verified · `0` operationally verified)  
**Policy:** Loopback fixtures, synthetic emulators, and rendered UI panels are **NEVER** counted as live verification (`G-CONNECT-07`..`G-CONNECT-13` stay `PENDING_OWNER_ACTIVATION` until genuine authorized live execution evidence is recorded).

---

## 1. Gate Definitions

| Gate | Requirement |
|---|---|
| `G-CONNECT-01` | Runtime policy & scoped read-only allowlist guard verified (fail-closed when disabled/expired/unlisted) |
| `G-CONNECT-02` | Connector registry, auth strategy, credential schema & read-only capability boundaries verified |
| `G-CONNECT-03` | Integration Center UI preparation, method switching, write-only App Config & zero-secret-storage verified |
| `G-CONNECT-04` | Encrypted credential custody (`AES-256-GCM`), key rotation, and zero secret echo verified |
| `G-CONNECT-05` | Synthetic / protocol-faithful end-to-end connect → discover → sync → destination persistence verified |
| `G-CONNECT-06` | Revocation, reconnect, and retained-history safety verified in offline/PG tests |
| `G-CONNECT-07` | **LIVE:** Real provider authentication succeeds on authorized local runtime (`ws-pilot-owner`) |
| `G-CONNECT-08` | **LIVE:** Real resource discovery & explicit binding succeeds (Page / Ad Account / Customer / Advertiser) |
| `G-CONNECT-09` | **LIVE:** Bounded initial read-only sync succeeds with truthful counts & `completeness: UNKNOWN` |
| `G-CONNECT-10` | **LIVE:** Persisted data reads back cleanly in Product destination UI (`/inbox`, `/leads`, `/ads`) |
| `G-CONNECT-11` | **LIVE:** Recurring / second sync proves idempotency & duplicate suppression without corruption |
| `G-CONNECT-12` | **LIVE:** Error recovery, expiry, and revocation kill-switch verified against live connection |
| `G-CONNECT-13` | **OWNER:** Owner signs off live business usability walkthrough on `:3000` |

---

## 2. Per-Wave Gate Status Matrix

| Wave | Priority Connector(s) | `G-CONNECT-01..06` (Offline / Synthetic / PG / UI) | `G-CONNECT-07..12` (Authorized Live Read-Only) | `G-CONNECT-13` (Owner Sign-Off) | Blocking Gate |
|---|---|---|---|---|---|
| **`P0-A`** | `pancake-page-token-api`, `pancake-remote-mcp` | **PASS** *(Vitest + PG16 + FE contract)* | `PENDING_OWNER_ACTIVATION` | `PENDING` | Owner approval of `SCOPED-LIVE-READ-ACTIVATION-DECISION-PACKAGE.md` + Pilot Page ID & Token |
| **`P0-B`** | `meta-lead-ads-oauth` | **PASS** *(Vitest + PG16 + `GR02-E-05` fixed)* | `PENDING_OWNER_ACTIVATION` | `PENDING` | Owner scoped activation + Page Token or Meta Dev Mode App |
| **`P0-C`** | `meta-ads-mcp`, `meta-system-user-token`, `meta-ads-oauth` | **PASS** *(Vitest + PG16 + `GR02-E-04` fixed)* | `PENDING_OWNER_ACTIVATION` | `PENDING` | Owner scoped activation + Employee System User Token (`ads_read`) & Ad Account ID |
| **`P0-D`** | `google-ads-oauth`, `google-ads-service-account` | **PASS** *(Vitest + PG16 + Sept 2026 optional `developerToken` fixed)* | `PENDING_OWNER_ACTIVATION` | `PENDING` | Owner scoped activation + Google Cloud OAuth Client or Service Account |
| **`P0-D (MCP)`** | `google-ads-mcp` | **PASS (Synthetic)** | `BLOCKED_EXTERNAL_INFRA` | `PENDING` | External operator-hosted HTTPS Google Ads MCP Sidecar (`GR02-E-07` part 2) |
| **`P0-E`** | `tiktok-ads-mcp`, `tiktok-ads-oauth` | **PASS** *(Vitest + PG16 + `GR02-E-01` & `tt-ads-mcp-layer`/`flat` verified)* | `PENDING_OWNER_ACTIVATION` | `PENDING` | Owner scoped activation + TikTok Bearer Token (`mcp:tt4b`) or HTTPS `PUBLIC_BASE_URL` |
| **Secondary** | `pancake-pos-api`, `pancake-pos-mcp`, `zalo-oa-oauth` | **PASS** *(Vitest + PG16)* | `NOT_IN_P0_WAVE` | `PENDING` | Deferred after `P0-A..E` |
| **Deferred / Restricted** | `hubspot-*` (2), `zalo-personal-companion` (1) | **PASS (Policy/Deferred Guard)** | `PROHIBITED / DEFERRED` | `N/A` | HubSpot deferred (`Native CRM First`); Zalo Personal policy-restricted |
