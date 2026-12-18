# Dirty Worktree Housekeeping Manifest (2026-12-18 — NUL-Delimited v2)

- **Unified Reference SHA:** `18afb72c35f75a2adfa2be891640ed65b4723946`
- **Porcelain Parser:** `git status --porcelain=v1 -z -uall` (NUL-delimited; eliminates leading-character path truncation)
- **Rescue Archive Root (non-secret unique files + patches):** `D:/ns-archives/dirty-worktree-rescue-2026-12-18-v2`
- **Policy:** Zero destructive reset, zero force deletion; pre-export secret scan on filenames, contents & diffs; every exported patch/file SHA-256 verified; `HOLD_SENSITIVE_MANUAL_REVIEW` untouched; unresolved worktrees retained.

## Summary Counts (38 Non-Active / Non-Operational Worktrees)

| Category | Count | Disposition |
|---|---:|---|
| `UNIQUE_RECOVERABLE` | 32 | Staged/unstaged diffs + exact files archived to `D:/ns-archives/dirty-worktree-rescue-2026-12-18-v2` with verified non-zero SHA-256 checksums; worktrees retained pending review |
| `HOLD_SENSITIVE_MANUAL_REVIEW` | 3 | Untouched — secret/credential/dump filename or pattern detected before export |
| `GENERATED_ONLY` | 1 | Generated build/coverage artifacts only (zero source/doc diffs) |
| `DUPLICATE_OF_UNIFIED` | 0 | Byte-identical SHA-256 already present in unified tree |
| `CLEAN` | 1 | Clean |
| `ERROR` | 1 | Missing/corrupt worktree entry requiring manual inspection |

## Per-Worktree Breakdown

