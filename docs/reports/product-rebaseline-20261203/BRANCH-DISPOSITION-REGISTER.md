# Actionable branch disposition register

This grouped register uses exact-tip, ancestry, patch and worktree evidence. Equivalent refs are grouped. A branch is not removed because it is old or because its name looks redundant.

## KEEP

- `refs/heads/main`, `refs/remotes/origin/main`, protected release and recovery refs, and required tags.
- The Core handover ref `feat/r4164-slice2-manager-triage` at `7e5b312` until the integration candidate is accepted.
- The External handoff ref `candidate/external-j01-readiness-20261203` at `0300ca9`.

## INTEGRATE

- `integration/product-rebaseline-20261203` at the current Core-plus-five-commit candidate.
- The five External commits `1393ad8`, `a0d1a8f`, `f5a5734`, `8271747`, and `0300ca9` are integrated with provenance preserved.

## ABSORB / REVIEW

- Attention and Distribution groups under `feat/r4164-*`, `fix/attention-*`, and `fix/distribution-*`. They contain unique migrations, persistence, TOCTOU, routing, capacity, registry, and policy changes. Review against the already integrated migrations 025–031 before selecting any commit.
- Provider and channel groups under `feat/external-*`, `feat/external-google-*`, `feat/external-tiktok-*`, `feat/external-zalo-*`, `feat/external-pancake-*`, and `feat/external-oauth-*`. Prefer patch-equivalent or newer handoff implementations. Preserve donor provenance and avoid importing duplicate credential or scheduler authorities.
- UI and commercial groups under `feat/r415-open-source-product-ui`, `feat/r4151-product-stabilization`, `feat/sashi-reports-classification-pagination`, and `candidate/r4164-combined-attention-distribution`. Review changed frontend paths and API composition before absorption.
- Research groups `research/chatbotx-sashi`, `research/chatbotx-sashi-phase2`, `feat/adaptive-integration-pancake-research`, and `subagent-e-browser-companion`. Absorb traceable implementation or backlog evidence, not research claims as runtime acceptance.

## ARCHIVE

- Superseded candidate handoff refs before `0300ca9`, including older External channel, continuity, interoperability, managed acquisition, and qualification candidates. Retain refs and evidence. Archive only after the integration candidate records their supersession.
- Historical release and review refs that are protected or cited by evidence remain recoverable and are never rewritten.

## HOLD

- The remaining task worktrees and branches until ownership, dirty state, unique assets, and active assignments are reconciled. The raw inventory recorded 93 worktrees, 386 refs, 28 dirty worktrees, 2 detached worktrees, 80 with node modules, and 70 with build outputs.
- `ns-ext-oauth-refresh` at `b10460e` has five unstaged files and remains held for a separate source review.

## REMOVE

No branch or worktree is currently eligible for removal. The next removal pass may target only clean, owner-confirmed, exact-tip-equivalent worktrees whose unique assets and evidence are preserved.

## OWNER_ACTION_REQUIRED

Only assets with unresolved ownership or uncertain data-loss risk belong here. Routine equivalent refs remain grouped under HOLD or ARCHIVE until their recovery references are recorded.
