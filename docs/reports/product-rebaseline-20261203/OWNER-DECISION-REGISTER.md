# Owner decision register

## Decisions required before G1

- Confirm that `7e5b312` is the preferred Core integration base and that `0300ca9` is the External source lineage to absorb.
- Confirm the allowed scope for normal removal of redundant worktrees after the inventory identifies owners and recovery refs.
- Confirm the typed-provider schema owner and additive migration allocation after the existing migrations 001–031 are reconciled.

## Decisions intentionally left open

- Commercial Event state machine CE-1.
- Commercial Event scope CE-2.
- Attribution MM-1.
- Identity merge thresholds ID-1.
- CRM mapping ID-2.
- Permission model PM-1.
- Scope conflict LG-1.

## Operating constraints

No live provider access, real customer data, consequential external effects, production activation, force push, remote branch deletion, global Docker pruning, or destructive worktree cleanup is authorized by this audit package.
