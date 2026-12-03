# Worktree inventory

## Current owned worktrees

| Path | State | Disposition |
| --- | --- | --- |
| `D:/AI-for-Enterprise/North_Start_Commercial_Support_Platform` | Main checkout at `5d6c206`, pre-existing dirty/untracked audit assets | KEEP, no cleanup |
| `D:/AI-for-Enterprise/ns-r4164-slice2-manager-triage` | Core handover at clean `7e5b312` | HOLD, then INTEGRATE |
| `D:/AI-for-Enterprise/ns-ep-1202` | External handoff at `0300ca9` | HOLD, then INTEGRATE |
| `.claude/worktrees/*` | Many task and review worktrees with mixed ownership | OWNER_ACTION_REQUIRED or HOLD |

The full porcelain listing is preserved in `inventory/worktrees.txt`. No worktree is classified for removal solely by age, branch name, or duplicate-looking tree.

## Cleanup rule

Every task worktree requires a clean-state check, owner confirmation, untracked-file review, unique-commit review, evidence preservation, and a recovery reference before normal `git worktree remove`. Forced removal is prohibited for this audit.

