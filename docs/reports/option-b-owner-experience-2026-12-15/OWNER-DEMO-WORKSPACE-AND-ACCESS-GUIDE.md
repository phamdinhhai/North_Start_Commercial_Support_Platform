# Owner Demo Workspaces & Role Access Guide

**Date:** 2026-12-15 ICT
**Runtime:** `http://127.0.0.1:3000/v1/app/` (exact Option B SHA `c19f4bdd95d0daf13db84374a3425e15808587c7`)
**Identity Provider:** Local Keycloak `http://127.0.0.1:8081/realms/north-start` (OIDC PKCE S256)

> **Security Hygiene Notice:** Synthetic demo passwords are generated randomly and stored **exclusively outside Git** in `D:\ns-runtime\owner-demo-credentials.local.txt`. No password, token, or session secret is included in this document or in repository history.

---

## 1. Workspace Isolation Architecture

All synthetic demonstration data is strictly isolated from `ws-pilot-owner` and from any future live workspace (`owner-live-commercial`), with separate ADR-009 per-workspace HMAC digest keys in `.runtime-local/runtime.env`:

| Workspace ID | Display Name | Starter Kit | Data Classification | Purpose |
|---|---|---|---|---|
| `ws-pilot-owner` | North Start Pilot Workspace | Existing pilot profile | Existing local operational | Preserved completely untouched |
| `owner-demo-general-sales` | `[SYNTHETIC DEMO] General Sales — North Start B2B` | `general_sales_default` (5 stages, no level codes) | **100% Synthetic Demo** | Evaluate B2B SaaS / services native CRM, W1 quotes/orders, AI Center, Automation |
| `owner-demo-education-telesales` | `[SYNTHETIC DEMO] Education & Telesales — Học viện Sashi` | `education_telesales_sashi` (7 stages L0–L8, 2 campus branches) | **100% Synthetic Demo** | Evaluate high-velocity admissions, Sashi L0–L8 delay/cancel gates, tuition orders, AI Center |
| `owner-live-commercial` *(Proposed — not yet created)* | Dedicated Live Commercial Workspace | Owner choice | **Real Live Read-Only Pilot** | Recommended clean workspace once Owner authorizes Wave `P0-A` (`SCOPED-LIVE-READ-ACTIVATION-DECISION-PACKAGE.md`) |

---

## 2. Accounts & Live-Verified Role Access Matrix

| Email / Username | Role | Workspaces Granted | Keycloak Subject UUID | Credentials Location |
|---|---|---|---|---|
| `owner@northstart.local` | **`admin`** | `ws-pilot-owner`, `owner-demo-general-sales`, `owner-demo-education-telesales` | `96c8d8f9-1f16-4efd-a6fa-8d92c1f7a57e` | Owner's existing local Keycloak password |
| `demo-admin@northstart.local` | **`admin`** | `owner-demo-general-sales`, `owner-demo-education-telesales` | `5bdcaf0d-a58a-4cee-bd19-83ce52f25e65` | `D:\ns-runtime\owner-demo-credentials.local.txt` |
| `demo-manager@northstart.local` | **`manager`** | `owner-demo-general-sales`, `owner-demo-education-telesales` | `ef28b2db-25ae-40ce-b6fe-d8174eaf865d` | `D:\ns-runtime\owner-demo-credentials.local.txt` |
| `demo-sales@northstart.local` | **`sales`** | `owner-demo-general-sales`, `owner-demo-education-telesales` | `16ceb435-5eb6-4710-bef2-2197a1eb8081` | `D:\ns-runtime\owner-demo-credentials.local.txt` |
| `demo-viewer@northstart.local` | **`viewer`** | `owner-demo-general-sales`, `owner-demo-education-telesales` | `cc8b00e0-0957-4afd-9017-6d40d752c1ec` | `D:\ns-runtime\owner-demo-credentials.local.txt` |

---

## 3. Live-Verified Seeded Data Inventory (All Seeded via Real HTTP APIs)

