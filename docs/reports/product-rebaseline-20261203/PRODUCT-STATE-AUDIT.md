# Product Audit Preview

## Takeover status

The former Core Agent supplied a freeze handover. Its worktree is clean at `7e5b3129784c608991f5fc44b87e76e1f9e31dbb` on `feat/r4164-slice2-manager-triage`. The handover records no active mutation, no retained PostgreSQL operation, no Chromium session, no worker, and no branch operation. The five-file checkpoint is preserved in its original worktree and in the private recovery snapshot.

The External handoff remains `0300ca90c729784dbbea48da4be0d43f54e0516f`. Main remains `5d6c20673218f02c0972263126e8654eadee18c9`. These are separate candidates. No canonical integrated baseline exists.

## Resource state

The initial inventory measured 5.20 GiB free on C, 13.77 GiB free on D, and 3.54 GiB available RAM. The host has 93 Git worktrees, active Docker and WSL allocations, and unrelated Node processes. PostgreSQL, the retained lane marker, and port 55445 were absent. No heavyweight runtime was started.

## Product state

The repository contains a substantial modular monolith with NestJS, Fastify, PostgreSQL migrations 001–031, OIDC and membership controls, append-only evidence, receipts, attention, distribution proposals, qualification, handoff, recipient acceptance, contact attempts, outcomes, manager exceptions, and a React workspace.

The implementation maturity is concentrated at M3. Historical bounded synthetic runs reach M4 for selected provider and browser packs. No current consolidated candidate has M5 commercial journey acceptance. Live-provider acceptance and production readiness remain M6 and M7 work.

## Journey stops

- J01 reaches bounded Pancake technical observations and protected synthetic projections. Sender role, direction, echo, reply linkage, protected content custody, retention approval, and one continuous Conversation-to-Sales journey remain open.
- J02-A reaches a bounded Meta observation, resolver, existing-Lead admission, qualification, and proposal boundary. The current browser flow still needs exact receipt selection, protected usable context, admission-to-qualification binding, handoff, recipient acceptance, contact attempt, follow-up, and manager acceptance in one journey.
- J02-B has no pre-Lead qualification transaction or separately authorized automatic Lead creation path.
- J03 has separate handoff, recipient acceptance, responsibility, WorkItem, and Sales commands. No current integrated browser journey proves the full chain from external evidence.
- J04 has provider observation adapters and frontend campaign fixtures. Durable typed reporting, comparable units, revision projections, provider-backed UI, attribution and revenue remain open.
- J05 and J06 have bounded POS and Companion/MCP technical evidence. Commercial context attachment, payment and fulfillment evidence, embedded delivery, and Core follow-up remain open.
- J07 has governed draft and action boundaries. AI, RAG and knowledge productization remain M1–M2.

## Canonical recommendation

Use Core handover `7e5b312` as the proposed integration base because it contains the latest qualification and runner corrections. Bring the five External-only commits from the common ancestor `4d2923126e0795da28847df5a59bfa70696c4ce3` through selective review. Do not merge this proposal before the G1 gate.

## Gate result

G0 is conditionally established. Core mutation has stopped and recovery is recorded. G1 is not yet complete because branch ownership, semantic overlap, migration allocation, frontend evidence, and the consolidated acceptance plan still require review. G2–G4 have not started.

## Concrete blockers recorded during audit

- The Meta observation listing path must prove that the server-held test grant workspace and operator workspace are identical before returning identifiers.
- Qualification currently checks admitted commercial envelope membership and native observation membership as separate predicates. The admission, native observation, and selected receipt tuple must be validated together.
- The admission store currently receives provider creation time as `sourceCapturedAt` and first-seen time as `observedAt`, then writes the latter to `commercial_envelope.source_captured_at`. These timestamps need distinct persistence semantics.
- The React qualification panel forwards `admitted.contactValue`, while the admission response intentionally returns bounded contact kind and provenance. The safe correction is an explicit protected server-side resolution and validation contract, not raw-value exposure.
