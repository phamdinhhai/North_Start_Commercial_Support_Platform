# GRAND-REVIEW-01 — Consolidated Findings Register

**Baseline:** candidate `a857e422fff33b5e224d7e8e7f37c02644dcdc54`  
**Evidence policy:** source-inspected findings are not runtime-verified until reproduced by HTTP/browser/PG evidence.

## Critical P0 findings

| ID | Capability | Observed defect | Evidence class | Disposition |
|---|---|---|---|---|
| GR02-F01 | Revenue continuity / Journey I | Revenue UI reads `orderId`/`paymentId` while backend returns `id`; payment payload omits required currency/evidence and uses invalid `deposit` entry kind; intelligence response shape differs. | Source-inspected, deterministic contract mismatch | Fix lane assigned |
| GR02-F02 | Native CRM intake / Journey B | Lead intake source channels/custom field key/utterance and Customer contact/link payloads do not match backend validators/RBAC. | Source-inspected, deterministic contract mismatch | Fix lane assigned |
| GR02-F03 / GR10-F01 | ADR-011 CE-1 | `commercial-state-adr011.ts` is unit-tested but not called by runtime Pilot command path; legacy transition engine remains active. | Source-inspected, contradicted completion claim | Wiring lane assigned |
| GR03-F01 | Distribution / Journey D | Bulk proposal endpoint writes audit only and does not create real distribution proposals; policy CRUD is missing/feature-disabled by default. | Source-inspected | Separate implementation required |
| GR06-F01 | AI Copilot / Journey H | Frontend reads keys different from backend (`extractedNeeds`, `nextBestAction`, `suggestedQualification`). | Source-inspected, deterministic contract mismatch | Fix lane assigned |
| GR06-F02 | Workflow automation | Frontend sends wrong rule payload keys and misreads runs/findings; save path returns 400. | Source-inspected, deterministic contract mismatch | Fix lane assigned |
| GR06-F03 | Knowledge approval / Journey H | UI approve mutation sends `{}` while backend requires `expectedRevision`. | Source-inspected, deterministic contract mismatch | Fix lane assigned |
| GR05-F01 | External sync | 9/14 composed connectors fetch/count but do not persist normalized data to product destinations. | Source-inspected | Do not claim destination completeness; design admission lanes |
| GR05-F06 | Live/synthetic classification | `sourceIntegration=true` is conflated with synthetic classification in frontend live mode. | Source-inspected, deterministic | Fix lane assigned |
| GR08-F01 | Production transport | Production hardening requires `PUBLIC_BASE_URL`/`OIDC_REDIRECT_URI` absent from production env baseline; boot crash likely. | Source-inspected, falsifiable at boot | Ops fix lane |

## High P1 findings

| ID | Area | Finding | Evidence class | Disposition |
|---|---|---|---|---|
| GR02-F04 | Identity graph | Durable identity candidate queue is not populated by intake/import; contact-point HMAC requirement needs verification. | Source-inspected | Implement after P0 contracts |
| GR02-F05 | Onboarding | No guided onboarding; raw OIDC issuer/subject required for team membership. | Source-inspected | UX/identity lane |
| GR02-F06 / GR07-F01 | Flexibility | Settings cannot add/edit custom fields or add/remove stages; intake hardcodes Education fields. | Source-inspected | P1 UX lane |
| GR02-F07 | Retention | Repeat episode fails for customers without prior Deal; sales Customer 360 access is blocked. | Source-inspected | P1 CRM/RBAC lane |
| GR02-F08 | Data model | Legacy `crm_customer_lead_link` and ADR-012 identity link tables overlap; list queries contain N+1 ownership checks. | Source-inspected | Architecture/data decision |
| GR03-F02 | Operations | Attention/Distribution feature flags default off and Wave 6/7 journeys lack browser E2E. | Source-inspected | Runtime/E2E lane |
| GR05-F02 | Provider auth | OAuth connectors are token-paste roadmap only; Google SA protocol incomplete; Meta Lead Ads path reads Messenger conversations. | Source-inspected | Provider-specific lanes, no live claim |
| GR05-F03 | Webhooks | Manifests advertise webhooks while ingress is fixture-gated. | Source-inspected | Downgrade claims or implement ingress |
| GR05-F04 | Sync | Connector pulls do not persist provider cursors/checkpoints; recurring sync can miss high-volume records. | Source-inspected | Sync cursor design |
| GR06-F04 | AI | Copilot is deterministic regex/template only; no model boundary, evaluation, cost or prompt governance. | Source-inspected | Mark generation mode honestly; later model RFC |
| GR06-F07 | Automation | Bounded automation is manual HTTP only; no worker tick/outbox/action bridge. | Source-inspected | P1 automation lane |
| GR08-F02 | Readiness | Probe hardcodes migrations 001–029 while current head is 052. | Source-inspected | P1 ops fix |
| GR08-F03 | Restore | Restore rehearsal omits Wave 3–7 tables/triggers. | Source-inspected | P1 ops fix |
| GR08-F07 | Identity security | Identity graph list scope is broad and `hasDownstreamReference` trusts client flag. | Source-inspected | P1 security fix |
| GR07-F04 | UX | Lead outcome gate omits canonical `FollowUp`; synthetic copy appears on real leads; Meta qualification panel overmounts. | Source-inspected | P0/P1 frontend lane |

## Evidence limitations

- Candidate CI is strong but does not prove every journey is browser-complete.
- Local Product, Keycloak and isolated PostgreSQL were unavailable during baseline review.
- Connector parity is static contract parity, not live provider execution.
- Unit/PG test presence is not proof of runtime composition; GR10-F01 demonstrates this directly.
- Main worktree was dirty/mid-cherry-pick and was not modified.
