# CP-5 · First model qualification and activation proposal

**Decision pending.** Keep `MODEL_PROVIDER_MODE=disabled` in the shared pilot runtime. The first qualification candidate is OpenAI `gpt-6-luna` for Vietnamese, KB-grounded reply drafts and internal handoff briefs in one controlled workspace. The model offers Chat Completions and structured output. Record the exact revision returned by the vendor and repeat qualification on model changes. [Vendor model contract](https://developers.openai.com/api/docs/models/gpt-6-luna)

## Engineering prerequisites

- Adapt and qualify the request contract before a vendor run. The current adapter sends `max_tokens` and `temperature: 0`. Verify the selected Chat Completions model with `max_completion_tokens`, explicit `reasoning_effort: none`, bounded JSON output and matching cost telemetry. Run a schema/timeout test against the exact adapter payload. [Current adapter](../../../product/src/infra/assist/http-model-provider.ts) · [Chat Completions contract](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) · [Vendor deployment checklist](https://developers.openai.com/api/docs/guides/deployment-checklist)
- Bind model execution to the approved workspace, eligible lead/conversation scope and eligible queue before the provider call. The current Nest module creates one deployment-wide model provider, so a shared-deployment environment switch alone cannot enforce the rollout cohort. Require a fail-closed workspace/queue gate with negative tests, or qualify in an isolated deployment containing solely the approved scope. [Module wiring](../../../product/src/scripts/ai-sales-copilot.module.ts)
- Exclude payment disputes, health/legal conversations, minors without approved consent and personal identifiers. Use minimized evidence excerpts and active, approved, same-workspace KB revisions. Keep only aggregate latency, token/cost and result-code telemetry. Keep drafts and corrections lead-scoped, audited and reviewed by a human.
- Record Legal/Privacy approval for DPA, subprocessors, data location, retention and training settings. Confirm the project's approved retention controls before customer context can leave the runtime; vendor eligibility and account settings require verification. Use a dedicated vendor project and key via the runtime secret manager. [Vendor data controls](https://developers.openai.com/api/docs/guides/your-data)

## Qualification and pilot gate

1. Run the offline Copilot rubric with all 10 dimensions passing. Add blinded manual review of factual claim-to-citation alignment, readability and whether the draft honors the customer request. The automated harness uses fixtures and a stubbed HTTP transport. [Rubric](../../../product/src/application/assist/ai-copilot-quality-eval.spec.ts)
2. After authorization for paid API use, compare the deterministic baseline and the qualified model on 20 fabricated conversations across both workspace profiles. Record two reviewers' scores independently and adjudicate differences. Require zero PII, tenant, citation, or unauthorized-state breaches; require at least 18/20 correctly grounded, actionable drafts where the KB supports a draft. Log verdicts and case IDs only.
3. Require explicit Owner scope approval, a hard vendor project/key spend cap, a daily operating allowance enforced before dispatch and alerts tested below the agreed ceiling. The application estimate and post-call observations describe application accounting. Vendor controls govern billed spend. Proposed initial limits for approval are 512 output tokens, one concurrent request and an eight-second timeout with deterministic fallback. [Owner checklist](owner-policy-ratification-package.md) · [Vendor spend controls](https://developers.openai.com/api/docs/guides/spend-limits)
4. After all gates pass, admit at most five authorized reps in the approved workspace and compare one week with the deterministic baseline. Any scope mismatch, unsafe output, missing citation or uncontrolled spend halts use immediately. If the reviewed draft rate or latency falls below the approved threshold, return to deterministic-only. Restore `MODEL_PROVIDER_MODE=disabled`, restart the Copilot runtime, revoke the vendor key where appropriate and verify deterministic analysis and zero further outbound requests.

| Approval | Evidence required | State |
|---|---|---|
| Product Owner | Workspace, queue, actors, fixture gate and quota | Pending |
| Legal / Privacy | Vendor approval and project retention settings | Pending |
| Security / Engineering | Scoped gating, exact model protocol, credential setup and rollback rehearsal | Pending |
| Finance / Vendor owner | A tested true spend cap and daily application allowance | Pending |

The external model remains disabled. No paid or live model run was performed.