| Worktree | Branch | Base SHA | Dirty Entries | Ancestor | Category | Verified Artifacts |
|---|---|---|---:|---|---|---:|
| `gr03-f12-6fccf46` | `detached` | `6ecc8d79` | 2 | false | `HOLD_SENSITIVE_MANUAL_REVIEW` | 0 |
| `gr03-full-ci-6fccf46` | `detached` | `6fccf46b` | 23 | true | `UNIQUE_RECOVERABLE` | 23 |
| `gr03-secondary-2da6915` | `detached` | `2da69157` | 12 | true | `UNIQUE_RECOVERABLE` | 13 |
| `ns-gr03-pdx-qa` | `detached` | `90d03f0e` | 12 | true | `HOLD_SENSITIVE_MANUAL_REVIEW` | 0 |
| `north-star-subagent-b` | `subagent-b-rea-protocol` | `c9c2de81` | 2 | true | `UNIQUE_RECOVERABLE` | 2 |
| `north-star-subagent-c` | `subagent-c-pancake` | `c9c2de81` | 2 | true | `UNIQUE_RECOVERABLE` | 2 |
| `north-star-subagent-e` | `subagent-e-browser-companion` | `c9c2de81` | 828 | true | `UNIQUE_RECOVERABLE` | 828 |
| `north-star-subagent-f` | `subagent-f-omnichannel-crm` | `5d6c2067` | 7 | true | `UNIQUE_RECOVERABLE` | 7 |
| `north-star-subagent-h` | `subagent-h-vietnam-ecosystem` | `5d6c2067` | 1 | true | `UNIQUE_RECOVERABLE` | 1 |
| `north-star-subagent-i` | `subagent-i-qa-review` | `5d6c2067` | 2 | true | `UNIQUE_RECOVERABLE` | 3 |
| `north-star-unified-review` | `work/unified-review` | `4130a2da` | 1 | false | `GENERATED_ONLY` | 0 |
| `agent-a1d2f6385007a268a` | `worktree-agent-a1d2f6385007a268a` | `6968a7f3` | 6 | true | `UNIQUE_RECOVERABLE` | 7 |
| `agent-a34b1d7d7cde5d3a3` | `worktree-agent-a34b1d7d7cde5d3a3` | `5d6c2067` | 1 | true | `UNIQUE_RECOVERABLE` | 1 |
| `agent-a6ebcd6ccef0e170c` | `worktree-agent-a6ebcd6ccef0e170c` | `ab3428b3` | 5 | true | `UNIQUE_RECOVERABLE` | 6 |
| `agent-a73c034db5441633d` | `fix/distribution-ci-integration-registry` | `3f62cacd` | 1 | true | `UNIQUE_RECOVERABLE` | 2 |
| `agent-a8a51a4d1e4cc7355` | `worktree-agent-a8a51a4d1e4cc7355` | `5d6c2067` | 4 | true | `UNIQUE_RECOVERABLE` | 5 |
| `agent-ab9603202f50cd0d3` | `worktree-agent-ab9603202f50cd0d3` | `5d6c2067` | 4 | true | `UNIQUE_RECOVERABLE` | 4 |
| `agent-afe07c8a0115dacbd` | `worktree-agent-afe07c8a0115dacbd` | `64bfb897` | 12 | true | `UNIQUE_RECOVERABLE` | 13 |
| `meta-proposal-wiring` | `feat/external-meta-proposal-wiring` | `fb8cf405` | 0 | n/a | `ERROR` | 0 |
| `ns-ads-acceptance` | `detached` | `90d03f0e` | 2 | true | `UNIQUE_RECOVERABLE` | 2 |
| `ns-ep-1202` | `integration/product-rebaseline-20261203` | `1414fe45` | 1 | true | `UNIQUE_RECOVERABLE` | 2 |
| `ns-ext-oauth-refresh` | `feat/external-oauth-refresh` | `b10460eb` | 5 | false | `HOLD_SENSITIVE_MANUAL_REVIEW` | 0 |
| `ns-gr03-ads-composed` | `detached` | `d4f2b2f3` | 1 | true | `UNIQUE_RECOVERABLE` | 1 |
| `ns-gr03-grounding` | `work/gr03-grounding-repair` | `64139497` | 2 | false | `UNIQUE_RECOVERABLE` | 2 |
| `ns-pdx-workstream` | `candidate/pdx-ui-excellence` | `6992d5c4` | 1 | true | `UNIQUE_RECOVERABLE` | 1 |
| `ns-r3-final-i-20261119` | `work/r3-final-i-20261119` | `c20a77fc` | 4 | false | `UNIQUE_RECOVERABLE` | 4 |
| `ns-r3-viewer-fix-20261119` | `work/r3-viewer-fix-20261119` | `d1e99d36` | 2 | false | `UNIQUE_RECOVERABLE` | 2 |
| `ns-r4-gaps` | `feat/r4-lvp-closure` | `9ffae600` | 1 | true | `UNIQUE_RECOVERABLE` | 1 |
| `ns-r4-reliability` | `work/r4-reliability` | `b56da66a` | 1898 | false | `UNIQUE_RECOVERABLE` | 1898 |
| `ns-r4131-qa` | `work/r4131-qa` | `1cfb38af` | 7 | false | `UNIQUE_RECOVERABLE` | 7 |
| `ns-r415-hybrid-preview` | `work/r415-hybrid-preview` | `79c9e7b2` | 4 | false | `UNIQUE_RECOVERABLE` | 5 |
| `ns-r415-owner-acceptance` | `release/r415-consolidated-owner-acceptance` | `7ed1491c` | 9 | true | `UNIQUE_RECOVERABLE` | 10 |
| `ns-r4163-native-commercial-continuity` | `feat/r4163-native-commercial-continuity` | `77e86b9b` | 16 | true | `UNIQUE_RECOVERABLE` | 16 |
| `ns-r46-ci` | `work/r46-ci` | `351241ae` | 3146 | false | `UNIQUE_RECOVERABLE` | 3146 |
| `ns-r46-commercial` | `work/r46-commercial` | `59d803ca` | 1140 | false | `UNIQUE_RECOVERABLE` | 1140 |
| `ns-r46-data` | `work/r46-data` | `f276715e` | 1143 | false | `UNIQUE_RECOVERABLE` | 1143 |
| `ns-research-chatbotx-sashi` | `research/chatbotx-sashi` | `060eb493` | 1 | false | `UNIQUE_RECOVERABLE` | 1 |
| `ns-v2-ai-lab` | `work/v2-ai-lab-runtime` | `4eab98f9` | 0 | false | `CLEAN` | 0 |
