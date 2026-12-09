# Incident Response & Disaster Recovery Playbook — North Start (Wave 5)

**Scope:** Production & Operational Pilot (`api`, `sync-worker`, `postgres`, `keycloak`, `caddy`, connected providers)
**Recovery Objectives:** **RPO <= 15 minutes** (WAL / scheduled backup) · **RTO <= 30 minutes** (verified restore rehearsal)

---

## 1. Severity Classification

| Severity | Definition | Initial Response | Escalation |
|---|---|---|---|
| **SEV-1** | Cross-tenant data exposure (`I-09`), unauthorized outbound send (`I-03` / `NCB-PROV-03`), credential leak, or full DB/API outage | Immediate (< 15m) | Incident Commander + Security + Product Owner |
| **SEV-2** | `sync-worker` stalled > 5m, OIDC login degraded, connector token refresh failures across a workspace, or p95 latency > 2.5s | < 30m | On-call Engineer + Workspace Admin notice |
| **SEV-3** | Single connector rate-limited, AIL diagnostic flag mismatch, or non-blocking UI defect | Next business window | Engineering backlog |

---

## 2. Emergency Kill-Switches (Immediate Containment)

1. **Halt Bounded Workflow Automation (`NCB-WF-01`):**
   - Call `POST /v1/automation/kill-switch` (admin/manager) or toggle Kill-Switch in `/v1/app/operations` → Workflow Automation tab.
   - Effect: Immediately halts all rule evaluations and appends an immutable `audit_record` (`I-05`).
2. **Halt Consequential Outbound Sends (`NCB-PROV-03`):**
   - Activate `globalKillSwitchActive` / workspace kill-switch; `evaluateOutboundSendPolicy()` fails closed with `OUTBOUND_KILL_SWITCH_ACTIVE`.
3. **Revoke a Compromised External Provider Connection:**
   - Call `POST /v1/source-integrations/connections/:id/revoke` (or revoke in `/v1/app/integrations`).
   - Immediately rotate/revoke the token at the external provider console (Pancake, Meta Business Suite, TikTok Business Center, Zalo OA, HubSpot, Google Ads).
4. **Revoke a Compromised Workspace User (`ADR-006`):**
   - Revoke membership in `/v1/app/admin` (terminal revoke lifecycle with audit) and terminate active sessions in Keycloak realm `north-start`.

---

## 3. Worker Crash & Duplicate-Delivery Forensics

1. Check `sync-worker` container logs and heartbeat freshness via `/v1/source-integrations/sync-health`.
2. Restart `sync-worker`; PostgreSQL lease fencing automatically reclaims expired leases after lease TTL without duplicating completed sync jobs (verified by `node product/scripts/worker-soak-benchmark.mjs`).
3. Verify idempotency receipt counts in `source_observation_receipt` — duplicate replays must increment `duplicateReceipts`, never create duplicate canonical leads or orders (`I-05`, `I-12`).

---

## 4. Full Disaster Recovery Rehearsal Procedure

Run quarterly (and before every major release):

```bash
cd product
# 1. Verify backup integrity and manifest hashes
node scripts/backup-verify.mjs

# 2. Execute end-to-end restore rehearsal into an isolated target database
node scripts/restore-rehearsal.mjs

# 3. Verify runtime readiness, 50+ migrations, and worker heartbeat after restore
node scripts/runtime-ctl.mjs verify
```

**Post-Restore Integrity Checklist:**
- [ ] All `audit_record`, `crm_customer_lead_link`, `revenue_order`, and `revenue_payment_evidence` rows intact (append-only triggers active).
- [ ] Encrypted connector credentials decrypt cleanly with `CREDENTIAL_CUSTODY_MASTER_KEY` and survive restart (`J07`).
- [ ] `GET /health/readiness` returns `200` and `sync-worker` resumes scheduled ticks with zero duplicate receipts.
- [ ] Post-mortem recorded within 48 hours for any SEV-1 / SEV-2 event (zero PII/secrets in incident notes).
