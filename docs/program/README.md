# NORTH START — Start here: continuous execution task pack

**For Antigravity — 19 December 2026.** Companion to the Master Product Completion & Autonomous Execution Order. This pack turns that order into outcome-level, persistent tasks. It does not supersede domain contracts, the original North Star register, security restrictions or Owner decisions.

## 1. Adopt once; continue, do not restart

Place this directory in the existing unified North Start repository, e.g. `docs/program/` (or integrate with the existing equivalent location). Do not overwrite an existing goal/decision register without reconciling its contents. Merge all previously agreed task IDs and acceptance criteria into one canonical register; maintain an explicit crosswalk for G01–G16, Extended North Star, PDX, AI and W2/W3. Retain old files as evidence/history or generate compatibility views, never two competing active registers. Preserve the current branch, worktree, operational data and prior approvals/holds. Antigravity is the sole integration owner; temporary specialist subagent worktrees are allowed.

- `NORTH-START-MASTER-PRODUCT-COMPLETION-AND-AUTONOMOUS-EXECUTION-ORDER.md`: authoritative requirements and research library, read in full.
- `TASK_REGISTER.json`: editable single source of **task state**, 95 initial outcome-level tasks, stable IDs, dependencies, build requirements, specific acceptance criteria, L0–L4 states, separate live/operational states and Owner decision links. Add discovered subtasks without deleting approved obligations. The list is a baseline, not a ceiling.
- `TODO.md`: generated human-readable checklist. Use it for navigation; **do not edit its status independently**.
- `EVIDENCE_MANIFEST.json`: sanitized evidence index, initially empty because this pack has not rerun product tests.
- `OWNER_DECISION_QUEUE.json`: editable decision-preparation register; `OWNER_DECISION_QUEUE.md` is its generated view. Every seed entry is HOLD. It is not an authorization system.
- `CURRENT_CHECKPOINT.md`: resume pointer, not another task register. Update on context compaction, session boundary or milestone.
- `tools/todo.py`: Python 3 standard-library-only local consistency checker, ready queue, renderer and engineering exit precheck. It never connects to providers, modifies the product, or opens gates.
- `tools/test_todo.py`: local negative/positive consistency tests for the helper itself, not Product acceptance tests.

Initial `BACKLOG` and `PENDING` deliberately mean *not yet re-attested in this new register*. They do not mean the existing work is absent. First inspect the current remote HEAD and exact existing evidence; accept inherited work without rewriting it if all required evidence and review are present. Baseline `ac6a6c6b` was the last independently reviewed executable in the supplied context, not an assertion that no newer commit exists. Update `current_executable_sha` after confirming the current candidate. Preserve executable vs documentation-only SHA distinctions.

## 2. Daily execution loop (repeat without Owner prompts)

From this directory:

```bash
python tools/todo.py check
python tools/todo.py next --limit 20
```

1. Finish W00 rebaseline, goal mapping, evidence rules. Assign ready tasks to specialists by disjoint ownership; prioritize W01–W05/P02–P03 and progress independent W06–W09. Use the actual dependency graph rather than waiting for a whole workstream to finish. A dependency for final acceptance must not prevent independent implementation, research, design or emulator work in parallel. Split such independent portions into explicit task IDs if useful, with the final outcome retaining its acceptance criteria.
2. For each task read the linked Master section and its research references, inspect actual composition roots, write specific tests, implement missing pieces, integrate into real runtime, then verify L0–L4 and all task-specific checks. Do not create a new framework if current services can satisfy the outcome.
3. If a check fails, record reproduction/root cause; set `FAILED_REWORK`; fix and retest targeted case plus regression. Reopen affected downstream tasks if contracts or evidence change. Do not lower thresholds, accept fixture-only helper tests as composed verification, or turn unknown source values into fabricated data.
4. On successful independent review, record exact evidence and SHA; only then set `ENGINEERING_COMPLETE` (or `READY_FOR_OWNER` if all engineering passes and a distinct live/operational decision remains). Do not check off a parent while its required sub-capabilities are incomplete.
5. If a true external dependency remains, finish every independent portion, record `BLOCKED_EXTERNAL` or `BLOCKED_DEPENDENCY` with evidence, exact unblock condition and next independent action. For downstream holds, trace the dependency chain to an actual external blocker; do not use the status to hide engineering failures. Continue other ready tasks immediately.
6. Regenerate the checklist, commit the small register/evidence updates on the unified branch, integrate and pull the next ready work. A milestone report is not a stop signal. Resume from persisted state on a new session. No unattended execution is implied when the Agent environment is inactive.

```bash
python tools/todo.py check
python tools/todo.py render
python tools/todo.py next
```

## 3. Update contract for the JSON register

Per task update `owner`, `reviewer`, `engineering_status`, `layers`, `criteria_status` (same order as acceptance array), `evidence_refs`, `verified_sha`, `next_action`. Keep scope, IDs and dependencies stable; add requirements/subtasks instead of silently changing the goal. If a dependency is replaced by a verified alternative, document the old/new contract, evidence and independent approval before changing the edge. The script does not decide that a source limitation is acceptable.

States:

