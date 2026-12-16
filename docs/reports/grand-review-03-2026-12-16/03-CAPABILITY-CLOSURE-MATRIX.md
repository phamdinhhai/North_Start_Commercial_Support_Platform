# Capability status at the frozen baseline

| Business capability | Technical evidence | UX evidence | Live data | AI quality / acceptance |
|---|---|---|---|---|
| Sign-in, workspace and roles | OIDC / membership checks | Synthetic login and logout, both kits; real Viewer route checks | Education and live-commercial workspace identities reconciled | N/A · Owner UAT pending |
| Lead, customer and handoff | Nest + PostgreSQL in W1, readback after reload | Sales handoff, acceptance and follow-up exercised | Chat receipts associated with Leads; inferred identity quality requires audit | Embedded deterministic draft and correction demonstrated |
| Catalog, quotes and orders | Native price revisions and converted order link recorded | Issue, accept, convert in isolated browser | Operational revenue chain not reconciled | Customer/order Agent proposal quality pending |
| Payment evidence | PG corroboration tests | Full payment UI retest pending | Collection and recognized revenue unknown | Executive explanation pending |
| Meta and TikTok reporting | Binding, sync jobs and observations persisted | Live default page truncated at 100; synthetic fixture covers account-first selection | Acquired counts verified, provider denominator unknown | Copilot lacks metric access |
| Pancake Inbox | Durable receipts and conversation list | Live first 50 visible, next cursor present | 3 Pages; representative provider reconciliation pending | No model processing of live messages |
| Knowledge | Draft/approve/search backed by PG | Approved revision survives reload | Operational KB governance not sampled | Gate accepted unsupported payment-method evidence in F12 |
| Copilot and Workforce | Deterministic typed skills, durable Agent records; configured local model | Wrong-domain result reproduced; successor abstains; drawer loses thread on reload | Live hosted usage unverified | Historical model safety failure; offline regression and fresh pilot separate |
| Automation | Typed rules, explicit activation and pause, dedup tests | Manager evaluated five rules on PG | Operational schedule activation outside scope | New multi-step NL workflow through canonical outcome pending |
| Finance W2 / Fulfillment and Success W3 | Bounded design packages | GATED | GATED | OD-07-W2 / OD-08 |

**Traceable implementation.** App.tsx mounts the CRM, Inbox, Pipeline, Products, Work Center, Ads, Knowledge, AI Center, Operations, Intelligence, Integrations, Reports and Settings surfaces. Visibility and action authority depend on session and route. The [literal endpoint inventory](source-endpoints.json) identifies controller source for navigation and integration review. It includes routes without proven runtime consumers. An exhaustive orphan/legacy-route determination remains pending.

| Surface | Composed chain and decisive seam |
|---|---|
| Integrations | AccountAuthStep / ResourceExplorerStep → AccountFirstIntegrationController → AccountFirstIntegrationService → credential boundary and account-first store → migration 069. Bulk binding and actual sync jobs are separate |
| Ads | DurableAdsReporting → GET /v1/ads/reporting → AdsReportingController → ADS_REPORTING_STORE → PgAdsReportingStore. PgLiveAdsReportingAdapter participates in connector execution; its paging code does not automatically reach the public controller |
| AI | UniversalCopilotDrawer → AiCenterController → UniversalCopilotService → CommercialSkillRunnerService → CommercialSemanticLayerService, wired in ai-sales-copilot.module.ts. Separate Sales Copilot branch can call HttpModelProvider after policy checks, then validates generated fields |
| Work | WorkflowAutomationTab → WorkflowAutomationController → WorkflowAutomationService → PostgreSQL evaluators, runs and canonical WorkItems. Explicit draft activation does not demonstrate delivery of a scheduled occurrence |
| Orders | Customer and catalog UI → RevenueContinuityController → native quote/order/payment persistence. Synthetic converted quote/order and historical price readback provide E5 for W1 |

M0–M7 retain the established definitions. Historical M4/M5 claims stay at their original artifacts. No GR03 result establishes M6 Owner acceptance or M7 commercial validation. The [25-journey register](05-JOURNEY-AND-VISION-REGISTER.md) records specific limits.