# North Start — M1 Engineering Baseline Release Qualification & Merge Decision Package

**Date:** 2026-12-09
**Target PR:** PR #6 (`candidate/integrated-ads-j02-j01` -> `main`, `OPEN`, **`HOLD` preserved pending explicit Owner merge authorization**)
**Qualified Engineering Candidate SHA:** `576e72ca454b53fb40289aa99bd9ae8a0285246a`
**Verdict:** **QUALIFIED FOR M1 ENGINEERING BASELINE MERGE REVIEW** (PR #6 remains `HOLD`; Production remains `NO-GO`; `LIVE_VERIFIED = 0/14`)

---

## 1. Finite M1 Scope Freeze Boundary

M1 freezes the engineering baseline around `576e72ca454b53fb40289aa99bd9ae8a0285246a` (migrations `001..053`) so PR #6 does not expand indefinitely. All post-M1 pilot usability, complete OAuth browser-to-custody-to-resource connection lifecycle, checkpoint-driven acquisition, POS UI readback, real browser invitation acceptance, and authoritative Automation WorkItem execution move to the successor branch **`candidate/m2-m3-controlled-pilot`**.

## 2. Qualification Checklist & Evidence

| Qualification Dimension | Evidence at `576e72c` | Result |
|---|---|---|
| **Exact Git & Artifact Identity** | Source SHA = Backend `dist/build-identity.json` = Frontend `dist/build-identity.json` = `576e72ca454b53fb40289aa99bd9ae8a0285246a` (`servedMatchesArtifact=true`, 60 assets); `docs/canonical/**` unmodified; 0 files >= 500 lines. | **PASS** |
| **Hosted CI Release Gate (4/4 Jobs)** | Push `#48206156619` & PR `#48206164022`: `product` (7m20s, **79/79** PG16 suites, >=80% coverage, strict arch 0 findings), `Browser operator workflow` (7m59s, incl. mandatory UI-only Native CRM 0-API-fallback journey), `React frontend build and contract` (59/59 + `verify:build-artifacts`), `Focused J02 & Ads PG` (1m13s). | **PASS** |
| **Migration 053 Forward & Existing-Data Rehearsal** | Applied `051` -> `052` -> `053` cleanly against preserved local operational PostgreSQL `127.0.0.1:55460/north_start_op` (50 -> 53 migrations, 3 existing workspaces preserved intact, `ready=/health/readiness:200`). | **PASS** |
| **Restore & Rollback Compatibility** | `RESTORE_TABLES` covers all tables from migrations `001..053` (`restore-rehearsal.test.mjs` PASS; Hosted CI disposable PG16 backup/restore PASS; `053_*.down.sql` clean rollback). | **PASS** |
| **Security, Credential & Invitation Token Safety** | AES-256-GCM encrypted credential custody & browser sessions; `workspace_invitation` stores SHA-256 `token_hash` only; `pos_order_observation` SQL `CHECK (verified_revenue_mutated = FALSE)`; SSRF URL allowlists on external connectors & `HttpModelProvider`; OIDC token verification + `canGovernIdentity` RBAC fix (`576e72c`). | **PASS** |
| **Tenant & Role Isolation** | Multi-tenant PG16 isolation suite + Hosted CI UI-only Playwright verified Manager, Sales owner, Other Sales (`403` -> `#/access-denied`), and Foreign workspace (`qa-browser-b`, zero cross-tenant leaks). | **PASS** |
| **Dependency & License Audit** | `npm run security:audit`: **PASS** (production clean, 0 high/critical vulnerabilities, 0 dev-only waivers applied); `frontend` audit clean in Hosted CI. | **PASS** |
| **Feature Availability Truthfulness** | Unimplemented webhooks declared `webhooks: false` (`14/14` parity PASS); HubSpot persistence/OAuth explicitly `DEFERRED`; AI defaults to `DISABLED_MODEL_PROVIDER` (`DETERMINISTIC_RULES` / `MODEL_ASSISTED_TEST_DOUBLE` honest disclosure); Distribution/Attention default `enabled: false`. | **PASS** |
| **Protected Branch Integrity** | `main`, `ns-ep-1202`, and `docs/canonical/**` untouched; PR #6 `mergeStateStatus=CLEAN`, `HOLD` preserved (`DEC-03`). | **PASS** |

## 3. Known Non-Blocking M1 Limitations (Scoped to M2/M3 Successor Branch)

Incomplete optional capabilities remain safely disabled or accurately classified in M1 and are tracked as **engineering residual scope** on `candidate/m2-m3-controlled-pilot` (NOT `BLOCKED_EXTERNAL`):
1. **Strategic OAuth (`§4–§7`):** Protocol foundation implemented; full browser consent -> GET callback -> encrypted broker custody -> resource discovery/selection -> `ConnectWizard` UI lifecycle is open M3 engineering work.
2. **Checkpoint-Driven Incremental Acquisition & Malformed Row Accounting (`§8`):** Durable `connector_sync_checkpoint` table & store exist; consuming persisted checkpoints + lease fencing inside live connector sync loops and explicit valid/invalid/quarantined row accounting are open M3 engineering work.
3. **Pancake POS Product UI Readback (`§9`):** `pos_order_observation` persistence & `GET /v1/crm/pos-orders` exist; Customer 360 & Revenue UI presentation of POS orders/payments/refunds is open M2/M3 engineering work.
4. **Real Browser Invitation Route (`§12`):** Backend `/v1/workspace/invitations/*` & PG16 tests exist; frontend `#/invite/accept` pre-membership OIDC browser journey is open M2 engineering work.
5. **Automation Authoritative WorkItem Execution (`§14`):** Governed action audit record exists; invoking authoritative `PilotWorkItem` creation & operator completion feedback loop is open M2 engineering work.
6. **Attention Warning Threshold Consistency (`§13`) & AI Activation Hardening (`§15`):** Reconcile 10m vs 594s (`66%`) warning threshold and expand PII redaction + vendor-billing distinction in M2/M3.
7. **External / Privileged Prerequisites (Separate from M1 Merge):** Owner ratification of `DIST-POL`/`ATT-POL`, live provider credentials/OAuth apps (`LIVE_VERIFIED = 0/14`), external LLM DPA/billing approval, and Production infrastructure (`Keycloak > 26.1.4`, KMS, off-host WAL/DR, DNS/ACME -> Production remains **NO-GO**).

## 4. Requested Owner Decision

- **Decision M1-MERGE:** Authorize (or defer) merging frozen PR #6 (`candidate/integrated-ads-j02-j01` -> `main`) as the **M1 Engineering Baseline** while keeping **M2 (Controlled Native CRM Pilot)**, **M3 (Authorized Live External Data Pilot)**, and **M4 (Production Release — NO-GO)** on independent authorization gates.
