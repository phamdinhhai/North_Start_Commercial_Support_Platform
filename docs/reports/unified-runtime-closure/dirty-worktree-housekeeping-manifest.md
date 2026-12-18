# Dirty Worktree Housekeeping Manifest (2026-12-18)

- **Unified Reference SHA:** `198f54188ec57558a48dc555788c152e7b4200ff`
- **Rescue Archive Root (non-secret unique files):** `D:/ns-archives/dirty-worktree-rescue-2026-12-18`
- **Policy:** Zero destructive reset, zero force deletion; `UNIQUE_RECOVERABLE` archived & SHA-256 verified; `HOLD_SENSITIVE_MANUAL_REVIEW` untouched (zero secrets archived or logged).

## Summary Counts (37 Non-Active / Non-Operational Worktrees)

| Category | Count | Disposition |
|---|---:|---|
| `GENERATED_ONLY` | 1 | Safe generated-only cleanup candidate (zero source/doc diffs) |
| `DUPLICATE_OF_UNIFIED` | 0 | Byte-identical SHA-256 already in unified tree |
| `UNIQUE_RECOVERABLE` | 34 | Rescued to `D:/ns-archives/dirty-worktree-rescue-2026-12-18` with verified SHA-256 checksums; worktree retained pending review |
| `HOLD_SENSITIVE_MANUAL_REVIEW` | 1 | Untouched — contains `.env`/secret/dump filename or pattern |
| `CLEAN` | 0 | Clean |

## Per-Worktree Breakdown

| Worktree | Branch | Dirty Files | Ancestor of `198f5418` | Category | Rescue Archive |
|---|---|---:|---|---|---|
| `gr03-f12-6fccf46` | `detached` | 2 | false | `UNIQUE_RECOVERABLE` | `0` files verified |
| `gr03-full-ci-6fccf46` | `detached` | 23 | true | `UNIQUE_RECOVERABLE` | `23` files verified |
| `gr03-secondary-2da6915` | `detached` | 12 | true | `UNIQUE_RECOVERABLE` | `11` files verified |
| `ns-gr03-pdx-qa` | `detached` | 12 | true | `UNIQUE_RECOVERABLE` | `11` files verified |
| `north-star-subagent-b` | `subagent-b-rea-protocol` | 1 | true | `UNIQUE_RECOVERABLE` | `0` files verified |
| `north-star-subagent-c` | `subagent-c-pancake` | 2 | true | `UNIQUE_RECOVERABLE` | `2` files verified |
| `north-star-subagent-e` | `subagent-e-browser-companion` | 8 | true | `UNIQUE_RECOVERABLE` | `6` files verified |
| `north-star-subagent-f` | `subagent-f-omnichannel-crm` | 1 | true | `UNIQUE_RECOVERABLE` | `0` files verified |
| `north-star-subagent-h` | `subagent-h-vietnam-ecosystem` | 1 | true | `UNIQUE_RECOVERABLE` | `0` files verified |
| `north-star-subagent-i` | `subagent-i-qa-review` | 2 | true | `UNIQUE_RECOVERABLE` | `1` files verified |
| `north-star-unified-review` | `work/unified-review` | 1 | false | `GENERATED_ONLY` | — |
| `agent-a1d2f6385007a268a` | `worktree-agent-a1d2f6385007a268a` | 6 | true | `UNIQUE_RECOVERABLE` | `5` files verified |
| `agent-a34b1d7d7cde5d3a3` | `worktree-agent-a34b1d7d7cde5d3a3` | 1 | true | `UNIQUE_RECOVERABLE` | `0` files verified |
| `agent-a6ebcd6ccef0e170c` | `worktree-agent-a6ebcd6ccef0e170c` | 5 | true | `UNIQUE_RECOVERABLE` | `4` files verified |
| `agent-a73c034db5441633d` | `fix/distribution-ci-integration-registry` | 1 | true | `UNIQUE_RECOVERABLE` | `0` files verified |
| `agent-a8a51a4d1e4cc7355` | `worktree-agent-a8a51a4d1e4cc7355` | 4 | true | `UNIQUE_RECOVERABLE` | `3` files verified |
| `agent-ab9603202f50cd0d3` | `worktree-agent-ab9603202f50cd0d3` | 1 | true | `UNIQUE_RECOVERABLE` | `0` files verified |
| `agent-afe07c8a0115dacbd` | `worktree-agent-afe07c8a0115dacbd` | 12 | true | `UNIQUE_RECOVERABLE` | `11` files verified |
| `meta-proposal-wiring` | `feat/external-meta-proposal-wiring` | undefined | undefined | `ERROR` | — |
| `ns-ads-acceptance` | `detached` | 2 | true | `UNIQUE_RECOVERABLE` | `2` files verified |
| `ns-ep-1202` | `integration/product-rebaseline-20261203` | 1 | true | `UNIQUE_RECOVERABLE` | `0` files verified |
| `ns-ext-oauth-refresh` | `feat/external-oauth-refresh` | 5 | false | `HOLD_SENSITIVE_MANUAL_REVIEW` | — |
| `ns-gr03-ads-composed` | `detached` | 1 | true | `UNIQUE_RECOVERABLE` | `1` files verified |
| `ns-gr03-grounding` | `work/gr03-grounding-repair` | 1 | false | `UNIQUE_RECOVERABLE` | `0` files verified |
| `ns-pdx-workstream` | `candidate/pdx-ui-excellence` | 1 | true | `UNIQUE_RECOVERABLE` | `1` files verified |
| `ns-r3-final-i-20261119` | `work/r3-final-i-20261119` | 4 | false | `UNIQUE_RECOVERABLE` | `4` files verified |
| `ns-r3-viewer-fix-20261119` | `work/r3-viewer-fix-20261119` | 2 | false | `UNIQUE_RECOVERABLE` | `2` files verified |
| `ns-r4-gaps` | `feat/r4-lvp-closure` | 1 | true | `UNIQUE_RECOVERABLE` | `1` files verified |
| `ns-r4-reliability` | `work/r4-reliability` | 1 | false | `UNIQUE_RECOVERABLE` | `0` files verified |
| `ns-r4131-qa` | `work/r4131-qa` | 7 | false | `UNIQUE_RECOVERABLE` | `2` files verified |
| `ns-r415-hybrid-preview` | `work/r415-hybrid-preview` | 4 | false | `UNIQUE_RECOVERABLE` | `3` files verified |
| `ns-r415-owner-acceptance` | `release/r415-consolidated-owner-acceptance` | 9 | true | `UNIQUE_RECOVERABLE` | `7` files verified |
| `ns-r4163-native-commercial-continuity` | `feat/r4163-native-commercial-continuity` | 8 | true | `UNIQUE_RECOVERABLE` | `7` files verified |
| `ns-r46-ci` | `work/r46-ci` | 1 | false | `UNIQUE_RECOVERABLE` | `0` files verified |
| `ns-r46-commercial` | `work/r46-commercial` | 1 | false | `UNIQUE_RECOVERABLE` | `0` files verified |
| `ns-r46-data` | `work/r46-data` | 1 | false | `UNIQUE_RECOVERABLE` | `0` files verified |
| `ns-research-chatbotx-sashi` | `research/chatbotx-sashi` | 1 | false | `UNIQUE_RECOVERABLE` | `1` files verified |
