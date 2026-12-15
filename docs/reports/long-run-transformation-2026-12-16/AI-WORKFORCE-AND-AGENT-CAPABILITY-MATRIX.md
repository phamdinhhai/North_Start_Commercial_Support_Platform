# AI Workforce & Agent Capability Matrix

**Date:** 2026-12-16 ICT

## 1. Active Durable Agents (`DurableAgentRuntimeService`)

| Agent ID | Display Name | Effect Class | Allowed Roles | Backing Tools & Skills | Kill-Switch Enforced | Status |
|---|---|---|---|---|---|---|
| `AG-06_SALES_FOLLOWUP_AGENT` | Sales Daily Brief & Follow-up | `R1_PROPOSAL` | `admin`, `manager`, `sales` | `pilot.list_authorized_leads`, `workitem_prioritize`, `followup_plan` -> emits `follow_up_work_item` proposals | **YES (`409 KILL_SWITCH_ACTIVE`)** | **M4/M5** |
| `AG-03_MANAGER_OPS_COPILOT` | Manager Ops Copilot | `R0_READ` | `admin`, `manager` | `ops.read_manager_exceptions`, `report_explain`, `data_quality_inspect` | **YES (`409 KILL_SWITCH_ACTIVE`)** | **M4** |
| `AG-04_CUSTOMER_INTELLIGENCE` | Customer Intelligence 360 | `R1_PROPOSAL` | `admin`, `manager`, `sales` | `crm.read_customer_360`, `customer_context_assemble`, `deal_analyze` -> emits `quote_follow_up` proposals | **YES (`409 KILL_SWITCH_ACTIVE`)** | **M4** |
| `AG-09_KNOWLEDGE_STEWARD` | Knowledge Steward | `R1_PROPOSAL` | `admin`, `manager` | `assist.draft_kb_steward_proposal`, `data_quality_inspect` -> emits `kb_review_reminder` proposals | **YES (`409 KILL_SWITCH_ACTIVE`)** | **M4** |

## 2. Portfolio Mapping to §24 Target Capabilities (Zero Duplicate Agents)

- **Sales Copilot & Conversation Intelligence (`AIJ-B`, `AIJ-C`, `AIJ-F`):** Powered by `AiSalesCopilotService` + `evidence-sufficiency-gate.ts` + `copilot-signal-extractors.ts` (Education & General Sales shared core).
- **Universal Commercial Copilot (`AIJ-A`, `AIJ-D`, `AIJ-E`, `AIJ-G`, `AIJ-H`):** Powered by `UniversalCopilotService` (`POST /v1/ai-center/copilot/ask`) + `UniversalCopilotDrawer.tsx`.
- **Marketing & Ads Intelligence:** Connected read-only via External Platform V2 (`meta-ads-mcp`, `tiktok-ads-mcp`, `google-ads-oauth`) -> `/ads` readback (`limit=500..2000`, zero-spend & truthful `null`).
- **Collection Assistant & Fulfillment Assistant:** Explicitly mapped as **GATED (`M0`)** pending `OD-07-W2` and `OD-08` ratification.

## 3. AgentOps Observability (`GET /v1/ai-center/agentops`)

Tracks workspace-scoped `totalRuns`, `completedRuns`, `failedRuns`, `proposalsByStatus` (`pending_review`, `approved`, `rejected`, `executed`, `cancelled`), `approvalRate`, `executionRate`, and real-time `killSwitchActive` posture inside `AiGatewayAndOpsPanel.tsx`.
