# GRAND-REVIEW-01 — Reconciled Implementation Backlog & M1–M4 Release Roadmap (18)

**Review Reference Baseline:** `a857e422fff33b5e224d7e8e7f37c02644dcdc54`
**Frozen M1 Engineering Baseline SHA:** `576e72ca454b53fb40289aa99bd9ae8a0285246a` (Hosted CI `#48206164022` & `#48206156619` — 4/4 PASS)
**Status Values:** `COMPLETED_VERIFIED` | `IN_PROGRESS` | `READY_FOR_EXECUTION` | `BLOCKED_EXTERNAL` | `DEFERRED`

---

## 1. Frozen M1 Engineering Baseline (PR #6 — `HOLD` Pending Owner Merge Authorization)

- [x] **M1-BASE (`a857e42..576e72c`):** Migrations `001..053`, **79/79** PG16 integration suites, `RESTORE_TABLES` covering `001..053`, 59/59 frontend contracts + post-build `verify:build-artifacts`, **11/11** cross-boundary HTTP suite, mandatory **UI-only Native CRM Playwright** (0 API fallback, Manager + Sales + RBAC on PG16 + Chromium, 3 real Product bugs fixed at `a16a4e2`/`31d8b69`/`576e72c`), local operational DB forward migration rehearsal (`050 -> 053`), `security:audit` clean (`0` waivers). **Status:** `COMPLETED_VERIFIED` — see `m1-release-qualification-package.md`.

---

## 2. Successor Engineering Backlog (`candidate/m2-m3-controlled-pilot` — Do NOT Expand PR #6)

### M2 — Controlled Native CRM Pilot (Pilot A — Zero External Provider Dependency)
- [ ] **M2-INV-01 (`§12`, Engineering):** Implement real frontend `/v1/app/#/invite/accept` route & pre-membership OIDC authentication flow consuming `/v1/workspace/invitations/accept`, verified end-to-end with expiry/replay/wrong-identity/escalation negatives. **Status:** `READY_FOR_EXECUTION`.
- [ ] **M2-UX-01 (`§11`, Engineering):** Complete 6-persona Daily Operations UX review (`m2-daily-operations-ux-review.md`) & fix high-value friction (remove internal ADR/invariant/schema jargon from ordinary Sales/Customer surfaces). **Status:** `READY_FOR_EXECUTION`.
- [ ] **M2-DIST-01 (`§13`, Engineering):** Resolve Attention warning threshold inconsistency (`10m` = `600s` vs `594s` from `66%` integer ratio) into one authoritative calculation + verify per-workspace vs deployment feature gating. **Status:** `READY_FOR_EXECUTION`.
- [ ] **M2-AUTO-01 (`§14`, Engineering):** Wire `WorkflowAutomationService` to invoke authoritative `PilotWorkItem` creation (not `audit_record` only) so overdue Lead -> rule -> single authoritative WorkItem -> visible to Sales -> Sales completes -> reflected in Automation & Attention evidence without replay/restart duplication. **Status:** `READY_FOR_EXECUTION`.
- [ ] **M2-CRM-02 (`§16`, Engineering):** Verify General Sales AND Education Starter Kits through browser workflows + complete local runtime interactive UX walkthrough (`GR-E`). **Status:** `READY_FOR_EXECUTION`.

### M3 — Authorized Live External Data & Intelligence Pilot (Pilot B)
- [ ] **M3-OAUTH-01 (`§§4–7`, Engineering):** Complete OAuth-to-Product connection lifecycle (browser consent -> automatic `GET` callback -> bounded pending grant -> encrypted `CREDENTIAL_BROKER` custody -> provider-specific protocol/scope profiles verifying Google Ads non-read-only scope, TikTok, Zalo OA, Meta Lead Ads -> resource discovery & selection -> connection `ACTIVE` -> `ConnectWizard` OAuth UI + server-side refresh lifecycle). **Status:** `READY_FOR_EXECUTION` *(protocol foundation at `7cc8129` only)*.
- [ ] **M3-SYNC-01 (`§8`, Engineering):** Wire `CONNECTOR_CHECKPOINT_STORE` reads + lease fencing (`claimLease`/`releaseLease`) into live Ads & Pancake POS acquisition loops; add explicit `fetched`/`valid`/`invalid`/`persisted`/`revised`/`duplicate`/`failed`/`quarantined` malformed-row accounting without advancing watermarks over malformed/failed rows. **Status:** `READY_FOR_EXECUTION`.
- [ ] **M3-POS-01 (`§9`, Engineering):** Render `pos_order_observation` (Order details, Payment observation, Refund observation, ADR-008 disclosure) directly in Customer 360 & Revenue Intelligence UI, and verify Ads Workspace displays latest revised reporting values. **Status:** `READY_FOR_EXECUTION`.
- [ ] **M3-AI-01 (`§15`, Engineering):** Expand `HttpModelProvider` PII/secret redaction beyond basic email/phone regex, enforce explicit distinction between application cost estimator vs vendor billing cap, and document honest injection-fencing limits in activation package. **Status:** `READY_FOR_EXECUTION`.

---

## 3. External Owner Decisions & Deferred Capabilities (Separate from Engineering Work)

- [ ] **OWNER-M1-MERGE:** Owner authorization to lift PR #6 `HOLD` (`DEC-03`) and merge frozen M1 Engineering Baseline (`576e72c`). **Status:** `BLOCKED_EXTERNAL`.
- [ ] **OWNER-POL-RATIFY (`§13`):** Owner ratification of `DIST-POL-01..04` & `ATT-POL-01..05` (`owner-policy-ratification-package.md`) for specific pilot workspaces. **Status:** `BLOCKED_EXTERNAL`.
- [ ] **OWNER-LIVE-CREDS:** Provision authorized live provider credentials / OAuth apps after `M3-OAUTH-01` closes (`LIVE_VERIFIED = 0/14`). **Status:** `BLOCKED_EXTERNAL`.
- [ ] **OWNER-LLM-AUTH:** DPA, vendor billing limit, and secret provisioning before switching `MODEL_PROVIDER_MODE` from `disabled` to `openai_compatible`. **Status:** `BLOCKED_EXTERNAL`.
- [ ] **W8-A-02 (`GR05-F01-CRM`):** External CRM destination persistence & HubSpot OAuth. **Status:** `DEFERRED` (P2 — never blocks Native CRM).
- [ ] **M4-PROD (`W8-H-01`):** Production cutover (`Keycloak > 26.1.4`, KMS, off-host WAL/DR, DNS/ACME, immutable image boot). **Status:** `BLOCKED_EXTERNAL` (**Production NO-GO**).
