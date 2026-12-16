# AI-Native Platform Architecture

**Date:** 2026-12-16 ICT
**Operating Philosophy:** Human-led · Agent-assisted · Automation-driven · Evidence-grounded.

## 1. Unified 5-Layer AI Architecture (Zero Competing Stacks)

1. **Product Experience Layer (Embedded & Universal):**
   - `UniversalCopilotDrawer.tsx`: Global context-aware drawer in `Layout.tsx` passing active route, role, and entity scope to `POST /v1/ai-center/copilot/ask`.
   - `AiCenterPage.tsx` + `AiGatewayAndOpsPanel.tsx` + `AiCenterProposalInbox.tsx`: Workforce catalog, durable run traces, proposal approval inbox, AgentOps telemetry, skill catalog, and Model Gateway governance.
   - Embedded module surfaces: `AiCopilotPanel.tsx` (Inbox/Lead), `CustomerIntelligenceSection.tsx` (Customer 360), `SalesDailyIntelligenceCard.tsx` (Tasks), `ManagerOpsCopilotCard.tsx` (Operations), `AutomationAiDraftCard.tsx` (Automation Studio).
2. **Orchestration, Skills & Typed Tool Layer:**
   - `COMMERCIAL_SKILL_REGISTRY` (`commercial-skill-registry.ts`): 12 versioned reusable skills (`R0_READ` / `R1_PROPOSAL`) shared across Copilot, Durable Agents, and Automation.
   - `CommercialToolRegistryService`: Strict allowlisted input keys, server-side RBAC, I-09 Lead/Workspace isolation, zero arbitrary SQL/shell/network access.
   - `DurableAgentRuntimeService`: Multi-step persistent runs (`agent_run`, `agent_step`, `agent_action_proposal`), idempotent `PilotWorkItem` materialization, and **Unified Kill-Switch** (`H3-SEC-01`, `409 KILL_SWITCH_ACTIVE`).
3. **Reliability & Evidence Sufficiency Layer (§21):**
   - `evaluateEvidenceSufficiency` (`evidence-sufficiency-gate.ts`): Pre-generation gate distinguishing `SUFFICIENT_APPROVED`, `INSUFFICIENT_EVIDENCE`, `STALE_KNOWLEDGE`, `RESTRICTED_EVIDENCE`, `CONTRADICTORY_EVIDENCE`, and `POLICY_VIOLATION`.
   - Post-generation output/citation verification in `copilot-model-assist.ts` + safe fallback in `ai-sales-copilot.service.ts` (never degrades policy/citation rejection into unsupported lexical output).
4. **Provider-Agnostic Model Gateway Layer (§17–§18):**
   - `AiModelGatewayService`: Capability registry (`deterministic_local`, `openai_compatible`, `anthropic_compatible`, `google_gemini`, `local_ollama`), task-to-model routing, circuit breaker (opens after 3 failures, half-open after 60s), cost caps, PII redaction boundary (`model-pii-redaction.ts`), and Admin emergency AI disable control.
5. **Canonical Evidence & Storage Layer:**
   - PostgreSQL durable stores (`agent_run`, `agent_step`, `agent_action_proposal`, `ai_model_budget_reservation`, `workspace_knowledge_document`, `pilot_work_item`) + append-only audit trails (I-05).

## 2. Clean Architecture Enforcement

- Verified by `npm run architecture:check:strict` (**PASS, 0 findings**): `application/` never imports `infra/`; all persistence and model providers sit behind ports.
