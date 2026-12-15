# Commercial Core Capability Closure Matrix (§7–§14, §47)

**Date:** 2026-12-16 ICT

## 1. Delivered & Engineering-Verified Commercial Core

| Domain | Scope | Maturity | Evidence |
|---|---|---|---|
| **Native CRM Core** | Organizations, Customers, Contact Points, Leads, Deals, General Sales & Education/Telesales Starter Kits (shared core, zero hardcoded Education terms in General Sales) | **M5** | Mandatory UI-only Playwright E2E + Option B live UAT (`owner-demo-general-sales`, `owner-demo-education-telesales`) |
| **Product, Pricing, Quotes & Direct Orders (W1)** | Product catalog, immutable price revisions (`057`/`059`), versioned quotes (`064`/`066`), direct customer orders + line items, W1 commerce dialog | **M5** | G6 W1 Commerce E2E + Option B live runtime |
| **Customer 360, Inbox & Daily Work Center** | Unified Customer Directory, Inbox protected conversations, `PilotWorkItem` Daily Work Center, Manager Cockpit, Universal Copilot Drawer (`Trợ lý AI`) | **M4/M5** | `CustomerDirectoryPage.tsx`, `InboxPage.tsx`, `TasksPage.tsx`, `UniversalCopilotDrawer.tsx` |
| **Workspace Onboarding — Digest Key Auto-Provisioning (`H3-OPS-01`)** | Optional `CONTENT_DIGEST_MASTER_KEY_BASE64` deterministic per-workspace HKDF fallback (`hkdf-v1`) for newly onboarded workspaces, preserving every existing explicit key in `CONTENT_DIGEST_KEYS_JSON` untouched | **M3** | `configured-content-digester.ts`, `eval03-commercial-reliability.spec.ts` |

## 2. Bounded Executable Design Specs Pending Explicit Owner Ratification (HOLD Preserved)

### W2 — Commercial Finance & Receivables (`OD-07-W2` HOLD — Zero Unapproved Schema Changes)
- **Target Bounded Scope:** `crm_payment_obligation` (linked to `crm_order`, installment schedule, due date, currency), `crm_payment_allocation` (append-only partial/full allocations against verified payment evidence), Maker–Checker corroboration status, aging buckets (`current`, `1-30d`, `31-60d`, `61-90d`, `90d+`), and governed collection `PilotWorkItem` triggers.
- **Explicit Exclusions:** No General Ledger, no double-entry accounting ERP, no statutory tax engine.
- **Profile Alignment:** Education tuition installment schedules vs General Sales B2B milestone invoices on one shared `crm_payment_obligation` model.

### W3 — Fulfillment & Customer Success (`OD-08` HOLD — Zero Unapproved Schema Changes)
- **Target Bounded Scope:** `crm_fulfillment_handoff` (Sales-to-Delivery handoff linked to Order/Customer), configurable payment-gate policy (`allow_before_full_payment` for B2B/installment tuition), delivery milestones (Education cohort/class enrollment or General Sales onboarding milestones), renewal/repeat episode tracking, and Customer Success health signals.
- **Explicit Exclusions:** No full WMS, no full LMS, no ERP inventory accounting.
