# Market Readiness & Release Gates Register (§46–§50, §56, §64)

**Date:** 2026-12-16 ICT

## 1. Release & Artifact Lineage

| Anchor | Exact SHA / Reference | Schema Head | Hosted CI Status | Operational Posture |
|---|---|---|---|---|
| Protected `main` | `be8000cbe14d6802e3ddee111ac5b0d7d8d73b93` | `056` | Historical PASS | **MERGE HOLD (`OD-02B`)** |
| Running Local Operational Runtime (Immutable) | `c19f4bdd95d0daf13db84374a3425e15808587c7` (`D:\ns-runtime\releases\c19f4bdd95d0\`) | `068` (67 migrations) | `49519491529` / `49519501781` (4/4 PASS) | **LIVE ON `:3000`** (`PROVIDER_EXECUTION_MODE=live`, `MODEL_PROVIDER_MODE=openai_compatible`) |
| Verified External Platform V2 Milestone | `1d83cfddef389e88dc73e1575a1fd8157f1576b6` | `069` (68 migrations) | `49595592575` / `49595613014` (4/4 PASS) | **ENGINEERING VERIFIED (Ready for Promotion)** |
| Long-Run Grand Transformation Candidate (Waves 0–4) | Exact pushed SHA on `candidate/gr02-trains-ad-batch3` (Draft PR #9) | `069` (68 migrations, zero additional destructive DDL) | Verified in final handover | **ENGINEERING VERIFIED (Awaiting Owner Promotion Authorization)** |

## 2. Preserved Governance & Hold Matrix (§64)

| Gate / Decision | Status | Guardrail Enforced |
|---|---|---|
| `OD-02B` (Protected Merge PR #9 -> `main`) | **HOLD** | Draft PR #9 remains `OPEN / DRAFT / HOLD` |
| `OD-03` (Historical Duplicate Repair) | **HOLD** | Historical rows in `north_start_op` untouched |
| `OD-07-W2` (Finance/Receivables Implementation) | **HOLD** | Bounded design published; zero unapproved W2 DDL/code |
| `OD-08` (Fulfillment/Customer Success Implementation) | **HOLD** | Bounded design published; zero unapproved W3 DDL/code |
| `OD-10` (Real Pilot Cohort Launch) | **HOLD (Prepared)** | Both Starter Kits ready; zero real user accounts or invitations created |
| Public Production Release | **NO-GO** | Local controlled runtime only; HTTPS/OIDC production hardening tracked separately |
| External Outbound Writes & Mutations | **FORBIDDEN** | Strict read-only acquisition & I-03 draft-only enforced across MCP, REST, AI & Automation |
| `zalo-personal-companion` / `hubspot-*` | `POLICY_RESTRICTED` / `DEFERRED` | Unchanged |

## 3. Next Local Runtime Promotion Procedure (§56)

To promote the verified Long-Run + External Platform V2 candidate to `http://127.0.0.1:3000/v1/app/` in the morning:
1. Take pre-`069` backup of `north_start_op` (`pg_dump` + SHA-256).
2. Build clean immutable artifact `D:\ns-runtime\releases\<sha12>\` (API + Frontend + `dist/migrations` with `069`).
3. Apply additive migration `069_external_v2_account_first_connections` (3 new tables, zero destructive alterations).
4. Optional: set `CONTENT_DIGEST_MASTER_KEY_BASE64` in `runtime.env` so newly created workspaces auto-derive HKDF digest keys without touching existing explicit workspace keys.
5. Restart immutable API + sync-worker daemons and verify `/v1/auth/session`, `/v1/integrations/accounts`, `/v1/ai-center/gateway`, and `/v1/ai-center/copilot/ask` (preserving `D:\ns-runtime\releases\c19f4bdd95d0\` for instant rollback).
