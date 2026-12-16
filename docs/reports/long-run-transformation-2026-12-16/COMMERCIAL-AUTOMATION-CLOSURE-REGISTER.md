# Commercial Automation Closure Register (§35–§37)

**Date:** 2026-12-16 ICT

## 1. Delivered Automation Capabilities & Unified Governance

| ID | Capability | Backend & UI Anchor | Authority & Safety Invariant | Status |
|---|---|---|---|---|
| `AUT-T01` | Unassigned Lead & Unaccepted Handoff Alerts | `workflow-automation.service.ts`, `WorkflowAutomationTab.tsx` | Creates canonical `PilotWorkItem` + append-only audit; preserves `DIST-POL-04` explicit acceptance | **M4** (Deployed) |
| `AUT-T02` | Attention SLA Breach (`600s/900s`) & Overdue Internal WorkItem Escalation | `pg-workflow-evaluators.ts`, migration `055`–`056` | Workspace working-time policy (`Asia/Ho_Chi_Minh`, Mon–Sat 08:30–18:00); zero external auto-send | **M4** (Deployed) |
| `AUT-T03` | Sync Schedule Degradation + AI Proposal Review Loop | `DurableAgentRuntimeService`, `AiCenterProposalInbox.tsx` | Human approval + optimistic version check + idempotent `PilotWorkItem` execution | **M4** (Deployed) |
| **`H3-SEC-01`** | **Unified Global Kill-Switch across Automation & AI Agent Runtime (§29)** | `WorkflowAutomationService.isKillSwitchActive` -> `DurableAgentRuntimeService.assertNotKillSwitched` | Turning on Automation Global Kill-Switch OR AI Gateway Emergency Pause immediately halts Agent runs and proposal executions (`409 KILL_SWITCH_ACTIVE`) | **M3** (Verified in `EVAL-03`) |
| **`AUT-NL-01`** | **Natural-Language AI Workflow Draft Generator (§37)** | `POST /v1/automation/draft-from-prompt` (`automation-nl-draft.ts`) + `AutomationAiDraftCard.tsx` | Strictly `draftOnly: true`, `activated: false`; requires explicit Admin/Manager review, Dry-Run, and Save | **M3** (Verified in `EVAL-03` + Frontend 114/114) |

## 2. Preserved Automation Safeguards

- Recurring scheduler window deduplication (`056_automation_occurrence_integrity`) preserved.
- `OD-03` historical duplicate WorkItem repair (`acceptance-general-9d39aa63`) remains **HOLD** untouched.
- External outbound messaging or campaign mutation remains strictly forbidden (I-03).
