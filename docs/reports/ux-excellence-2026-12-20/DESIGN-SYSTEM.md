---
name: LosaCRM / North Start Enterprise Design System
description: Calm, high-clarity commercial operations interface in Impeccable Operate mode.
colors:
  canvas-surface: "#eff3f7"
  surface-subtle: "#f4f7fb"
  surface-card: "#ffffff"
  ink-primary: "#18273a"
  ink-muted: "#52657a"
  border-default: "#dce4ed"
  border-input: "#ccd8e5"
  action-cobalt: "#285bd1"
  action-cobalt-soft: "#e7efff"
  action-cobalt-ink: "#244fa8"
  nav-deep-navy: "#162a43"
  nav-active-slate: "#2c4f78"
  nav-border: "#243b57"
  nav-ink: "#c7d6e5"
  intelligence-teal: "#146760"
  intelligence-soft: "#edf8f6"
  status-success: "#136342"
  status-success-soft: "#e4f4ec"
  status-warning: "#8a4d08"
  status-warning-soft: "#fff0d6"
  status-danger: "#a52b28"
  status-danger-soft: "#fde9e7"
typography:
  page-title:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  section-title:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.35
  kpi-figure:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "-0.02em"
    fontFeature: "tnum"
  body:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.35
rounded:
  chip: "5px"
  control: "8px"
  panel: "10px"
  workspace: "16px"
spacing:
  tight: "8px"
  base: "16px"
  section: "20px"
  page: "clamp(1rem, 3vw, 1.75rem)"
components:
  button-primary:
    backgroundColor: "{colors.action-cobalt}"
    textColor: "{colors.surface-card}"
    rounded: "{rounded.control}"
    padding: "6px 14px"
    height: "32px"
  card-panel:
    backgroundColor: "{colors.surface-card}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.panel}"
    padding: "16px 20px"
  status-chip:
    rounded: "{rounded.chip}"
    padding: "2px 8px"
---

# Design System: LosaCRM / North Start Commercial Platform

## Overview

**Creative North Star: "The Precision Commercial Ledger"**

LosaCRM operates strictly in **Impeccable Operate Mode**: every authenticated workspace serves daily commercial operators (`sales`, `manager`, `admin`, `viewer`) completing high-stakes work across acquisition, omnichannel conversations, Customer 360 records, pipeline progression, revenue reconciliation, and governed AI drafts. Precision, scanability, earned familiarity, and strict commercial truth outrank decorative flair.

The interface separates persistent wayfinding (anchored deep-navy rail `#162a43`) from calm neutral working surfaces (`#eff3f7` canvas, `#ffffff` elevated panels, `#f4f7fb` subtle wells). Visual hierarchy relies on crisp Inter Variable typography, tabular numerals, deliberate proximity, and disciplined semantic color — never rainbow card stripes, eyebrow kickers, nested bordered cards, or developer enum leakage.

**Key Characteristics:**
- Anchored deep-navy navigation shell with zero redundant chrome and single-scroll viewport discipline (`h-svh overflow-hidden` root with single `<main overflow-y-auto>`).
- Single primary Cobalt CTA (`#285bd1`) per surface; secondary row actions use quiet outline/ghost buttons so attention never fractures into competing blue walls.
- Honest commercial state vocabulary (`frontend/src/design-system/terminology.ts`): Vietnamese business language with explicit `Chưa cấu hình`, `Chưa xác định`, `Chưa có mẫu số`, and `Chỉ đề xuất · Không tự gửi` states instead of fake zeros or raw enums.

## Colors

Restrained neutral base anchored by deep-navy navigation, single Cobalt primary action, and reserved semantic status hues.

### Primary
- **Action Cobalt** (`#285bd1`): Primary page CTA, active underline tab, focus ring, interactive links, and text selection accent.
- **Cobalt Soft** (`#e7efff` / `#244fa8`): Active filter segments, selection highlights, and subtle hover tints.

### Secondary
- **Intelligence Teal** (`#146760` / `#edf8f6`): Reserved exclusively for governed AI drafts, evidence banners, and Copilot surfaces (I-03 draft-only boundary).

### Neutral
- **Deep Navy Rail** (`#162a43`): Persistent left sidebar surface; active nav pill uses `#2c4f78` with subtle `ring-1 ring-white/10`.
- **Canvas Mist** (`#eff3f7`) and **Elevated Card** (`#ffffff`) with **Slate Ink** (`#18273a`), **Muted Slate** (`#52657a`), and **Crisp Hairline** (`#dce4ed`).

### Semantic Status
- **Success Emerald** (`#136342` on `#e4f4ec`), **Warning Amber** (`#8a4d08` on `#fff0d6`), **Danger Crimson** (`#a52b28` on `#fde9e7`), **Info Cobalt** (`#244fa8` on `#e7efff`).

### Named Rules
**The Single Primary Action Rule.** Never stack identical solid Cobalt primary buttons down every row of a data table; reserve solid primary fills for the single top-level task CTA (`+ Kết nối mới`, `+ Tạo Khách hàng 360`, `+ Tạo cơ hội`).

**The Calm Metric Rule.** KPI cards never wear decorative rainbow top borders (`border-t-[3px]`) or false-positive green hints on neutral counts; semantic border/text tinting is earned strictly by `danger`, `warning`, or `success` state.

## Typography

