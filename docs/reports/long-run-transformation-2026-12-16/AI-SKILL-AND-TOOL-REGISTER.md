# AI Skill & Typed Commercial Tool Register

**Date:** 2026-12-16 ICT
**Source of Truth:** `product/src/application/assist/commercial-skill-registry.ts` & `product/src/application/assist/commercial-tool-registry.service.ts`
**HTTP Discovery Endpoint:** `GET /v1/ai-center/skills` (role-filtered server-side)

## 1. Reusable Commercial Skill Registry (12 Versioned Skills — §25)

| Skill ID | Version | Category | Effect Class | Evidence Gate Required | Allowed Roles | Reusable Across |
|---|---|---|---|---|---|---|
| `conversation_summarize` | 1.0 | perception | `R0_READ` | No | admin, manager, sales | copilot, agents, automation |
| `commercial_extract` | 1.0 | perception | `R0_READ` | No | admin, manager, sales | copilot, agents, automation |
| `intent_classify` | 1.0 | perception | `R0_READ` | No | admin, manager, sales | copilot, agents, automation |
| `lead_qualify` | 1.0 | intelligence | `R1_PROPOSAL` | **Yes** | admin, manager, sales | copilot, agents, automation |
| `customer_context_assemble` | 1.0 | intelligence | `R0_READ` | No | admin, manager, sales | copilot, agents |
| `product_match` | 1.0 | intelligence | `R0_READ` | **Yes** | admin, manager, sales | copilot, agents |
| `knowledge_draft_reply` | 1.0 | drafting | `R1_PROPOSAL` | **Yes** | admin, manager, sales | copilot, agents |
| `followup_plan` | 1.0 | operations | `R1_PROPOSAL` | No | admin, manager, sales | copilot, agents, automation |
| `deal_analyze` | 1.0 | intelligence | `R0_READ` | No | admin, manager, sales | copilot, agents, automation |
| `workitem_prioritize` | 1.0 | operations | `R0_READ` | No | admin, manager, sales | copilot, agents |
| `report_explain` | 1.0 | intelligence | `R0_READ` | No | admin, manager, sales, viewer | copilot, agents |
| `data_quality_inspect` | 1.0 | data_quality | `R1_PROPOSAL` | No | admin, manager | copilot, agents, automation |

## 2. Typed Commercial Tool Security Controls (§26)

- Every tool validates strictly allowlisted input keys (rejecting unknown keys / `workspaceId` / `role` / `__proto__` overrides with `400`).
- Every tool enforces server-resolved `AuthContext` RBAC and I-09 Lead/Workspace scoping outside any model prompt.
- Zero arbitrary SQL, shell execution, unrestricted MCP write tools, or raw outbound HTTP requests are exposed to AI agents.
