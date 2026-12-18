# Branch & Worktree Consolidation Manifest (2026-12-18)

- **Canonical Active Worktree:** D:/AI-for-Enterprise/ns-unified-runtime-closure
- **Single Active Integration Branch:** candidate/unified-runtime-closure
- **Archival Git Bundle:** D:/ns-archives/north-start-pre-cleanup-2026-12-18.bundle (83,755,388 bytes, 713 refs)
- **Bundle SHA-256:** 6C25785746426CC54D488413EC77BD220C6FF224184903F8A3B2B3B424698537
- **Bundle Verification:** git bundle verify PASS + mirror restore verified (candidate/gr03-pdx-integrated=8e478e61, candidate/dec18-integrated-final=60013254, candidate/unified-runtime-closure=6f322815)

## Classification Summary

| Scope | Total | KEEP_ACTIVE | KEEP_OPERATIONAL_OR_GATED | BLOCKED_UNMERGED_OR_DIRTY | ARCHIVE_AND_REMOVE |
|---|---:|---:|---:|---:|---:|
| Worktrees | 188 | 1 | 3 | 37 | 147 |
| Remote Refs | 42 | 1 | 9 | 0 | 32 |

## Protected Operational & PR-Dependent Refs (KEEP_OPERATIONAL_OR_GATED)

- candidate/controlled-pilot-01 (3db5fbaa91f4) — Protected main or open PR (#2/#8/#9) head/base
- candidate/gr02-remediation-batch1 (364c054a9100) — Protected historical rollback/audit anchor
- candidate/gr02-trains-ad-batch3 (0d569fa48481) — Protected main or open PR (#2/#8/#9) head/base
- candidate/m2-m3-controlled-pilot (8e0823c4b947) — Historical release, audit, or rollback anchor
- checkpoint/r2-operational-20261213 (734fe6fd4640) — Protected historical rollback/audit anchor
- feat/adaptive-integration-pancake-research (c9c2de814d0b) — Protected main or open PR (#2/#8/#9) head/base
- feat/unified-adaptive-foundation (bcbbc095dd02) — Protected main or open PR (#2/#8/#9) head/base
- main (be8000cbe14d) — Protected main or open PR (#2/#8/#9) head/base
- release/r415-consolidated-owner-acceptance (7ed1491c0474) — Historical release, audit, or rollback anchor

> Full per-worktree (188 entries) and per-remote (42 entries) machine-readable manifest: docs/reports/unified-runtime-closure/branch-consolidation-manifest.json. Cleanup removes ONLY verified clean ARCHIVE_AND_REMOVE worktrees/refs after Hosted CI 4/4 SUCCESS; all 37 dirty worktrees (BLOCKED_UNMERGED_OR_DIRTY) and all protected PR/operational refs remain untouched.
