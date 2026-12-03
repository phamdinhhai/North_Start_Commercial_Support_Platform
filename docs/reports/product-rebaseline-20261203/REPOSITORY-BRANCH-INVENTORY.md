# Repository and branch inventory

## Integration candidates

| Candidate | Exact ref | Relationship | Disposition |
| --- | --- | --- | --- |
| Core handover | `7e5b3129784c608991f5fc44b87e76e1f9e31dbb` | Child of reported Core baseline `1aa3bf3` | INTEGRATE after G1 |
| External handoff | `0300ca90c729784dbbea48da4be0d43f54e0516f` | Five commits beyond common ancestor `4d29231` | INTEGRATE selectively |
| Main | `5d6c20673218f02c0972263126e8654eadee18c9` | Protected active main | KEEP |

The Core and External candidates share merge base `4d2923126e0795da28847df5a59bfa70696c4ce3`. External has five unique commits and 21 changed paths relative to that base. Its committed delta has no frontend paths and no migrations. Core has the commercial and verification lineage, including migrations 030 and 031.

## External-only commits

`1393ad8` J01 technical acquisition alignment, `a0d1a8f` readiness evidence, `f5a5734` original-text availability, `8271747` documented Pancake Page history probe, and `0300ca9` probe evidence.

## Ref inventory

The read-only inventory recorded 366 local branch refs, 20 remote-tracking refs, and 93 worktrees at audit time. The complete raw inventories are in `D:/AI-for-Enterprise/ns-product-rebaseline-20261203/inventory`.

No remote branch, tag, protected ref, or shared history was rewritten.
