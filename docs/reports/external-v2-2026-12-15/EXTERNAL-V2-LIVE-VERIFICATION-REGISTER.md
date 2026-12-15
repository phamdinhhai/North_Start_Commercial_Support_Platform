# External Platform V2 — Live Verification Register

**Date:** 2026-12-15 ICT
**Truthful Live Verification Count:** `0/14` live-verified end-to-end (unchanged until Owner executes live auth + initial sync on the promoted External V2 build).

## 1. Distinction of Verification States

- **CONFIG_ENABLED:** Runtime has `PROVIDER_EXECUTION_MODE=live` (`16/17` connectors `enabled_live` on currently running Option B `c19f4bdd95d0`).
- **ENGINEERING_VERIFIED_IN_CANDIDATE:** External V2 fixes (Waves A–E + migration `069`) verified via unit, contract, build, isolated PG migration rehearsal, and Hosted CI on `candidate/gr02-trains-ad-batch3`.
- **LIVE_VERIFIED:** Requires actual Owner credential entry / OAuth consent against real upstream provider + discovered resources + initial sync persisted & read back in North Start product UI.

## 2. Priority Platform Live Readiness Register

| Platform | Running `:3000` (`c19f4bd`) Status | External V2 Candidate Status | Live Endpoint / Discovery Evidence Collected | Owner Prerequisite to Turn LIVE_VERIFIED |
|---|---|---|---|---|
| **Meta Ads** (`meta-ads-mcp` / `meta-system-user-token` / `meta-ads-oauth`) | `CONFIG_ENABLED` — failed `502` on `c19f4bd` due to 256 KB `tools/list` cap | `ENGINEERING_VERIFIED_IN_CANDIDATE` (2 MiB cap + catalog cache + paginated >12 accounts + multi-select) | Live `502` reproduced from `task-5938.log`; >256 KB catalog & pagination proven in unit/MCP tests | Promote External V2 build -> paste Employee System User Token (no OAuth app needed) OR configure Meta OAuth App -> select Ad Accounts -> run initial sync |
| **TikTok Ads** (`tiktok-ads-mcp` / `tiktok-ads-oauth`) | `CONFIG_ENABLED` — OAuth callback succeeded at TikTok but discarded token on Layered/Flat discovery failure | `ENGINEERING_VERIFIED_IN_CANDIDATE` (Flat primary + governed Layered + DCR isolated from Marketing App + durable grant BEFORE discovery + Retry Discovery + 307 redirect handling + auto-refresh) | Live `307` probe on `business-api.tiktok.com/open_mcp/oauth/token/` & `0`-grant PG state reproduced | Promote External V2 build -> click 1-click **Tiếp tục với TikTok** (zero app setup!) -> select 1..N Advertisers -> run initial sync |
| **Pancake Chat** (`pancake-page-token-api` / `pancake-remote-mcp`) | `CONFIG_ENABLED` — invalid token returned `401` and logged Owner out; MCP lacked OAuth 2.1 DCR | `ENGINEERING_VERIFIED_IN_CANDIDATE` (HTTP `422` isolation + Account-First multi-page `connect-account` + auto Page Token derivation + Pancake MCP OAuth 2.1 DCR) | Live probe confirmed `https://mcp.pancake.biz/.well-known/oauth-authorization-server` advertises `/authorize`, `/token`, `/register` | Promote External V2 build -> click 1-click **Tiếp tục với Pancake** (MCP OAuth) OR paste Pancake Account Token -> check Pages -> click **Kết nối các Trang đã chọn** |
| **Google Ads** (`google-ads-oauth` / `google-ads-service-account` / `google-ads-mcp`) | `CONFIG_ENABLED` (needs Workspace Google Cloud OAuth App or Service Account) | `ENGINEERING_VERIFIED_IN_CANDIDATE` (multi-select Customers + MCC optional + unified token refresh; no Developer Token required post-09/2026) | OAuth flow & refresh verified in unit + PG suites | Promote External V2 build -> enter Workspace Google Cloud Client ID/Secret in UI -> click **Tiếp tục với Google Ads** -> select Customers |
| **Meta Lead Forms** (`meta-lead-ads-oauth`) | `CONFIG_ENABLED` (needs Workspace Meta App) | `ENGINEERING_VERIFIED_IN_CANDIDATE` (multi-select Pages + per-page derived tokens) | Verified in `meta-lead-ads-connector.service.spec.ts` | Enter Workspace Meta App in UI -> click **Tiếp tục với Meta** -> select Pages |
| **Pancake POS** (`pancake-pos-api` / `pancake-pos-mcp`) | `CONFIG_ENABLED` | `ENGINEERING_VERIFIED_IN_CANDIDATE` (422 error isolation + POS readback context) | Verified in `pancake-pos-connector.service.spec.ts` | Enter Shop API Key (`X-Api-Key`) -> discover & connect Shop |
| **Zalo OA** (`zalo-oa-oauth`) | `CONFIG_ENABLED` (needs Workspace Zalo OA App) | `ENGINEERING_VERIFIED_IN_CANDIDATE` (multi-resource OAuth + token refresh) | Verified in `zalo-oa-connector.service.spec.ts` | Enter Workspace Zalo OA App -> complete OAuth |
| **Zalo Personal** (`zalo-personal-companion`) | `POLICY_RESTRICTED` | `POLICY_RESTRICTED` (unchanged) | Local Companion only | Separate policy approval |
| **HubSpot** (`hubspot-*`) | `DEFERRED` | `DEFERRED` (unchanged) | Native CRM First | Deferred to optional migration milestone |

## 3. Operational Runtime Protection Note (§33)

The live running Option B release (`D:\ns-runtime\releases\c19f4bdd95d0\`, `c19f4bdd95d0daf13db84374a3425e15808587c7`) was **NOT mutated in-place**. Promoting the External V2 candidate requires:
1. Hosted CI 4/4 green on the exact candidate SHA.
2. Pre-069 backup of `north_start_op` + immutable release directory build (`D:\ns-runtime\releases\<newSha12>\`) + additive migration `069` + clean daemon cutover (preserving `c19f4bdd95d0` as instant rollback).