- `BACKLOG`, `READY`, `IMPLEMENTING`, `INTEGRATING`, `VERIFYING`, `FAILED_REWORK` — work remains; prioritize failed rework within the same priority.
- `ENGINEERING_COMPLETE`, `READY_FOR_OWNER` — requires **all L0–L4 PASS**, all specific criteria PASS, exact executable evidence for each criterion, independent reviewer, accepted dependencies and no unresolved engineering blocker. Nonvisual capability uses its real automated consumer/API/diagnostic as L4, not an invented UI.
- `BLOCKED_EXTERNAL`, `BLOCKED_DEPENDENCY` — not DONE. `blocker` contains `reason`, `reproduction`, `remaining_work`, `unblock_condition`, `next_independent_action`; `decision_id` or `external_dependency_ref` for true external dependencies; `upstream_task_id` for dependent holds. For final dossier disposition, `independent_work_complete: true` and `evidence_ref` are required. Only set that flag after all independent work actually passed. If the gate is still HOLD but engineering is otherwise complete, use `READY_FOR_OWNER` instead of a false engineering blocker.
- `UNSUPPORTED_PROVEN`, `NOT_APPLICABLE_APPROVED` — requires `disposition` with `evidence_ref`, `impact`, `alternatives`, `approved_scope_ref`. Do not remove mandatory scope or implicitly satisfy downstream tasks. Unsupported-by-current-connector is not proof of provider limitation. Where a legitimate alternative satisfies a business outcome, document and independently review the substitute contract and dependencies.
- `live_status`, `operational_status` — independent of engineering. Set `LIVE_VERIFIED` only after real approved source/model qualification with actual `live_evidence_refs` and `live_authorization_refs`. `OPERATIONALLY_ACCEPTED` also needs `operational_acceptance_ref`. Do not use fixture data to set either. L5/L6 remain separately evaluated per resource, operation, scope and version in the evidence dossier.

### Evidence entry schema (template; do not insert a fake PASS)

```json
{
  "id": "<unique evidence ID>",
  "task_ids": ["<existing task ID>"],
  "executable_sha": "<40-character exact executable SHA>",
  "artifact_ref": "<actual sanitized artifact path or immutable report link>",
  "sha256": "<64-character SHA-256 of actual artifact>",
  "scope": "<fixture/live/operational; provider/resource/date/role/version as applicable>",
  "reviewer": "<actual independent reviewer>",
  "result": "PASS or FAIL, as actually observed",
  "layers": ["<actual verified layers L0–L4, or applicable L5/L6>"],
  "criteria_by_task": {"<task ID>": ["<1-based verified criterion number>"]},
  "notes": "<commands, tests, counts, limitations and exact observed results>"
}
```

Evidence from different SHAs is historical until revalidated. Retain history and failures. At final exit rerun/re-attest accepted criteria against the final executable (not only document HEAD). Never copy credentials, raw customer PII, private media or sealed evaluation answers into the register. Artifacts can live in an approved protected archive; use sanitized references and checksums.

## 4. Owner decisions are queued, not barriers to the entire campaign

Do not approve on the Owner's behalf. `OWNER_DECISION_QUEUE.json` tracks preparation and references only. The actual authorization must be in the existing authoritative gate system and checked by executable policy at dispatch. Before requesting Owner input, finish every independent prerequisite, prepare exact resource/credential reference/operations/fields/dates/budgets/expiry/staging/cleanup/rollback and source comparator. `O-EXTRA` is a grouping and must be split into separate packets, never approved as a blanket permission.

Sequence dependencies: Pancake calibration/history before media references, identity verification before operational repair, actual qualification before continuous sync, applicable live/operational and release approvals before pilot. Main merge and promotion remain separate. Credential incident remains held until actual issuer remediation. OD-06 synthetic-only approval is not permission to send customer data. The Owner may defer most decisions to the end; flag a small early calibration decision once if it prevents invalid design assumptions. A held live gate does not prevent native emulator engineering, synthetic Product acceptance, or preparing all other packets. Packet-specific preparation may be split into an earlier minimal probe and later full history scope; never require unverified calibration to authorize its own probe.

## 5. Campaign exit

```bash
python tools/todo.py exit
```

This returns nonzero while required engineering remains, evidence is stale, or final dossier task W10-06 is not accepted. W00-04 is nonblocking archival housekeeping; sensitive holds are retained. W10-06 is the final engineering dossier task: it may record evidenced external holds with all independent work complete, not claim those held capabilities passed. If supported scope can still be built or tested, keep it open. `exit` is only structural consistency; it cannot authenticate a reviewer, inspect protected artifacts, verify a provider, prove data completeness, or grant authority. Independent acceptance against the actual candidate and Master Order is required.

Deliver one executable candidate, one mapped register, one acceptance dossier, one evidence manifest, one Owner queue and a post-approval runbook. Run all four CI jobs on exact final executable, all mandatory suites, actual composed four-viewport role journeys, native scope/reconciliation and restore/rollback checks. No unresolved high/critical engineering blockers, missing required runtime paths or hidden waivers. Any genuine external dependency must be precise and actionable. Operational acceptance follows separately: execute only approved decisions; failures reopen tasks and require revalidation/reapproval where scope or candidate changes. **Engineering exit is not live acceptance, internal-beta GO, or public production GO.**
