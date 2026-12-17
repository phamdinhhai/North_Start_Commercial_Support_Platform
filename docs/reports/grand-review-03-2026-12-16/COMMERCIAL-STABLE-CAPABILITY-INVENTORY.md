# Commercial Stable Capability Inventory & Server Enforcement Matrix (§3)

**Profile Flag:** `NORTH_START_CAPABILITY_PROFILE=commercial_stable`  
**Enforcement Architecture:** Fail-closed Fastify `onRequest` allowlist (`product/src/infra/runtime/commercial-stable-http.ts`) + NestJS conditional module composition (`product/src/app.module.ts`) + startup configuration conflict validation (`product/src/infra/runtime/runtime-capability-profile.ts`) + standalone worker launch refusal (`product/src/scripts/sync-worker.ts`) + truthful `/v1/auth/session` capability flags & frontend disabled UI (`Layout.tsx`, `AiCenterPage.tsx`, `UniversalCopilotDrawer.tsx`).

---

## 1. Server-Blocked Capability Classes (ALL 9 Classes — Verified `403 { code: "CAPABILITY_DISABLED" }`)

| # | Capability Class | Server Module Composition | Blocked Route / Entry Point Examples | Enforcement Result |
|---|---|---|---|---|
| 1 | **Universal Copilot** | `AiSalesCopilotModule` excluded | `POST /v1/ai-center/copilot/ask`, `POST /v1/ai/copilot/ask` | HTTP `403 CAPABILITY_DISABLED` before handler |
| 2 | **Embedded AI** | `AiSalesCopilotModule` & `ConversationDraftController` excluded | `POST /v1/copilot/analyze-lead`, `POST /v1/assist/conversations/draft`, `POST /v1/copilot/conversations/:id/analyze` | HTTP `403 CAPABILITY_DISABLED` before handler |
| 3 | **AI Workforce & Agents** | `DurableAgentRuntimeService` not composed | `GET /v1/ai-center/runs/:id`, `POST /v1/ai-center/agents/run`, `POST /v1/agents/proposals/:id/approve` | HTTP `403 CAPABILITY_DISABLED` + DI throws |
| 4 | **Typed Tools & Internal Skill Runner** | Excluded from DI container | `POST /v1/ai-center/skills/run`, `POST /v1/ai/tools/execute` | HTTP `403 CAPABILITY_DISABLED` before handler |
| 5 | **Persisted AI Artifact / Thread History** | `copilot_thread_history` routes blocked (data preserved in DB) | `GET/DELETE /v1/ai-center/copilot/threads`, `/threads/:id` | HTTP `403 CAPABILITY_DISABLED` |
| 6 | **Automation Triggers & Rules** | `WorkflowAutomationModule` not composed | `GET /v1/automation/rules`, `POST /v1/automation/evaluate`, `/dry-run`, `/kill-switch` | HTTP `403 CAPABILITY_DISABLED` + DI throws |
| 7 | **Background Workers & Startup Flags** | `validateCommercialStableConfig()` + `assertSyncWorkerAllowed()` | `WORKFLOW_AUTOMATION_WORKER_ENABLED=true`, non-empty `WORKFLOW_AUTOMATION_WORKER_WORKSPACES`, `ASSERTION_DELIVERY_ENABLED=true`, `sync-worker.ts` launch | Startup throws `CAPABILITY_PROFILE_CONFIG_CONFLICT` / `CAPABILITY_DISABLED` |
| 8 | **Model Gateway** | Excluded & `MODEL_PROVIDER_MODE` must be `disabled` | `GET/POST /v1/ai-center/gateway/policy`, `MODEL_PROVIDER_MODE=openai_compatible` | HTTP `403 CAPABILITY_DISABLED` / startup refusal |
| 9 | **Alternative API Entry Points & Unreviewed Routes** | Default-deny `onRequest` hook | `POST /v1/internal/assertion-delivery`, `POST /v1/ads/mcp/query`, `POST /v1/integrations/accounts/connect`, `POST /v1/integrations/sync`, `POST /v1/conversations/:id/draft`, `GET /v1/crm/future-unreviewed`, `POST /v1/ads/reporting` | HTTP `403 CAPABILITY_DISABLED` |

---

## 2. Authorized Commercial Core Capabilities (Verified Active & Unbroken)

| Domain | Allowed Routes (Exact Allowlist) | Status |
|---|---|---|
| **Health & Readiness** | `GET /health`, `/health/readiness`, `/v1/health`, `/v1/health/readiness` | `200 OK` |
| **OIDC Auth & Workspace RBAC** | `GET /v1/auth/login`, `/callback`, `/session` (returns `capabilityProfile: "commercial_stable"` + `capabilities`), `POST /v1/auth/logout`, `/logout-sso`, `/invitation-login`, `/v1/workspace/invitations/*`, `/v1/workspace/memberships/*` | `200 / 201` |
| **Native CRM & Customer 360** | `/v1/crm/profile*`, `/catalog*`, `/intake`, `/import/*`, `/customers*`, `/leads/:id/context`, `/deals*`, `/starter-kits*`, `/branches`, `/smart-views*`, `/bulk/stage-move`, `/reports/funnel`, `/organizations*`, `/identity/*`, `/pos-orders` | `200 / 201` |
| **Pilot Leads & Daily Work** | `/v1/pilot/queue`, `/leads*`, `/assignees`, `/manager-exceptions`, `/lifecycle/leads/:id/export` | `200 / 201` |
| **Attention & SLA** | `/v1/attention/obligations*`, `/policy`, `/leads/:id/obligations` | `200 / 201` |
| **W1 Commerce (Quotes / Orders / Payments)** | `/v1/revenue/orders*`, `/quotes*`, `/payments/:id/corroborate`, `/intelligence` | `200 / 201` |
| **Read-Only Connected Commercial Data** | `GET /v1/ads/reporting`, `GET /v1/dashboard/summary`, `GET /v1/source-integrations/connections`, `/conversations*`, `/leads/:id/evidence`, `/source-links*`, `/linked-evidence`, `GET /v1/integrations/catalog`, `/eligibility` | `200 OK` |
| **Knowledge Governance** | `/v1/knowledge/documents*`, `/search`, `/approve`, `/tombstone` | `200 / 201` |

---

## 3. Frontend Capability Visibility & Verification
- `GET /v1/auth/session` returns explicit `capabilityProfile: 'commercial_stable'` and `capabilities` map.
- `Layout.tsx` displays a read-only `Commercial Stable` status pill, hides the Universal Copilot drawer trigger, and marks AI/Automation surfaces disabled without firing 403 fetches on page load.
- `AiCenterPage.tsx` and `UniversalCopilotDrawer.tsx` render a calm Vietnamese explanation of server-enforced `CAPABILITY_DISABLED` without issuing blocked network calls.
- Verified via `product/src/infra/runtime/commercial-stable-http.spec.ts` (all 9 blocked classes + Commercial Core positive routes + startup/worker refusal) and `frontend` 119/119 contract tests.
