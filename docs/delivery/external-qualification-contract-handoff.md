# Qualification contract follow-up

The fixed convergence handoff remains `fe276a46d861b1c01e1b27ae1e79dc3ee5f6fd49` on `candidate/external-interoperability-20261203`. This follow-up uses the same working directory on a separate candidate branch. Core's observed J02 checkpoint `9a61d5235f467bb24b06a1fbbf6d1ad490d089ea` adds migration 030 and human qualification records. No acknowledgement of this External follow-up or combined acceptance was observed.

## Core provider contract

- J01 on-demand technical history projects the individual message's documented `type`, `has_phone`, attachment presence and fabricated `COMMENT` `parent_id` against the exact Page/conversation/message receipt. `inserted_at` remains provider occurrence time and the captured observation time remains separate. `has_phone=false` means the provider did not detect a phone number in that delivery. Contact absence cannot be inferred. An empty attachment array is recorded separately from an omitted array. Attachment values and URLs, sender IDs, raw content and phone values are excluded. Scheduled receipt behavior retains the previous schema. [Pancake REST OpenAPI](https://developer.pancake.biz/openapi/openapi.yaml) · [Pancake webhook OpenAPI](https://developer.pancake.biz/openapi/webhook.yaml)
- `from` contains native sender identity and optional staff/automation hints, but the documented fields do not give a general sender-role, direction or echo contract. `parent_id` is comment-thread linkage. Send-request `replied_message_id` does not establish inbox reply linkage on observations. Message and original-message fields can contain content, while rendered HTML can represent a media-only message. Protected content references and retention remain a Core decision. The existing signed fabricated J01 contact sentence still contributes only a presence fixture.
- J02 the existing opted-in signed Lead Ads fixture may mark one exact fabricated email from an allowlisted `email` field. The immutable technical receipt carries a fixture enum and bounded `email` and `phone_number` availability. Qualification detail exposes the eligible source receipt ID as `syntheticContactReference`. Core can call `IntegrationIntake.resolveMetaLeadSyntheticContact(auth, formId, leadId, receiptId)` using a current authorized form enrollment to resolve the fixed fabricated value and provenance for human validation. Readback checks the selected receipt against the workspace, Page/form and lead, requires a signed webhook source and rejects truncated or disagreeing email availability. The reference is exposed and resolvable only in test mode. It conveys neither ownership, consent, canonical identity nor qualification. Core must separately admit eligible evidence and own the canonical mutation.
- Verify the two affected PostgreSQL suites and the no-seed/receipt association boundary in the agreed combined run. The implementation and local focused checks establish synthetic source behavior only.

## Shared lane race report for Core

Reproduced against `c547ffe5e6ee4176e80d3730a26452976c04ca13`, `product/scripts/shared-pg16-lane.mjs` blob `28b30ec42628ce9babffa90b1dd6cfba740ab2e8`. The run used two Node processes against one disposable scratch root and never touched the retained verification cluster.

1. Start the loser with a `--require` preload that wraps `fs.existsSync`, targeting only the scratch marker path. Cache the original `false` result, signal a ready file, and pause until the exact scratch `owner.json` appears. Call `syncBuiltinESMExports` so the helper's named import uses the wrapper.
2. After the ready signal, run normal `acquire` for the winner with a distinct `NS_PG16_LANE_OWNER` in the same `NS_PG16_LANE_ROOT`. It publishes the marker and exits `0` with `ACQUIRED`.
3. The waiting loser returns the cached `false` from its precheck, attempts `mkdir`, gets `EEXIST`, enters the shared `catch` at lines 37–44 and calls recursive `rm` against the winner's directory. Observed loser exit `1` with `EEXIST`, followed by `markerSurvived=false` and `ownerSurvived=false`. The owned scratch root was removed afterward.

Separate the `mkdir` collision from state initialization. The loser must leave the directory and state untouched. The creator should publish state using an atomic write and a unique reservation token, then require that token for heartbeat and release. If initialization or release is interrupted, a marker without owner state reports an incomplete reservation and blocks acquisition. A heartbeat timeout is advisory. Lifecycle enforcement must validate reservation ownership before PostgreSQL/Chromium startup, cleanup and teardown. Tie server shutdown to the recorded owned startup PID. The helper CLI PID exits after acquisition and cannot prove runtime ownership. Core owns the fix and its concurrency regression.

## Resource observations

Read-only attribution used bounded directory scans, skipped all reparse points and queried Docker inventory. C was 3.77 GiB free at opening, then recovered to 8.74 GiB without an External cleanup. D stayed at 13.86 GiB and available RAM measured approximately 2.25–2.30 GiB. The host Docker WSL disk measured 59.674 GiB and was active. Docker reported 40.37 GB in images, 4.57 GB in volumes and 975.8 MB in container storage. The system-managed C page file measured 11,859 MiB at opening and 11,706 MiB later. The Docker file length was steady across the observed recovery. These facts identify large host-wide allocations but do not attribute the full earlier 5.93 GiB decline without a before snapshot. The retained External PG fixture measured 1.094 GiB on D, and the External checkout and retained verification evidence are on D. The bounded C scans found no comparable new External allocation.

Docker images, volumes, active containers, system-managed virtual memory and shared tool caches require review by their actual owners. Aggregate reclaimable Docker estimates do not establish safe retirement candidates or immediate NTFS recovery. No pruning, dependency installation, worktree removal, PostgreSQL operation or Chromium execution was performed.

## Exact verification

| Checkpoint | Commit | Product tree |
| --- | --- | --- |
| Prior implementation | `c8e7da47a52cc9aaf1e4bcead2366f0c20ae1478` | `a7b03adf07207510f14ec12311e7b802ecb16a52` |
| Prior test-complete source | `db4f215e7e02d62e35b772fe31c1f7c07483b813` | `855910edfc2f110db69b8b54358f4ee943026db1` |
| Prior 32-test verification checkout | `5b8a5429f0bf54193bd2b77ea5262badfc738997` | `855910edfc2f110db69b8b54358f4ee943026db1` |
| Fixed handoff | `fe276a46d861b1c01e1b27ae1e79dc3ee5f6fd49` | `855910edfc2f110db69b8b54358f4ee943026db1` |
| Follow-up implementation and verification checkout | `e3a3bb0f37fd01ff2702039e3b62e4a0ccf553cb` | `bd45d0c0d8e895fced730ccda537dd832743218c` |

The follow-up passed TypeScript typecheck, strict architecture, changed-source ESLint and 48 focused Vitest tests across five suites. The log is `D:/AI-for-Enterprise/ns-ep-pg16-1202/qualification-e3a3bb0-focused.log`. The earlier 32-test log remains `design-partner-db4f215-verified.log` in the same evidence root. The expanded PostgreSQL suites were compiled but have no execution verdict. No live provider traffic or integrated business acceptance was exercised.

Closeout measured C 8.75 GiB, D 13.86 GiB and 0.76 GiB available RAM, with 93 worktrees. The retained marker, PostgreSQL PID and loopback listener were absent. Core's committed comparison at `9a61d5235f467bb24b06a1fbbf6d1ad490d089ea` showed zero changed-path overlap from merge base `81746140eb53e67772c0c57afd95b5fd4aee0d86`. Heavy verification remains pending because measured RAM and the shared ownership contract are inadequate.
