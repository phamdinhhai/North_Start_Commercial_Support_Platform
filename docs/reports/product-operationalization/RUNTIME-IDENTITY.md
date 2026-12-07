# Runtime Identity — North Start Commercial Support Platform

**Captured:** 2026-12-07

## 1. Git & Build Identity

| Field | Value |
|---|---|
| Active integration candidate worktree | `D:/AI-for-Enterprise/ns-integrated-candidate` |
| Active branch | `candidate/integrated-ads-j02-j01` |
| Current HEAD (before operationalization commits) | `4e7ba38fed19b1b675782d6a0c806fd5171568d3` |
| Remote `origin/candidate/integrated-ads-j02-j01` | `db446ee4f8801deff6184f31141adb1a894d9e6b` |
| CI-tested SHA (Run `47756586280`) | `db446ee4f8801deff6184f31141adb1a894d9e6b` |
| Executable `product/` tree (`4e7ba38` == `db446ee`) | `91b8101dc61ed2a2621c86504f3ea9c871a1caf8` |
| Executable `frontend/` tree (`4e7ba38` == `db446ee`) | `f19d002d08c26c157745cc8a432ab6fc8f729e89` |
| Database migrations present | `001_domain` through `038_tiktok_ads_sync_stream` (38 migrations) |
| Protected `main` worktree (`D:/AI-for-Enterprise/North_Start_Commercial_Support_Platform`) | `a6babf7` (untouched; contains pre-existing dirty/untracked files) |
| Canonical worktree (`D:/AI-for-Enterprise/ns-ep-1202`) | `integration/product-rebaseline-20261203` @ `1414fe4` (untouched; dirty TikTok spec preserved) |

## 2. Local Running Process Check

- Checked local listening ports (`3000`, `3001`, `3410`, `3420`, `3440`, `4173`, `5173`, `5174`, `5432`, `55432`, `55445`, `8080`): **no North Start backend or frontend server is currently running** in this session.
- Shared local PostgreSQL port `55432` and retained lane `55445` are **not used** for mutable tests.

## 3. Runtime Identity Exposure in Product

To prevent version/environment confusion between tested, integrated, and running builds, safe read-only runtime identity is exposed via:
- `GET /v1/health` (service version + runtime classification + build SHA when provided via `APP_BUILD_SHA` / `GITHUB_SHA`, never secrets).
- `GET /v1/auth/session` (safe `runtimeMode`, `authMode`, `buildVersion` metadata alongside session state, `Cache-Control: no-store`).
- `SettingsPage` (`/#/settings`) under **"Thông tin hệ thống & Phiên bản"**.
