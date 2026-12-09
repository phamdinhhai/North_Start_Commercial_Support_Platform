# Cleanup register

## Early safe cleanup completed

Date 2026-12-04. Cleanup targeted only clean .claude/worktrees task worktrees with no staged, unstaged, or untracked source changes. Each generated directory was checked as a normal directory and symlink/reparse points were rejected. Source files, package manifests, lockfiles, branches, evidence, and worktree registrations were retained.

The generated-artifact pass removed 136 directories and measured 17,059,227,126 bytes before removal. Removed classes were node_modules, product/node_modules, frontend/node_modules, product/dist, frontend/dist, product/.tmp, and product/test-results.

A prior pass removed 16,508,968 bytes from two owned historical provider worktrees. Total measured generated-artifact recovery is 17,075,736,094 bytes.

## Redundant worktree removal

Removed one clean, unmodified .claude worktree at exact protected-main commit 5d6c206:

- Path: D:/AI-for-Enterprise/North_Start_Commercial_Support_Platform/.claude/worktrees/agent-ace9ed64c6ec47ff9
- Branch: worktree-agent-ace9ed64c6ec47ff9
- Disposition: exact duplicate of protected main, no unique commits, no generated assets, no active process
- Operation: normal git worktree remove followed by normal git branch -d

## Before and after resources

| Measurement | Before cleanup | After cleanup |
| --- | ---: | ---: |
| C free | 4.70 GiB | 5.63 GiB |
| D free | 9.57 GiB | 28.92 GiB |
| Available RAM | 3.25 GiB | 2.43 GiB |
| Worktrees | 93 | 92 |
| Dirty worktrees | 28 | 28 |
| PostgreSQL retained marker | absent | absent |
| PostgreSQL listener 55445 | absent | absent |

A later read-only measurement reported 5.62 GiB free on C, 28.93 GiB on D, and 3.47 GiB RAM available. The worktree count remains 92. The worktree count and source topology are otherwise unchanged.

## Remaining cleanup

The Core handover, integration worktree, main checkout, External handoff, dirty OAuth worktree, and private recovery snapshots remain preserved. Dirty and unknown-owner worktrees remain HOLD. Protected refs, remote branches, credentials, database volumes, and unrelated host resources remain untouched.
