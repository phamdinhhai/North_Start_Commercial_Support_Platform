# Cleanup register

No cleanup has been performed.

| Asset class | Current disposition | Reason |
| --- | --- | --- |
| Main checkout dirty and untracked assets | KEEP | Ownership and audit evidence are not fully consolidated |
| Core handover worktree | HOLD | Preserve released handover until integration candidate exists |
| External handoff worktree | HOLD | Preserve five unique commits and technical evidence |
| 93 worktrees | OWNER_ACTION_REQUIRED | Worktree-by-worktree ownership and unique content review required |
| Docker images, containers and volumes | HOLD | Host-wide resources include unknown owners; no global prune |
| Node modules and build outputs | HOLD | Reproducibility and active worktree use are not fully mapped |
| PostgreSQL scratch and retained lane | KEEP/IDLE | No retained operation authorized during audit |

Measured Docker usage was host-wide and not attributed to this product. No Docker resource, WSL allocation, worktree, branch, cache, database, or credential was deleted.
