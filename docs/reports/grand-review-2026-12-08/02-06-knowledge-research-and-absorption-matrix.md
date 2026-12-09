# GRAND-REVIEW-01 — Knowledge, Research Inventory & Absorption Matrix (02 & 06)

**Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54` (CI `#48028051186`)
**Remediation Candidate:** `32f084f` on `candidate/integrated-ads-j02-j01`
**Evidence Class:** Source-inspected across candidate repo, ChatbotX/Sashi Phase 1–2 research worktrees, and external benchmark artifact.
**Coverage Map:** Satisfies GRAND-REVIEW-01 deliverables **02 (Knowledge and Research Inventory)** and **06 (Competitive Research and Absorption Matrix)**.

---

## 1. Historical Research Corpora & Provenance

| Corpus / Wave | Exact Root Path | Key Contents | Status |
|---|---|---|---|
| Sashi / Base / MISA Vietnamese CRM Benchmark | `C:\Users\admin\.gemini\antigravity\brain\d5e9c2c4-d884-4460-9910-ea92db41379e\crm-benchmark-sashi-base-misa-vs-north-start-2026-12-08.md` | 12-dimension comparison of Sashi.vn, Base CRM, MISA AMIS CRM vs North Start (`77a0b7d`), defining Wave 7 absorption items and 5 non-negotiable red lines. | Recovered; partially absorbed in Wave 7 (`c6765f1`) |
| ChatbotX + Sashi Phase 1 Research | `D:\AI-for-Enterprise\ns-research-chatbotx-sashi\docs\research\strategic-capability-research\chatbotx-sashi\` | 24 reports (`00..24`), machine manifest, 5 isolated PoCs (`attention.ts`, `poc-b-to-e.mjs`, `postgres-spike.sql`). | Accessible; clean-room reference |
| ChatbotX + Sashi Phase 2 Research | `D:\AI-for-Enterprise\ns-research-chatbotx-sashi-phase2\docs\research\strategic-capability-research\chatbotx-sashi-phase2\` | 100+ files: `01-chatbotx/` (14 atlases), `02-sashi/` (76/76 GitBook articles + 20 UI reviews + 7 deep studies), `03-license-and-provenance/` (`LX-01..11`), `04-verification/`, `05-northstar-absorption/`. | Accessible; zero donor lines copied |
| Native Capability Backlog & Reclassification | `docs/research/chatbotx-sashi-native-backlog-2026-11-27/` | Traceability, backlog, legal provenance, and `03-native-crm-reclassification-2026-12-08.md` (`M1..M4`, `NCB-CRM-01..04`). | In candidate repo |
| Decision-Demand Research (W2a–W2d) | `docs/reports/decision-demand-2026-11-13/research/` | Omnichannel OSS, Ads Data Manager, CRM Domain Integration, Vietnam Ecosystem Legitimacy, synthetic spikes. | In candidate repo |
| Platform Intelligence R4.10 & Registries | `docs/research/platform-intelligence-r4.10/`, `docs/research/registries/decision-register.json` | OSS reuse matrix, license review, Pancake/Ads/Social research. All 7 canonical open decisions now `RESOLVED_BY_ADR`. | In candidate repo |
| Adaptive Integration & Pancake Continuity | `docs/research/adaptive-integration-2026-11-14/` | HAR derivations, read contracts, protocol capability registry (research reference; private mutation APIs prohibited). | In candidate repo |
| R4.16–R4.16.3 OSS Absorption & Community Reuse | `docs/reports/r4.16-native-oss-absorption/`, `docs/reports/dual-agent-product-audit/external-community-reuse-register.md` | Authoritative ledger of adopted vs studied/blocked OSS donors with pinned SHAs and license boundaries. | In candidate repo |

---

## 2. Donor Repository & Reference Platform Disposition Ledger

> **Research != Integration Principle (2026-12-08):** Researching Sashi, Base CRM, MISA AMIS, HubSpot, Salesforce, Twenty, or Frappe CRM primarily serves **capability absorption** into North Start Native CRM — never an assumption that every researched CRM needs a connector. Roles are explicitly separated into: `Competitive reference`, `Capability absorption`, `Code donor`, `Migration source`, `Optional integration`, `Strategic integration`.

| Donor / Platform | Pinned SHA / Version | Strategic Role | License / Legal Boundary | Actual Reuse in Candidate |
|---|---|---|---|---|
| **Sashi.vn** | Public docs + read-only REA | `Competitive reference` · `Capability absorption` | Proprietary SaaS — code/UI/private APIs **PROHIBITED** | Clean-room: `L0..L8` + `delay`/`cancel`, 3-col Cockpit, 4 Funnel/Cohort reports, 5-status WorkItem, 7-day duplicate phone signal, proposal-only Distribution, Repeat-Purchase episode. |
| **Base CRM (Base.vn)** | Market benchmark | `Competitive reference` · `Capability absorption` | Proprietary SaaS — reference only | Clean-room: `rottingDays`, `mandatoryFields` (`UNKNOWN` exception), `winProbabilityPct` (separated from Verified Revenue), Smart Views (Layer 5). |
| **MISA AMIS CRM** | Market benchmark | `Competitive reference` · `Capability absorption` | Proprietary SaaS — reference only (ERP/Accounting **REJECTED**) | Clean-room: optional Multi-Branch (`branchId`), 1-click Repeat-Purchase episode, multi-perspective reporting. |
| **ChatbotX** | `fdd7ccf4f5a2` | `Competitive reference` · `Capability absorption` | Split MIT + Commercial Enterprise — **0/11 cleared** | Zero donor lines copied. Clean-room Attention watermark/IANA SLA, AI draft citations, bounded workflow rules (`NCB-WF-01`). Rejected: permissive `member-scope.ts`, `@xyflow`, Redis/BullMQ sprawl. |
| **Chatwoot** | `5d1afdf3b2f3` / v4.19.1 | `Code donor` (selective) · `Capability absorption` | MIT outside `enterprise/` | Adopted: `chatwoot-conversation-helper.mjs` + MIT Messenger parser mapping. Rails/DB/conversation=Lead rejected. |
| **Atomic CRM** | `832b07a89be2` | `Code donor` (UI/buckets) · `Capability absorption` | MIT | Adopted: React admin/list/form primitives + timezone task buckets. Zero Supabase/`merge_contacts`. |
| **Twenty** | `b83122a` / v2.58.0 | `Capability absorption` (UI) · `Optional integration` (`M4+`, **DEFERRED**) | AGPLv3 + S7 server; MIT UI | Compatible UI visual primitives adapted; zero AGPL server code/schema imported. |
| **HubSpot** | `@hubspot/api-client@14.1.3` | `Competitive reference` · `Migration source` · `Optional integration` (**DEFERRED** to P2) | Apache-2.0 | 2 read-only connectors + `ADR-013` `ExternalCrmObservationNormalizer` (`16a1522`) preserved; destination persistence & OAuth deferred (`GR05-F01-CRM`). |
| **Salesforce (`JSforce`)** | `d0837cb343dd` | `Competitive reference` · `Migration source` · `Optional integration` (**DEFERRED**) | MIT | Not composed (`0` manifests/controllers); deferred until justified enterprise demand. |
| **Provider SDK Donors** (Meta, Google Ads, TikTok, Pancake, Zalo OA) | OpenPromo `0.13.0`, TikTok SDK, Meta SDK `27.0.0`, Activepieces FB Leads, `pancake-pos-mcp`, `field-vn/zalo` | `Code donor` · **`Strategic integration`** | Permissive MIT / Meta Platform | Active in `product/src/adapters/` directly feeding Native Commercial Operations (Messaging, Ads, POS). |
| **Permanently Rejected** | `frappe/crm`, `erxes`, `OneChat`, `ERPNext`, `Libredesk`, `ZaloCRM`, `zca-js`, `aiecos-social-crm`, `Nango` (ELv2), `n8n` (Sustainable Use) | `Competitive reference` only (code **REJECTED**) | AGPL/GPL/ELv2/ToS | Zero code imported. `zalo-personal-companion` is a separate policy-restricted local workstation companion. |

---

## 3. High-Value Research Absorption Matrix (Absorbed vs Unabsorbed)

| Priority | Capability / Backlog ID | Reference Platform | Current North Start State | Remaining Gap | Adoption Decision |
|---|---|---|---|---|---|
| **P0** | 2-Tier Pipeline (`L0..L8` + `delay`/`cancel`), Rotting, Mandatory Fields (`UNKNOWN`), Win Probability (`NCB-CRM-01`) | Sashi, Base CRM | Wave 3+7 (`045`, `052`) + `ADR-011` wired at `98e76d0` | Settings UI cannot add/edit custom fields or add/remove stages (`GR02-F06`/`GR07-F01`); `W7-J01..J07` browser E2E pending | **ABSORBED (P1 UX/E2E closure)** |
| **P0** | Deterministic Lead Distribution & Bulk Proposals (`NCB-DIST-01/02`) | Sashi, Base/MISA | Bulk endpoint now delegates to `DistributionProposalCommandService` (`32f084f`, `GR03-F01` closed) | Policy CRUD HTTP/UI missing; `DISTRIBUTION_ENABLED` defaults OFF; Owner policies `DIST-POL-01..04` remain OPEN | **ABSORB_NOW (Policy UI) / GATED (`DIST-POL-01..04`)** |
| **P0** | Normalized Destination Persistence & Cursors for 9/14 Connectors (`NCB-PROV-01/02`) | Airbyte CDK, Provider SDKs | 14/14 composed; 5/14 messaging persist receipts | 9/14 Ads/CRM/POS connectors return counts only (`GR05-F01`); 0/14 persist provider cursors (`GR05-F04`) | **ABSORB_NOW (Vertical slices)** |
| **P1** | Conversation Attention & Working-Time SLA (`NCB-ATT-01/02`) | ChatbotX | Engine + `AttentionSlaTab` + `AttentionReadPanel` implemented | Feature flag defaults OFF & blocked in `production`; Owner policies `ATT-POL-01..05` OPEN | **GATED (`ATT-POL-01..05`)** |
| **P1** | Duplicate-Phone Queue & Reversible Identity Graph (`NCB-SASHI-02`, `ADR-012`) | Sashi, MISA/Base | Migration `051` + `IdentityGraphService` hardened (`108e2a9`, `GR08-F07` closed) | Intake/CSV do not yet write to `crm_identity_candidate` (`GR02-F04`); overlaps `crm_customer_lead_link` (`GR02-F08`) | **ABSORBED (P1 wiring & convergence)** |
| **P1** | Background Worker Tick for Bounded Workflow Automation (`NCB-WF-01`) | ChatbotX, Sashi | 5 SQL-bounded rules + kill switch + frontend contract fixed (`b31a725`) | Manual HTTP `POST /v1/automation/evaluate` only; no `sync-worker` periodic tick or outbox (`GR06-F07`) | **ABSORB_NOW (Worker tick)** |
| **P1** | Interactive OAuth2 Redirect & Token Refresh (6/14 Connectors) | Nango (clean-room contract) | Token-paste roadmap only in `ConnectWizard` (`GR05-F02`) | No browser OAuth2 redirect/callback or refresh-token rotation | **ABSORB_NOW (Wave 8)** |
| **P2** | Governed LLM Provider Boundary + Dual-Store Vector RAG (`NCB-AI-01..03`) | ChatbotX (`LX-06/07/09`) | Deterministic Vietnamese Education regex + lexical KB (`b31a725` UI fixed) | Zero LLM SDK/eval/cost/prompt governance (`GR06-F04`); no `pgvector` dual-store RAG | **DEFERRED (`M3` / Post-Pilot RFC)** |
| **P2** | External CRM Expansion (`JSforce`, `Twenty` API) & VN Commerce (`Pancake POS` live, `Sapo`, `KiotViet`) | HubSpot, Salesforce, Twenty, Pancake POS | `ADR-013` mapper aligned (`df3d34f`), still dead code until HubSpot persistence wired | Deferred to `M4`; zero ERP/accounting/warehouse core (`NCB-REJ-04`) | **DEFERRED (`M4`)** |
| **Gated** | Outbound Messaging & Conversion Export (`NCB-PROV-03`, `NCB-PROV-04` outbound) | Pancake Send, Zalo OA, Meta CAPI, Google Data Manager | `PRODUCTION_CAPABILITY_CATALOG = []` (deny-all) + `outbound-send-policy.ts` | Intentionally **BLOCKED** pending per-capability ADR, consent, SoD, readback, kill switch | **BLOCKED BY POLICY** |

---

## 4. Non-Negotiable Permanent Rejections

1. **NCB-REJ-01:** Contact-centric `Customer = Lead` collapse and permissive `member-scope.ts` (`undefined -> true`).
2. **NCB-REJ-02:** Auto-merging customers by phone (`I-06`, `ADR-012`) and treating distribution proposals as accepted Sales ownership (`DIST-POL-04`).
3. **NCB-REJ-03:** Visual chatbot/flow builder (`@xyflow`), arbitrary script execution, generic workflow engine (`n8n`), or Redis/BullMQ sprawl.
4. **NCB-REJ-04:** Proprietary Sashi code/UI/private-API reuse, ERP/accounting/e-invoice/warehouse core, and conflating `Won`/`Order`/`Forecast` with `Verified Revenue` (`ADR-008`).
5. **License/Legitimacy:** Zero embedding of AGPL/GPL/anti-compete code (`frappe/crm`, `erxes`, `OneChat`, `ERPNext`, `Twenty` server, `ZaloCRM`), `0/11` cleared ChatbotX packages, zero server-side `zca-js` or scraping.