| Capability / Entity | `owner-demo-general-sales` | `owner-demo-education-telesales` |
|---|---|---|
| **Starter Kit & Pipeline** | `general_sales_default` (5 stages: `new_inquiry` -> `won_claimed` / `lost_closed`) | `education_telesales_sashi` (7 stages: `c3_l0_new` -> `l8_completed_won`) |
| **Campus Branches** | Disabled (`branchesEnabled=false`) | `2` branches (`HN_CG` Cầu Giấy, `HCM_Q3` Quận 3) |
| **Product / Course Catalog** | `4` B2B products + immutable v2 price revisions (`CRM-CORE-ANNUAL`, `IMPL-ONBOARD-PRO`) | `6` Education courses + immutable v2 tuition price revision (`JLPT-N3-EXPRESS`) |
| **Customers & Contact Points** | `7` Customers (phone + email normalized/masked) | `6` Prospective Students (phone + email normalized/masked) |
| **Leads (Split Ownership for I-09)** | `7` Leads (Sales-owned + Admin-owned for I-09 isolation) | `6` Leads (4 Sales-owned + 2 Admin-owned for I-09 isolation) |
| **Deals Across Stages** | `7` Deals (incl. `won_claimed`, `proposal_sent`, `qualified` with `delay` sub-status) | `6` Deals (incl. `l8_completed_won`, `l6_deposit_pending`, `l2_assessment` with `Chờ hỏi phụ huynh` delay) |
| **Quotes (W1 Versioned)** | `3` Quotes (`draft`, `issued`, `converted` from accepted) | `3` Tuition Quotes (`draft`, `issued`, `converted` from accepted) |
| **Orders (W1 Itemized)** | `2` Orders (1 converted from Quote + 1 **Direct Customer Order** with NO Lead) | `2` Orders (1 converted Tuition Order + 1 **Direct Customer Order** at desk) |
| **Payments & Corroboration** | `1` Corroborated (`52,000,000 VND`) + `1` Claimed/Uncorroborated (`15,000,000 VND`) | `1` Corroborated (`9,000,000 VND`) + `1` Claimed/Uncorroborated (`3,000,000 VND`) |
| **Daily Work Center Queue** | `4` WorkItems (incl. 1 overdue, 1 AI-executed, 2 follow-ups) | `4` WorkItems (incl. 1 overdue, 1 AI-executed, 2 follow-ups) |
| **Knowledge Base Documents** | `4` Docs (`3` Approved + `1` Draft Q1 promo) | `4` Docs (`3` Approved + `1` Draft Q1 schedule) |
| **AI Center Durable Runs** | `5` Runs (`AG-06`, `AG-03`, `AG-04`, `AG-09`) with append-only step traces | `4` Runs (`AG-06`, `AG-03`, `AG-04`, `AG-09`) with append-only step traces |
| **AI Center Action Proposals** | `9` Proposals (`pending_review: 5`, `approved: 2`, `executed: 1`, `rejected: 1`) | `8` Proposals (`pending_review: 4`, `approved: 2`, `executed: 1`, `rejected: 1`) |
| **Automation Runs** | `1` Evaluation Run persisted | `1` Evaluation Run persisted |

---

## 4. How to Switch Roles Cleanly Without Browser Session Confusion

1. Use **separate browser profiles** (or an Incognito window) when testing `demo-sales`, `demo-manager`, or `demo-viewer` alongside `owner@northstart.local`.
2. To switch workspaces within the same user session, click the workspace selector or navigate directly to:
   - `http://127.0.0.1:3000/v1/auth/login?workspace=owner-demo-general-sales`
   - `http://127.0.0.1:3000/v1/auth/login?workspace=owner-demo-education-telesales`
   - `http://127.0.0.1:3000/v1/auth/login?workspace=ws-pilot-owner`
3. Every browser mutation enforces HttpOnly session cookie + `Origin` check + `X-CSRF-Token` validation (verified live: missing CSRF header fails closed with `403 CSRF_REQUIRED`).
