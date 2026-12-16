# AI Embedded Journey Acceptance Matrix

**Date:** 2026-12-16 ICT

## 1. Crosswalk of Existing & §33 AI Vertical Slices

| Journey ID | Crosswalk | Surface / Route | Backend Service & Endpoint | Action Boundary | Verification Status |
|---|---|---|---|---|---|
| **AIJ-A — Sales Daily Intelligence** | `AG-06`, `AIJ-01` | `/tasks` (`SalesDailyIntelligenceCard`), Global Copilot Drawer (`Trợ lý AI`) | `DurableAgentRuntimeService.runSalesDailyBrief`, `POST /v1/ai-center/copilot/ask` | `R1_PROPOSAL` -> Human approval -> `PilotWorkItem` | **M4/M5** (Playwright + Unit + EVAL-03) |
| **AIJ-B — Conversation Copilot** | `J05` | `/inbox`, `/leads/:id` (`AiCopilotPanel`) | `AiSalesCopilotService.analyzeConversation` + Evidence Sufficiency Gate | `R1_PROPOSAL` (I-03 draft-only; autoSendForbidden) | **M4** (EVAL-01 140/140, EVAL-02, EVAL-03) |
| **AIJ-C — Lead Qualification** | `J05` | `/leads/:id` (`AiCopilotPanel`) | `AiSalesCopilotService.analyzeLead` + `copilot-signal-extractors.ts` | Advisory-only (`advisoryOnly: true`) | **M4** (General Sales & Education profiles verified) |
| **AIJ-D — Customer Intelligence** | `AG-04` | `/customers` (`CustomerIntelligenceSection`), Global Copilot Drawer | `CommercialIntelligenceAgentsService.generateCustomerIntelligence` | `R1_PROPOSAL` (quote follow-up proposal) | **M4** (Unit + UI) |
| **AIJ-E — Manager Operations** | `AG-03` | `/operations` (`ManagerOpsCopilotCard`), Global Copilot Drawer | `CommercialIntelligenceAgentsService.generateManagerOpsBrief` | `R0_READ` (Admin/Manager only; Sales/Viewer -> 403) | **M4** (Unit + UI + RBAC negative tests) |
| **AIJ-F — Knowledge-Grounded Sales Advisor** | `KB-01` | `/inbox`, `/leads/:id`, Global Copilot Drawer | `KnowledgeService.search` + `evaluateEvidenceSufficiency` | Safe abstention on insufficient/stale/restricted/injected queries | **M3/M4** (EVAL-01 + EVAL-02 + EVAL-03) |
| **AIJ-G — Commercial Data Assistant** | New §33 | Global Copilot Drawer (`UniversalCopilotDrawer.tsx`) | `POST /v1/ai-center/copilot/ask` | `R0_READ` over deterministic authorized queries | **M3** (EVAL-03 + Frontend contract & build) |
| **AIJ-H — Marketing Intelligence** | External V2 | `/ads` + Global Copilot Drawer | `PgLiveAdsReportingAdapter` (`limit=500..2000`, truthful `null`) + Copilot | `R0_READ` (zero campaign mutations) | **M3** (Live data pending Owner connect Dec 16) |
| **AIJ-I — Quote & Deal Assistant** | `AG-04` + W1 | `/customers`, `/ai-center` | `AG-04` accepted-quote detection + W1 immutable pricing catalog | Advisory-only (AI never invents prices/discounts) | **M4** |
| **AIJ-J — Intelligent Follow-up Automation** | `AUT-T03` + §37 | `/operations` (`WorkflowAutomationTab`, `AutomationAiDraftCard`), `/ai-center` | `POST /v1/automation/draft-from-prompt` + `DurableAgentRuntimeService` + Unified Kill-Switch | Strictly draft-only until explicit activation + Dry-Run | **M3** (EVAL-03 + Frontend contract & build) |
