# NORTH START â€” AI AGENT, SKILL AND TOOL REGISTRY

**Executable SHA:** `2b8aa34da17d9cf58ed83c813858c15cf5acdd67`

## 1. Durable AI Agents (6 Operational Agents)

| Agent ID | Role Scope | Execution Mode | Primary Output | Durable Runtime & Worker |
|----------|------------|----------------|----------------|--------------------------|
| `CORE_BRAIN` | `admin`, `manager`, `sales`, `viewer` (tool-filtered) | `MODEL_ASSISTED` (when gateway-enabled) | Evidence-grounded multi-tool Vietnamese answer (`I-03` draft-only) | `agent_run` + `agent_step` + SSE stream |
| `AG-03_MANAGER_OPS_COPILOT` | `admin`, `manager` | `DETERMINISTIC_RULES` | Workspace ops exceptions, SLA & KB brief + draft proposals | `DurableAgentRuntimeService` + `sync-worker.ts` |
| `AG-04_CUSTOMER_INTELLIGENCE` | `admin`, `manager`, `sales` (I-09) | `DETERMINISTIC_RULES` | Customer 360 commercial brief + unconverted quote proposals | `DurableAgentRuntimeService` |
| `AG-05_MARKETING_INTELLIGENCE` | `admin`, `manager` | `DETERMINISTIC_RULES` | Multi-currency Ads performance & anomaly draft proposals | `MarketingIntelligenceAgentService` + `sync-worker.ts` |
| `AG-06_SALES_FOLLOWUP_AGENT` | `admin`, `manager`, `sales` (I-09) | `DETERMINISTIC_RULES` | Daily Sales brief + `follow_up_work_item` proposals | `DurableAgentRuntimeService` + `sync-worker.ts` |
| `AG-09_KNOWLEDGE_STEWARD` | `admin`, `manager` | `DETERMINISTIC_RULES` | KB draft/expiry audit + `kb_review_reminder` proposals | `DurableAgentRuntimeService` + `sync-worker.ts` |

## 2. Unified Authorized Tool Fabric (13 Tools)

| # | Tool ID | Effect Class | Allowed Roles | Required Capability | Core Brain Eligible |
|---|---------|--------------|---------------|---------------------|---------------------|
| 1 | `crm.read_lead_context` | `R0_READ` | `admin`, `manager`, `sales` | `crm:lead_read_assigned` | Yes |
| 2 | `crm.read_customer_360` | `R0_READ` | `admin`, `manager`, `sales` | `crm:lead_read_assigned` | Yes |
| 3 | `crm.search_customers` | `R0_READ` | `admin`, `manager`, `sales` | `crm:lead_read_assigned` | Yes |
| 4 | `kb.search_approved` | `R0_READ` | `admin`, `manager`, `sales`, `viewer` | `ai:copilot_use` | Yes |
| 5 | `ops.read_manager_exceptions` | `R0_READ` | `admin`, `manager` | `inbox:manage_sla` | Yes |
| 6 | `ops.read_data_quality` | `R0_READ` | `admin`, `manager`, `sales`, `viewer` | `ai:copilot_use` | Yes |
| 7 | `ops.read_work_queue` | `R0_READ` | `admin`, `manager`, `sales` | `crm:lead_read_assigned` | Yes |
| 8 | `ads.read_campaign_summary` | `R0_READ` | `admin`, `manager`, `sales`, `viewer` | `ads:read` | Yes |
| 9 | `inbox.read_conversation_summary` | `R0_READ` | `admin`, `manager`, `sales` | `inbox:read_assigned` | Yes |
| 10 | `revenue.read_intelligence` | `R0_READ` | `admin`, `manager` | `revenue:read` | Yes |
| 11 | `assist.draft_qualification_proposal` | `R1_PROPOSAL` | `admin`, `manager`, `sales` | `ai:copilot_use` | No (proposal workflow only) |
| 12 | `assist.draft_followup_proposal` | `R1_PROPOSAL` | `admin`, `manager`, `sales` | `ai:copilot_use` | No (proposal workflow only) |
| 13 | `assist.draft_kb_steward_proposal` | `R1_PROPOSAL` | `admin`, `manager` | `ai:copilot_use` | No (proposal workflow only) |

> Every tool rejects forbidden tenant/actor override keys (`workspaceId`, `tenantId`, `actorUserId`, `role`), enforces `listAuthorizedToolsAsync()` dynamic capability denials BEFORE LLM prompt assembly, and enforces server-side `AuthContext` isolation.

## 3. Versioned Commercial Skill Registry (12 Executable Skills)

All 12 skills in `COMMERCIAL_SKILL_REGISTRY` (`conversation_summarize`, `commercial_extract`, `intent_classify`, `lead_qualify`, `customer_context_assemble`, `product_match`, `knowledge_draft_reply`, `followup_plan`, `deal_analyze`, `workitem_prioritize`, `report_explain`, `data_quality_inspect`) are versioned (`1.0`), role-scoped, and dynamically ranked per request via `selectRelevantSkillsForTask(question, role, 3)` so Core Brain loads only the top task-relevant procedures.
