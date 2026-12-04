# Cleanup register

## Early safe cleanup completed

Date 2026-12-04. Cleanup targeted only clean .claude/worktrees task worktrees with no staged, unstaged, or untracked source changes. Each generated directory was checked as a normal directory and symlink/reparse points were rejected. Source files, package manifests, lockfiles, branches, evidence, and worktree registrations were retained.

The generated-artifact pass removed 136 directories and measured 17,059,227,126 bytes before removal. Removed classes were node_modules, product/node_modules, frontend/node_modules, product/dist, frontend/dist, product/.tmp, and product/test-results.

A prior pass removed 16,508,968 bytes from two owned historical provider worktrees. Total measured generated-artifact recovery is 17,075,736,094 bytes.

## Before and after resources

| Measurement | Before pass | After pass |
| --- | ---: | ---: |
| C free | 4.70 GiB | 5.63 GiB |
| D free | 9.57 GiB | 28.92 GiB |
| Available RAM | 3.25 GiB | 2.43 GiB |
| Worktrees | 93 | 93 |
| Dirty worktrees | 28 | 28 |
| PostgreSQL retained marker | absent | absent |
| PostgreSQL listener 55445 | absent | absent |

The D-drive increase is the measured host result. The worktree count and source topology are unchanged.

## Branch and worktree cleanup

No branch or worktree was removed in this pass. Clean task worktrees remain recoverable with source and branch refs intact. The Core handover, integration worktree, main checkout, External handoff, dirty OAuth worktree, and private recovery snapshots remain preserved.

The next removal pass may target only a clean, owner-established, duplicate worktree after checking active assignments and its branch ref. Protected refs, remote branches, credentials, database volumes, and unknown-owner assets remain HOLD.
