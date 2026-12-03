# Cleanup register

## Early safe cleanup completed

Date 2026-12-03. Ownership was External historical attribution and no active process referenced the paths. Each path was checked as a normal directory, not a reparse point. The following generated artifacts were removed:

| Path | Reason | Bytes measured before removal |
| --- | --- | ---: |
| \`D:/AI-for-Enterprise/ns-ext-tk-ops/product/.tmp\` | Reproducible generated temporary output | 9,013,334 |
| \`D:/AI-for-Enterprise/ns-ext-tk-ops/product/dist\` | Reproducible build output | 7,495,589 |
| \`D:/AI-for-Enterprise/ns-ext-tk-ops/product/test-results\` | Empty test-result output | 45 |

Measured total removed: **16,508,968 bytes**. The worktrees remain intact. No source, branch, evidence, dependency installation, credential, database, Docker resource, or remote ref was removed.

## Preserved items

The C1 matrices, audit inventory, Core recovery snapshot, External recovery snapshot, retained handoff worktrees, and donor provenance remain preserved. Unknown-owner worktrees, node modules, caches, Docker resources, and database volumes remain HOLD.

## Post-consolidation cleanup

No branch or worktree is yet eligible for removal. The Core handover worktree remains required until integration acceptance and recovery conditions are established.