**Body / UI / Data Font:** `Inter Variable`, self-hosted via `@fontsource-variable/inter` (full Vietnamese diacritic coverage), `antialiased`, `text-wrap: balance` on `h1–h3`, `text-wrap: pretty` on body copy.

### Hierarchy
- **Page Title (`h1`)** (700, `22px`, `1.25`, `-0.02em`): Single page headline per route; zero eyebrow/kicker labels above it.
- **Section Title (`h2`/`h3`)** (600, `15px–16px`, `1.35`): Card and panel headers, right-aligned actions via flex `CardHeader`.
- **KPI Figure** (700, `24px`, `1.0`, `-0.02em`, `tabular-nums`): Crisp aligned figures across MetricStrip and provider workspaces.
- **Body & Table Cells** (400/500, `13px–14px`, `1.45–1.5`): High-density scanability with `tabular-nums` on every currency, count, and timestamp column.
- **Micro Labels & Chips** (500/600, `11px–12px`, `1.35`): Status chips, table headers, and compact metadata; `font-mono` strictly reserved for short codes/IDs inside tooltips or technical disclosures.

## Layout

- **Shell:** Fixed-height application shell (`h-svh overflow-hidden`) with collapsible sidebar (`256px` / `48px` icon mode), compact `48px` top bar (breadcrumb, `Ctrl K` palette, Copilot toggle, Account menu), and single scrolling `<main>` container — preventing double scrollbars and bottom viewport clipping.
- **Breakpoints:** Mobile `<768px` (single column, `16px` input floor preventing iOS zoom, collapsible Inbox/AI rails), Tablet `768px–1023px` (2-column grids), Desktop `1024px–1920px+` (multi-column workspaces, full-height 3-pane Inbox with collapsible queue & Customer 360 panes).
- **Spacing Rhythm:** 4px base scale (`gap-2` tight controls, `gap-3`/`gap-4` card grids, `space-y-5` major section rhythm); wizard forms constrained (`max-w-3xl mx-auto`) to eliminate sprawling empty horizontal voids.

## Elevation & Depth

Tonal surface separation (`#eff3f7` canvas → `#ffffff` cards → `#dce4ed` 1px borders) leads; shadows stay whispered and directional (`0 1px 2px rgb(15 36 67 / 0.03)` on panels, `shadow-lg` exclusively on floating popovers and modal dialogs). Zero decorative blur halos or hard offset shadows.

## Shapes

- `5px` for `StatusChip`, `8px` for buttons/inputs/selects, `10px` for standard cards/tables/toolbars, `16px` for flagship provider workspace panels (`ProviderResourcePortfolio`) and dialogs.
- Full subtle borders (`1px solid var(--border)`) replace all one-sided accent bars (`border-l-2`, `border-l-[3px]`, `border-t-[3px]`).

## Components

- **PageHeader** (`design-system/components.tsx`): Single `h1`, optional concise business description, optional status meta, right-aligned primary action. Never renders kickers/eyebrows.
- **MetricStrip** (`design-system/components.tsx`): Responsive 3–5 column KPI row with flat semantic borders, tabular numerals, and neutral hints unless semantically elevated.
- **EntityPicker** (`design-system/EntityPicker.tsx`): RBAC-scoped `<SearchableLeadPicker>` and `<SearchableCustomerPicker>` replacing raw UUID inputs in CRM deals, Lead links, Inbox evidence, and AI Workforce.
- **ProviderResourcePortfolio** (`modules/integrations/ProviderResourcePortfolio.tsx`): Reference clean single-surface provider workspace — horizontal provider selector, 3-tile metric strip, divided acquisition-route list with per-route settings, and flat selected-resource list with per-resource route binding (zero nested scrollbars).
- **AiIntelligenceBanner** (`design-system/pdx-primitives.tsx`): Full-bordered soft teal container (`#edf8f6`) with Sparkles icon — zero side-tab bar.
- **SparkLineChart** (`design-system/pdx-primitives.tsx`): Pure SVG responsive trend chart with compact formatted Y-axis ticks (`14M`, `500K`) and padded left gutter (`padL=48`).

## Do's and Don'ts

### Do:
- **Do** use `formatShortCode()` (trailing suffix on prefixed native IDs like `ttm_...`), `formatPipelineName()`, and `formatStageLabel()` from `design-system/terminology.ts`.
- **Do** put `min-w-0` on every grid/flex form column and `w-full min-w-0` on every `<select>` inside dialogs to prevent horizontal overlap at all widths and 200% zoom.
- **Do** consolidate empty-zero reporting states into a single actionable empty-by-cause diagnostic with a direct workflow link.
- **Do** verify rendered screens at `1280px`, `1440px`, `1920px`, `390px`, and `320px` with real DOM bounding-box checks.

### Don't:
- **Don't** render eyebrow/kicker labels above page headings or one-sided accent bars (`border-l-2`, `border-l-[3px]`, `border-t-[3px]`) on rounded containers.
- **Don't** nest bordered cards inside bordered cards or place admin policy forms above daily operational queues.
- **Don't** use `animation-duration: 0.01ms !important` globally under `prefers-reduced-motion`; preserve brief state feedback transitions (`75ms`).
- **Don't** expose raw developer enums (`OPEN_UNSCHEDULED`, `DETERMINISTIC_RULES`, `PilotWorkItem`, raw `advertisers/.../campaigns/...` paths) as primary operator copy.
