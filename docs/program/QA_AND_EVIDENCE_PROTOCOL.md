# North Start — Evidence & Independent QA Protocol (W00-03)

> Normative verification protocol for `docs/program/TASK_REGISTER.json`, `docs/program/EVIDENCE_MANIFEST.json`, and `docs/program/tools/todo.py`.

## 1. Authoritative Evidence Schema & Safe Artifact Paths

1. Every engineering verification run produces sanitized, deterministic evidence artifacts stored under `docs/program/evidence/` (tracked in Git with zero secrets, zero tokens, zero raw PII) and/or linked to hosted GitHub Actions runs (`50337228386` and final candidate run).
2. Each evidence entry in `docs/program/EVIDENCE_MANIFEST.json` MUST include:
   - `id`: unique `EV-*` identifier.
   - `executable_sha`: exact 40-hex commit SHA of the executable tree tested (never a moving branch name, never a doc-only SHA substituted for executable proof).
   - `result`: `"PASS"` (or `"FAIL"`/`"PENDING"` when not passed).
   - `artifact_path`: relative path under `docs/program/evidence/` (or verified repository path) with exact 64-hex `sha256`.
   - `layers`: subset of `["L0", "L1", "L2", "L3", "L4"]` genuinely proved by that artifact.
   - `tasks`: list of task IDs covered.
   - `criteria_by_task`: explicit 1-based criterion index map (`"1"`, `"2"`, `"3"`, ...) per task ID.
   - `reviewer`: independent reviewer identifier (never the implementing main agent).
3. **No Secret / PII Leakage Rule:** All artifacts undergo automated redaction checks prior to hashing (zero `page_access_token`, `Bearer `, `Access-Token`, private keys, raw unmasked emails/phones, or `.env` values).

## 2. Five-Layer Engineering Proof Model (`L0`–`L4`)

- **L0 — Contract & Code Proof:** Source files `< 500` lines, TypeScript `typecheck`, `lint`, `architecture:check:strict`, `security:audit`, unit & contract tests (`vitest`), pinned spec conformance.
- **L1 — Durable PostgreSQL 16 Proof:** Real PG16 integration suites (`ci-integration.mjs`) against disposable PG16 (`ns-unified-qa-pg` `:55501` and Hosted CI PG16), proving transactions, restart survival, migration upgrade/rollback/reapply, and isolation.
- **L2 — Composed Product & HTTP/UI Proof:** Real NestJS `AppModule` / `ConnectorsModule` composition, real HTTP controllers, frontend build (`dist-frontend`), and 4-viewport Chromium composed browser acceptance (`workingTreeDirty: false`, matching `buildSha`, `pageErrors: []`).
- **L3 — Negative, Security, Privacy & Adversarial Proof:** Explicit failure/rejection tests (fail-closed depth > 8 PII redaction, numeric PII, signed URL scrubbing, indistinguishable calibration rejection, GET-only POST denial, caller-flag bypass, zero-message/support 0-Lead boundary, RBAC negative tests, kill-switch & budget revocation).
- **L4 — Independent QA & Hosted CI Verification:** Independent read-only QA subagent code + artifact audit (non-self-certified) AND Hosted CI 4/4 `SUCCESS` on the exact executable SHA.

## 3. Protected Holdout & Independent Reviewer Assignment

- **Protected Holdout Discipline:** Independent AI/QA holdout cases (`docs/reports/gr03-remediation/ai-holdout-*` & fresh QA verification checks) are executed by an isolated read-only QA subagent (`Independent-QA-Subagent`), never modified by the implementing pass to chase green scores.
- **Independent Reviewer Role:** Every `DONE` task in `TASK_REGISTER.json` MUST be reviewed by an independent read-only subagent (`research` or read-only `self` reviewer inspecting exact diffs, test outputs, PG16/CI logs, and SHA-256 artifacts) with reviewer ID recorded in `reviewer`.
- **Single Final Executable SHA Gate:** Before `python tools/todo.py exit`, every `DONE` task is revalidated against the single final green `current_executable_sha` so `verified_sha == current_executable_sha` holds across the entire register.

## 4. Retained Quality Floors

- Backend line coverage `>= 80%` (enforced in Hosted CI).
- `100%` registered PG16 integration suites (`node product/scripts/ci-integration.mjs --check-registration`).
- Zero skipped tests masking failures; zero synthetic/offline results mislabeled as live provider verification.
- Operational DB (`127.0.0.1:55460/north_start_op`), rollback release `D:/ns-runtime/releases/b426fba4e8f5`, and AI Lab (`:3100`) remain strictly isolated from all engineering test runs.
