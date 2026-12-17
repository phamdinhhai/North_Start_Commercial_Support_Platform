# Journey and vision register

The verdict applies to the stated scope. Every Owner/pilot decision is pending. Supporting artifacts are linked in the [visual index](visual-index.html). Journey aliases preserve original IDs.

| ID | Business task and entry | Persona | Existing references | Current observation and acceptance gap |
|---|---|---|---|---|
| GR03-J01 | Session and workspace · / | admin, manager, sales, viewer | J-RCX-06/07 | PARTIAL — OIDC login, logout and signed-out reload observed; session switch across two simultaneously active memberships pending. |
| GR03-J02 | Workspace onboarding · /settings | admin | J-RCX-06 | PARTIAL — Two Starter Kits applied and read back. Fresh tenant provisioning, digest-key lifecycle and initial member invite not replayed end to end. |
| GR03-J03 | User and role administration · /settings | admin | J-RCX-06/07; ADR-006 | PARTIAL — Viewer denial and role-specific actions checked. Create, role-change and revocation audit not yet visually replayed. |
| GR03-J04 | Meta account to Ads · /integrations → /ads | admin | EPX; J-RCX-04 | PARTIAL — One stored parent, five active resources. Wizard selection and sync display exercised on fixture. Live source totals and account-level reconciliation pending. |
| GR03-J05 | TikTok account to Ads · /integrations → /ads | admin | EPX; J-RCX-04 | PARTIAL — Eight active advertisers, 1,999 observations. Token freshness at provider and matched upstream sample pending. |
| GR03-J06 | Pancake account to Inbox · /integrations → /inbox | admin, sales | EPX; J-RCX-05 | PARTIAL — Three bound Pages and 620 receipts. Source-to-person identity and provider history completeness pending. |
| GR03-J07 | Manage connected sources · /integrations | admin | EPX; J-RCX-06 | PARTIAL — Entered normal discovery; reuse, pause, rescope and retry with prior real authorizations not exercised. |
| GR03-J08 | Marketing Intelligence · /ads | marketing as viewer or manager | J-RCX-04; AIJ-H | FAIL — Public reporting projection hides observations behind a 100-row read. Current live release lacks continuation. Provider-side metric parity unknown. |
| GR03-J09 | Lead intake · /leads | sales, manager | J-RCX-03; I-07 | PARTIAL — Synthetic native Lead and handoff in W1. Ads linkage and complete Golden A missing. |
| GR03-J10 | Lead qualification · /leads → detail | sales | AIJ-C; J05 | PARTIAL — Deterministic embedded Lead analysis, correction and persisted follow-up. Raw evidence echo and relevance require review. |
| GR03-J11 | Lead assignment · /leads → detail | manager, sales | J-RCX-08 | PARTIAL — Synthetic handoff and acceptance observed. Full distribution policy and repeat delivery not owner accepted. |
| GR03-J12 | Omnichannel Inbox · /inbox | sales, manager | J-RCX-05; AIJ-B | PARTIAL — Live list returns first 50 conversations with next cursor. Complete real-data conversation to customer/handoff not demonstrated. |
| GR03-J13 | Customer 360 · /customers | sales, manager | J-RCX-05; AIJ-D | PARTIAL — UI and AG-04 present. End-to-end identity, timeline, cross-module links and scoped user journey pending. |
| GR03-J14 | Follow-up · /tasks or /leads | sales | AIJ-01; J-RCX-03 | PARTIAL — Canonical synthetic WorkItem persisted after reload; reassignment, close and recovery not completely recorded. |
| GR03-J15 | Pipeline · /pipeline | manager, sales | J-RCX-03; ADR-011 | PARTIAL — Both kits show distinct configured pipelines; all Deal states and terminal corrections not exercised. |
| GR03-J16 | Catalog and prices · /products | admin, manager, sales | W1; GR02-F-03 | PARTIAL — Price revision and historical snapshot checked in W1. Full both-kit role matrix pending. |
| GR03-J17 | Quote to order · /customers | manager, sales | W1; AIJ-I | PASS — Scoped synthetic scenario issued, accepted and converted quote; PG corroborated linked confirmed order and previous price. Alternative/recovery cases pending. |
| GR03-J18 | Payment and reconciliation · /intelligence | admin, manager | W1; GR02-F-04 | PARTIAL — PG transition/corroboration tests; collection distinct from native order and accounting. Full browser maker/checker journey pending. |
| GR03-J19 | Daily Work Center · /tasks | sales | AIJ-01; J-RCX-03 | PARTIAL — Follow-up persisted. Full priority and completion metrics need personas, density and interrupted-work acceptance. |
| GR03-J20 | Manager operations · /operations | manager | J-RCX-02; AG-03 | PARTIAL — W1 manager briefing and rule evaluation run. Pilot intervention outcomes and calibrated workload thresholds pending. |
| GR03-J21 | Knowledge management · /knowledge | admin, manager, sales | KB-01; AIJ-F | PARTIAL — Draft excluded; approved revision found after reload. Revise, expire, revoke and browse access as all roles pending. |
| GR03-J22 | Universal Copilot · shell → Trợ lý AI | existing authenticated roles | H3-AI-01; AIJ-G/H | PARTIAL — Wrong-domain answer reproduced and candidate retested. Advertiser metrics, durable resume, streaming and model-backed task quality pending. |
| GR03-J23 | AI Workforce · /ai-center | admin, manager, sales | AG-03/04/06/09; AIJ-01 | PARTIAL — Durable proposals have E2 evidence. Whole UI review cycle, restart/resume and accepted business outcome pending. |
| GR03-J24 | Automation · /operations | admin, manager | AUT-T01..10 | PARTIAL — Synthetic five-rule evaluation. Complete authored version → trigger → receipt → paused recovery through UI pending. |
| GR03-J25 | Executive reporting · /reports and /intelligence | owner as admin or manager, scoped viewer | J-RCX-01/04/07 | PARTIAL — Signed-in permission split observed. Matched revenue denominator, restricted Viewer decision support, commercial adoption pending. |

## 17 December scoped retest on d4f2b2f

J08 has composed Ads/Copilot parity on two synthetic workspaces. J22 has scoped browser restart evidence in Hosted CI plus a separate synthetic drawer retry. Native zoom and the mobile composer have new screenshot evidence. The seven PDX journeys do not close the 25 GR03 journeys. Golden A/B/C remain PARTIAL for the joined acceptance scope. The [manifest](evidence-manifest.json) indexes each run and the corrected full-viewport capture.
