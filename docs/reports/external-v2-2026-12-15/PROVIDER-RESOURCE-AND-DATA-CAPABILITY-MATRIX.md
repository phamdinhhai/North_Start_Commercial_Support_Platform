# Provider Resource & Data Capability Matrix

**Date:** 2026-12-15 ICT

## 1. Account-First Discovery, Multi-Resource Selection & Product Destination Mapping

| Platform | Connector(s) | Auto-Discovered Resource Type | Pagination & Scale Support | Manual Resource ID Required? | Multi-Resource Bulk Activation | Sync Cadence & Window | Product Destination Surface |
|---|---|---|---|---|---|---|---|
| **Meta Ads** | `meta-ads-mcp`, `meta-ads-oauth`, `meta-system-user-token` | Meta Ad Accounts (`act_*`), currency, timezone, MCP eligibility | `limit=50`, up to 8 pages (400 accounts); reporting `MAX_PAGES=20`, readback `limit=500..2000` | **NO** (auto-discovered; optional override only) | **YES** (`activate-bulk` up to 50 accounts/batch) | Initial 7/30/90d + recurring worker | `/ads` (Quảng cáo & Chiến dịch) + Attribution |
| **TikTok Ads** | `tiktok-ads-mcp`, `tiktok-ads-oauth` | TikTok Advertisers (`advertiser_id`, name) | Paginated advertiser discovery; reporting `MAX_PAGES=20` | **NO** (1-click OAuth DCR discovers advertisers) | **YES** (`activate-bulk`) | Initial 7/30/90d + recurring worker | `/ads` (Quảng cáo & Chiến dịch) |
| **Google Ads** | `google-ads-oauth`, `google-ads-service-account`, `google-ads-mcp` | Accessible Google Ads Customers (10-digit CID) + MCC hierarchy | Accessible customers list + enrichment | **NO** for OAuth (auto-discovered); optional MCC Login Customer ID | **YES** (`activate-bulk`) | Initial 7/30/90d + recurring worker | `/ads` (Quảng cáo & Chiến dịch) |
| **Pancake Chat** | `pancake-page-token-api`, `pancake-remote-mcp` | Pancake Pages (Facebook, Zalo, Instagram, Web) | Full `/api/v1/pages` categorized discovery (`activated` + `inactivated`) & MCP `list_pages` | **NO** (Account Token or MCP OAuth discovers all Pages & auto-derives narrow Page Tokens) | **YES** (`connect-account` & `activate-bulk`) | Bounded conversation pagination + thread fetch + recurring sync | `/inbox` (Hộp thư đa kênh) + `/customers` (Khách hàng 360) |
| **Meta Lead Forms** | `meta-lead-ads-oauth` | Facebook Pages & Leadgen Forms | Page discovery + per-page token derivation | **NO** (auto-discovered via Meta OAuth) | **YES** (`activate-bulk`) | Initial + recurring polling | `/leads` (Khách tiềm năng + Pre-lead review) |
| **Pancake POS** | `pancake-pos-api`, `pancake-pos-mcp` | Pancake POS Shops (`shop_id`) | Shop list discovery via API Key / MCP | Optional (auto-discovered via MCP) | Supported per shop | Initial + recurring POS observation sync | `/customers` (Khách hàng 360 — POS context only, never auto-booked revenue) |
| **Zalo OA** | `zalo-oa-oauth` | Zalo Official Account (`oa_id`) | OA profile discovery post-OAuth | **NO** (auto-discovered) | **YES** (`activate-bulk`) | Initial + recurring sync | `/inbox` (Hộp thư đa kênh) |

## 2. Data Completeness & Honesty Guarantees (§24)

- **Zero-Spend Campaigns Preserved:** Meta & TikTok MCP report parsers keep active/zero-spend campaigns instead of dropping rows with `spend = 0`.
- **No Metric Fabrication (`null` vs `0`):** Missing spend, impressions, clicks, or reach remain `null` (never coerced to `0`), preserving Invariant I-08 (`UNKNOWN` visible) and I-12 (no fabrication).
- **No Silent Readback Truncation:** `pg-live-ads-reporting.adapter.ts` replaced hardcoded `LIMIT 100` with configurable bounded pagination (`limit` default 500, max 2000, plus `offset`).
- **Truthful Sync Counts:** Sync outcomes report exact `recordsAcquired`, `recordsPersisted`, `newlyAdmitted`, `duplicates`, `failedRecords`, and `completeness: 'UNKNOWN'` where upstream provider totals are not guaranteed exhaustive.
