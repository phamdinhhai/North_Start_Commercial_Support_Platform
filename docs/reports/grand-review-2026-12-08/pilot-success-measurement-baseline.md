# CP-6 · Controlled pilot measurement baseline

**Cohort proposed** · `acceptance-general-9d39aa63`, with authorized Sales, Manager and Admin operators. Measure an initial five-business-day window with deterministic Copilot and compare against a second matched five-business-day window only after the relevant activation gates are met. Fix cohort membership, time zone (`Asia/Ho_Chi_Minh`), policy revision and metric definitions before collection. Publish both sample sizes and raw counts alongside derived metrics. Report `NOT_MEASURED` for sources that lack eligible data, and `N/A` when the denominator is zero.

## Measures

| Measure | Definition and denominator | Authoritative evidence |
|---|---|---|
| Intake to ownership acceptance | p50/p90 minutes from first eligible Lead intake to first explicit acceptance by the assignee. Report still-unaccepted eligible Leads separately. | Per-Lead intake and append-only acceptance audit |
| Proposal acceptance rate | Accepted actionable proposals ÷ proposals reaching accepted, rejected or expired state. Report pending proposals separately. | Distribution lifecycle by proposal ID |
| First human response within SLA | First verified human replies before the obligation's snapshot deadline ÷ eligible closed obligations plus breached open obligations. Report open obligations before deadline and `UNKNOWN` separately. | Attention obligation events, bound policy snapshot and human-close receipts |
| Escalation handling time | p50/p90 elapsed minutes from first escalation to human closure for matching closed obligations. Report escalations still open. | Attention event trail by obligation ID |
| Automation completion | Resolved eligible WorkItems ÷ eligible items whose due date falls in the window. Report overdue open items and duplicate WorkItem IDs per execution key. | WorkItem lifecycle and automation WorkItem linkage |
| Grounded helpful draft rate | Reviewed drafts that both cite a supporting approved revision and offer a usable customer answer ÷ drafts with a completed review. Report abstentions and unreviewed drafts separately. | Reviewer case ledger and revision IDs |
| Copilot human correction rate | Reviewed Lead drafts with at least one appended correction ÷ completed draft reviews, joined by approved correlation ID. | Correction audit and reviewer ledger |
| Connector acquisition reliability | Bounded successful sync attempts ÷ all eligible attempts. Show retries and newly committed/duplicate receipts. Do not estimate overall coverage from the result. | Sync jobs, checkpoint ledger and receipts |
| Scope and autonomous mutation violations | Count of confirmed cross-workspace reads, unsupported commercial writes, external model egress while disabled and provider write attempts. Proposed threshold: zero confirmed events. | Sanitized security audit, provider egress telemetry and mutation ledger |

## Collection and reporting

- Freeze the chosen runtime build SHA and record policy revisions, window boundaries, roles, feature modes and a unique run ID. Keep fixture exercises in a separate report from live observations.
- Query existing server-authoritative lifecycle and audit records, then deduplicate with Lead, proposal, obligation, WorkItem or job identifiers as appropriate. Keep only aggregate values in the report. For manual reviews retain case ID, eligible/gated status and verdict without copying full customer text.
- Compare matching windows and publish a brief explanation for missing events, changes in cohort and policy revisions. Small sample counts remain descriptive. Compare each count with sampled audit records before owner review.
- Use `NOT_MEASURED` for the initial state of every measure. The CP-5 fixture rubric verifies functional behaviors. Product improvement and live metrics await an authorized observation window.

## Offline engineering reference

From `product/`, run `npx vitest run src/application/assist/ai-copilot-quality-eval.spec.ts`. Each of the 10 dimensions scores one point only when every assertion in its rubric case passes. The qualifying fixture baseline is 10/10. It exercises deterministic analysis, the real request/response adapter with a stubbed transport, approved KB selection, incomplete history, privacy, model failure and citation fallback, scoped access and the human correction trail. External-model quality and vendor usage require their own evidence. [Synthetic evaluation dataset](../../../product/src/application/assist/ai-copilot-eval-dataset.ts) · [First model qualification](first-model-activation-proposal.md)

| Run ID | Window (ICT) | Build SHA | Workspace policy revisions | Fixture/live | Measures | Reviewer |
|---|---|---|---|---|---|---|
| Pending | Pending | Pending | Pending | Pending | `NOT_MEASURED` | Pending |
