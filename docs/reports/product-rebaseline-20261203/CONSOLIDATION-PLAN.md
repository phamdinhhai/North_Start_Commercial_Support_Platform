# Consolidation plan

## Proposed baseline

Start from Core handover `7e5b312`. Preserve main and all protected history. Create an integration branch only after G1 confirms that the Core worktree is released for integration.

## Integration order

1. Freeze and record Core and External refs.
2. Review the five External-only commits against the common ancestor.
3. Integrate J01 technical acquisition and Pancake probe evidence without introducing a second commercial authority.
4. Reconcile Core migration 030 qualification and 031 Meta admission. Allocate the next typed-provider migration only through the Core schema owner.
5. Resolve J02-A receipt selection, server-owned contact resolution, chronology, exact evidence tuple, and browser request shape.
6. Integrate external sync registry coverage and retain UNKNOWN semantics.
7. Reconcile frontend routes and shared composition roots.
8. Run focused checks on the immutable integration candidate.
9. Produce a Canonical Baseline Record before any cleanup.

## Conflict decisions

- Core owns Leads, Customers, qualification, admission, Distribution, Handoff, responsibility, WorkItem, and canonical commercial evidence.
- External owns provider acquisition, credentials, native identity, receipts, synchronization, adapters, and technical observations.
- Technical receipts do not directly create Leads or Customers.
- No merge or attribution policy is resolved during consolidation. Open decisions remain open.

## Rollback

Use protected refs, the handover commit, the External handoff, and the private Core dirty-state snapshot. No history rewrite or force push is permitted.
