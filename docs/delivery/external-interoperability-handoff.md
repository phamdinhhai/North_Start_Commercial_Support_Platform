# External shared verification and interoperability handoff

Branch `candidate/external-interoperability-20261203`. Executable and test changes verified at `614b9b9e3c1e7ac5183d696b0eb182ff8160459a`. The preserved managed-continuity integration target is `d5bcaf1a5a922a462a52f2949da2680f1ebb9a05`. Its product and frontend tree IDs match implementation `e908788` and verification checkpoint `cfb4dc6`.

## Core handoff and lane disposition

Core was observed at `9479f0f7b6244e8e8d2b82778d72333266b20a24`, with `dedff2a` as merge base. The committed path comparison found zero overlap. Core had a local edit to `frontend/src/modules/integrations/IntegrationsPage.tsx`, which overlaps the previous External continuity wave. Core retains ownership of the UI and official registry. External performed no Core checkout writes.

The retained PG16.16 lane uses `package/native/bin/pg_ctl.exe` for server control and `pgsql/bin` for clients. Startup, shutdown, the maintenance URL, role, flags, suite list, evidence paths and exclusive ownership are in the [shared runbook](external-shared-pg16-verification-lane.md). Core can apply the runbook in its authorized checkout. Its current registry contains managed Pancake, operator health and checkpoint suites. Pancake technical schedule and POS MCP need official registration after convergence. The existing official CI sentinel is separate from the local lane.

The cluster became active during this wave. External stopped the instance at 08:51:41 local time before establishing the run owner. The server log records Attention and Distribution test traffic before shutdown. No runner verdict for that activity was inspected, so the Core run needs independent confirmation or a rerun by its owner. External left the cluster stopped and the lane available to Core. No direct Core acknowledgement is recorded. [Server log](D:/AI-for-Enterprise/ns-ep-pg16-1202/active-verification.log)

## Technical increments

| Package | Delivered | Evidence and boundary |
| --- | --- | --- |
| Official MCP SDK interoperability | A separate test package pins `@modelcontextprotocol/sdk@1.32.2`, upstream Git `3b73021a0a2272c0c04c3917bcdb03398b3ec63f`, and its npm integrity and MIT notice. The official client launches the bounded server over stdio and exercises initialization, version handling, discovery, schema validation, denial, retry after restart, revocation and shutdown. | Independent client test passed against a loopback backend stub. The optional PG test path `NS_EXTERNAL_MCP_SDK_VERIFICATION=true` adds the same client to the real Nest/PG suite and awaits the next reserved run. No tool server dependency was added to the application. |
| TikTok acquisition facts | The existing configured campaign report can validate expected currency/timezone against advertiser info and emit the advertiser-local day, native IDs, counts, decimal currency units and API product provenance. Context drift fails before reporting. | Existing static synthetic scope and donor-derived request shapes. The focused loopback connector and fixture-reader tests passed. Historical completeness remains `UNKNOWN`. |
| Messenger message context | `GET /v1/hybrid/messenger/messages/:messageId` retrieves matching committed webhook and history receipts scoped to the active signed history enrollment. It exposes the message reference, observation provenance and bounded coverage. Missing observations return null and delivery state remains `UNKNOWN`. | Typecheck, lint and architecture passed. The expanded Nest/Postgres suite awaits the reserved lane. Provider-object lookup, durable backfill and governed Messenger replies remain future work. |
| POS custody and a third recurring stream | Compatible schema design is ready for review. | Migration 018 and 029 limit source/custody to Pancake Conversations and Meta Page. The sync schema also constrains provider identities. A real POS API-key class or TikTok stream requires additive migration ownership. |
| Operations and commerce | The current Companion and MCP operation share the same order-context contract. The next pilot has a bounded scope and stop conditions. | Guided reconnect, interactive cadence, operations browser checks, embedded App, additional commerce observations and normal governed composition are pending. [Pilot readiness](external-pilot-readiness-package.md) |

## Reproduce the SDK tests

From `product/`, install the isolated test package once using `npm ci --prefix scripts/mcp-interop --ignore-scripts` with the retained D npm cache. `node --test scripts/mcp-interop/pos-client.test.mjs` runs the independent stdio test. For real PG acceptance, set `NS_EXTERNAL_MCP_SDK_VERIFICATION=true` and run `src/infra/integration/pancake-pos-mcp.integration.spec.ts` through `external-focused-pg.mjs` on the reserved lane. Existing baseline transport coverage runs with that flag unset.

At `614b9b9`, product typecheck, lint and strict architecture passed, alongside 37 focused Vitest tests and one official SDK stdio test. The isolated SDK lockfile audit reported zero known npm vulnerabilities at the time of the check. [Exact-SHA checks](D:/AI-for-Enterprise/ns-ep-pg16-1202/interoperability-614b9b9-checks.log)

Closeout measured approximately C 10.06 GiB free, D 13.85 GiB free and 2.70 GiB available RAM. The 93 worktrees were retained. The isolated interoperability package installed 95 dependencies. No application dependency install, extra worktree, donor clone, disposable database or provider activation occurred in this External wave. The cluster PID file and listener were absent, with zero External-owned verification processes.

Core owns the decision on additive stream/source/credential schema and official CI. Owner authorization is required before a live pilot for a named workspace/account, an approved provider permission, retained fields and a stop plan.
