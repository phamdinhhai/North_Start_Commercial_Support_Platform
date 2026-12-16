# PDX Design System Contract

**Date:** 2026-12-16 ICT  
**Scope:** North Start Frontend (`frontend/src/`) — single React 19 + Tailwind CSS v4 + shadcn/ui + lucide-react stack (zero second UI framework).

## 1. Visual Token Contract (`frontend/src/styles.css`)

| Semantic Token | CSS Variable | Value | Usage |
|---|---|---|---|
| Primary Action & Active Nav | `--primary` | `#2457D6` | Primary buttons, active tab underline, active nav text |
| Primary Soft Tint | `--accent` / `--secondary` | `#EEF4FF` / `#EEF3FE` | Active sidebar item pill, active thread/row selection |
| Primary Ink | `--foreground` | `#17233B` | Page headings, primary table text, KPI values |
| Canvas Background | `--background` | `#F5F7FB` | Application canvas behind white surface cards |
| Card / Panel Surface | `--card` | `#FFFFFF` | Content panels, drawers, tables, dialogs |
| Subtle Border | `--border` | `#E2E8F0` | 1px calm card & table hairlines |
| Secondary / Muted Text | `--muted-foreground` | `#52627A` | Metadata, helper text, secondary timestamps |
| AI Intelligence Accent | `--intelligence` / `--intelligence-soft` | `#0D9488` / `#ECFDF5` | Teal left-bordered AI brief, draft suggestion, evidence & rules banners |
| Semantic Status | `--success` / `--warning` / `--danger` | `#15803D` / `#B45309` / `#B91C1C` | Approved/reconciled, draft/partial/pending, overdue/kill-switch/error |
| Typography | `--font-sans` | `"Inter Variable", ui-sans-serif, system-ui, sans-serif` | Full Vietnamese diacritics support via `@fontsource-variable/inter` |

## 2. Reusable Primitive Inventory

| Primitive | Source File | Purpose & Constraints |
|---|---|---|
| `PageHeader`, `MetricStrip`, `StatusChip`, `CompactToolbar`, `DisclosureSection`, `PermissionRecoveryNotice` | `frontend/src/design-system/components.tsx` | Core layout headers, KPI strips, semantic chips, collapsible progressive disclosure |
| `AiIntelligenceBanner` | `frontend/src/design-system/pdx-primitives.tsx` | Unified `#0D9488` left-bordered AI surface for Executive Brief, Customer Brief, Draft Suggestion, Evidence & Limits, AI Citation Rules, Execution Authority |
| `SparkLineChart` | `frontend/src/design-system/pdx-primitives.tsx` | Pure SVG responsive multi-series line chart (`#2457D6` / `#0D9488`) with horizontal gridlines, axes, legend, and native `<title>` hover tooltips |
| `DataCoveragePanel` | `frontend/src/design-system/pdx-primitives.tsx` | Honest source completeness & reconciliation status panel (`Đã nhập` / `Đang đối soát` / `UNKNOWN`) |
| `StageStepper` | `frontend/src/design-system/pdx-primitives.tsx` | 4-stage commercial pipeline progress bar (`completed`, `current`, `upcoming`) |
| `SyncProgressBar` | `frontend/src/design-system/pdx-primitives.tsx` | Accessible `role="progressbar"` bound/discovered resource ratio bar backed by real API counts |

## 3. Navigation, Route Aliases & Role Visibility Map

- **Shell (`frontend/src/app/Layout.tsx`):** Compact `h-8` sidebar items so all role-authorized workspaces fit cleanly above the fold at `1366×768`; fixed `initialsOf()` so `"Nguyễn Hải (Owner)"` renders `"NH"` (not `"N("`); widened header identity trigger (`max-w-80`) and clear `Không gian minh họa` badge when running in synthetic classification.
- **Role-Aware RBAC (`frontend/src/design-system/navigation.ts`):** Preserves 100% of existing RBAC visibility rules (Viewer restricted from Operations/Integrations/Tasks/Customers; Sales restricted from Operations/Reports/Integrations; Admin/Manager full access).
- **Backward-Compatible Route Aliases (`frontend/src/App.tsx`):** Preserves every canonical route (`/`, `/inbox`, `/leads`, `/customers`, `/pipeline`, `/products`, `/tasks`, `/ads`, `/reports`, `/intelligence`, `/ai-center`, `/operations`, `/knowledge`, `/integrations`, `/settings`) AND adds seamless `<Navigate replace>` redirects for PDX aliases (`/home`, `/sales`, `/marketing`, `/work`, `/analytics`, `/ai`, `/automation`, `/admin`).

## 4. Non-Negotiable Guardrails Enforced by Tests
- Every TypeScript/TSX file under `frontend/src/` strictly `< 500` lines (`w3-native-crm-ux.test.mjs`).
- Permanent §24 Account-First UX Non-Regression Gate (`epx-redesign.test.mjs`): zero single-select resource pickers, zero forbidden protocol jargon, zero browser secret storage in integration modules.
- Copilot thread persistence (`copilot-thread-store.ts`) uses `sessionStorage` strictly keyed by `workspaceId + userId`, storing zero secrets/tokens and capped at 12 threads × 20 turns.
- Fail-closed protected Inbox context (`protected-conversation-context.test.mjs` live Chrome CDP test): 403/409 clears stale messages inline without leaking prior conversation data.
