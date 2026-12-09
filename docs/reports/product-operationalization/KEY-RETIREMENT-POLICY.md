# Cryptographic Key Lifecycle & Retirement Policy (§10.2)

> Normative operational policy governing encryption and keyed-digest material across North Star Commercial Support Platform (`CREDENTIAL_CUSTODY_KEYRING`, `BROWSER_SESSION_ENCRYPTION_KEY`, `CONTENT_DIGEST_KEYS_JSON`, and `RESEARCH_CAPTURE_ENCRYPTION_KEYS_JSON`).
> Aligned with Frozen Invariants **I-05** (append-audited, reversible), **I-09** (workspace-scoped RBAC), **I-12** (raw immutable / no fabrication), **ADR-006**, **ADR-007**, and **ADR-009**.

---

## 1. Key Inventory & Custody Boundaries

| Key Family | Env Variable / Configuration | Protected Surface & Tables | Format & Algorithm |
| :--- | :--- | :--- | :--- |
| **Connector Credential Custody Keyring** | `CREDENTIAL_CUSTODY_KEYRING` (`<activeKid>:<b64>,<histKid>:<b64>`) | `connector_credential` (`040`, `041`) — AES-256-GCM ciphertext with AAD bound to workspace, connection, connector, strategy, resource, credential version, `key_id`, and `algorithm_version` | Canonical 32-byte base64 (`^[A-Za-z0-9+/]{43}=$`), AES-256-GCM (`aes-256-gcm-v1`) |
| **Browser OIDC Session Key** | `BROWSER_SESSION_ENCRYPTION_KEY` | `browser_session`, `browser_login_transaction` (`039`) — encrypted OIDC access tokens & PKCE verifiers | Canonical 32-byte base64, AES-256-GCM |
| **Workspace Content Digest Keyring** | `CONTENT_DIGEST_KEYS_JSON` | Keyed HMAC-SHA256 content digests across source receipts, attention commands, distribution commands, and research receipts | JSON array per workspace `{ workspaceId, activeKid, keys: [{ kid, secretBase64 }] }`, HMAC-SHA256 |
| **Research Capture Encryption Keyring** | `RESEARCH_CAPTURE_ENCRYPTION_KEYS_JSON` | `research_capture_receipt` (`024`) — quarantined encrypted capture payloads | Strictly separate from `CONTENT_DIGEST_KEYS_JSON`, AES-256-GCM |

**Non-negotiable custody rules:**
- Keys are supplied **strictly outside PostgreSQL** (never stored in database tables, git history, logs, or API payloads).
- Local runtime scripts (`runtime-ctl.mjs`) **MUST NEVER** overwrite or regenerate an existing valid key in `product/.runtime-local/runtime.env` (§3.3).
- `CONTENT_DIGEST_EPHEMERAL=true` is prohibited for persistent environments; `CONTENT_DIGEST_KEYS_JSON` must be persisted durably so restarts and restores preserve digest verification (§3.2).

---

## 2. Five Canonical Key States

Every cryptographic key ID (`kid` / `key_id`) MUST reside in exactly one of the following five states:

| # | State | Allowed Operations | Runtime Placement | Exit Criteria |
| :---: | :--- | :--- | :--- | :--- |
| **1** | **Active Encryption** | Encrypt/seal new records and verify/decrypt existing records | First entry in active keyring (e.g. `k2` in `CREDENTIAL_CUSTODY_KEYRING="k2:...,k1:..."` or `activeKid` in `CONTENT_DIGEST_KEYS_JSON`) | Superseded when a newly generated key (`k3`) is promoted to position 0 |
| **2** | **Historical Decryption** | Decrypt/verify existing rows stamped with this `key_id`; **never** used for new encryption or rotation writes | Secondary entry in live keyring (`k1` in `k2,k1`) | Live DB query confirms `0` non-revoked rows reference this `key_id` (and digest verification window no longer requires live runtime verification) |
| **3** | **Retired** | Removed from live application runtime environment; no live decrypt/encrypt traffic | Removed from production/pilot `.env` / secret manager runtime bindings; retained in backup key escrow | Backup retention window containing snapshots with this `key_id` has not yet expired |
| **4** | **Archived / Escrowed** | Offline, access-controlled, dual-custody escrow strictly for point-in-time disaster recovery (DR) and restore rehearsals | Hardware-backed KMS / offline encrypted escrow vault separated from PostgreSQL backup storage | All retained database backups referencing this `key_id` have aged past the approved backup retention window (or explicit cryptographic erasure is authorized) |
| **5** | **Intentionally Destroyed** | Terminal, irreversible cryptographic erasure; any remaining ciphertext sealed under this `key_id` is permanently unreadable | Zeroized / purged from all live runtimes and escrows; destruction event recorded in governance audit log | Terminal state — key ID **MUST NEVER** be reused |

---

## 3. Backup Retention Linkage

Cryptographic key retirement is **strictly coupled** to PostgreSQL backup retention:

1. **No Premature Key Destruction:**
   - Removing a key from the **live runtime** (*Historical Decryption* → *Retired*) only requires that **active database rows** have migrated off that `key_id`.
   - Moving a key from *Archived / Escrowed* → *Intentionally Destroyed* is **FORBIDDEN** while any retained `pg_dump` / WAL archive within the backup retention window still contains non-revoked ciphertext encrypted under that `key_id` — unless a deliberate cryptographic erasure directive has been approved.
2. **Separation of Storage:**
   - Database backups (`pg_dump` archives) and escrowed key material MUST be stored in separate blast-radius systems with independent IAM policies.
   - A compromised backup archive alone must yield zero plaintext secrets (`restore-rehearsal.mjs` verifies zero plaintext secrets across `browser_session`, `browser_login_transaction`, `connector_credential`, and `synthetic_provider_credential`).
3. **Post-Restore Recovery Hold:**
   - Upon restoring any backup into a recovery environment, all `integration_sync_schedule` rows MUST remain paused (`pause_reason = 'RESTORE_RECOVERY_HOLD'`) until operators verify:
     1. Keyring coverage (`k2,k1,...`) decrypts historical ciphertext without error,
     2. Revoked credentials remain `state = 'revoked'` with `ciphertext IS NULL`,
     3. Expired `RUNNING` sync jobs have been recovered via `recoverExpiredLeases`, and
     4. Target endpoints / provider execution mode are verified safe before resuming recurring syncs.

---

## 4. Controlled Key-Rotation Procedure

### 4.1 Connector Credential Custody Keyring (`CREDENTIAL_CUSTODY_KEYRING`)

1. **Generate New Key (`k_next`):**
   - Generate 32 cryptographically random bytes encoded as canonical base64 (`^[A-Za-z0-9+/]{43}=$`).
   - Record the new `key_id` (monotonic, e.g., `k2`, never reusing retired IDs) and store a sealed copy in the offline key escrow before rollout.
2. **Promote to Dual-Key Runtime (`Active Encryption` + `Historical Decryption`):**
   - Update runtime configuration to:
     `CREDENTIAL_CUSTODY_KEYRING="k2:<new-b64>,k1:<old-b64>"`
   - Restart backend and standalone sync worker cleanly.
   - Confirm startup succeeds (malformed keyrings fail closed with `503 CREDENTIAL_UNAVAILABLE`).
3. **Verify Historical Readability & New-Write Sealing:**
   - Confirm existing `k1` connections resolve and sync without interruption.
   - Rotate or re-seal active connector credentials so newly written rows stamp `key_id = 'k2'`.
4. **Verify Live Row Drain Before Live Retirement:**
   ```sql
   SELECT key_id, state, count(*)
     FROM connector_credential
    WHERE state <> 'revoked'
    GROUP BY key_id, state
    ORDER BY key_id, state;
   ```
   - Confirm `count(*) = 0` for `key_id = 'k1'` where `state <> 'revoked'`.
5. **Retire `k1` from Live Runtime (`Retired` → `Archived / Escrowed`):**
   - Remove `k1` from live `CREDENTIAL_CUSTODY_KEYRING` so only `k2:<new-b64>` remains in live runtime.
   - Retain `k1` in *Archived / Escrowed* storage until the last PostgreSQL backup taken prior to Step 4 ages out of the backup retention window.
6. **Scheduled Final Destruction (`Intentionally Destroyed`):**
   - Once all backups containing `k1` ciphertext have expired, destroy `k1` from escrow and record the key ID, timestamp, operator identity, and backup-expiry verification in the operational governance log.

### 4.2 Browser Session Encryption Key (`BROWSER_SESSION_ENCRYPTION_KEY`)

- Browser sessions are short-lived human OIDC sessions (`browser_session`) and transient PKCE login transactions (`browser_login_transaction`).
- Planned rotation invalidates active browser sessions cleanly (requiring operators to re-authenticate via OIDC) while leaving **managed recurring sync workers completely unaffected** (§8.1 — workers never depend on human browser sessions).
- Emergency compromise rotation: immediately replace `BROWSER_SESSION_ENCRYPTION_KEY`, restart backend, and truncate/revoke active `browser_session` rows.

### 4.3 Workspace Content Digest Keyring (`CONTENT_DIGEST_KEYS_JSON`)

- Append the new key `{ "kid": "k2", "secretBase64": "<32B-b64>" }` to the workspace's `keys` array and update `"activeKid": "k2"`, keeping `"k1"` in `keys` for historical HMAC verification without rewriting immutable records (I-05, I-12).
- Never drop historical `kid` entries from `CONTENT_DIGEST_KEYS_JSON` while historical records or backups requiring digest verification remain within retention.

---

## 5. Verification & Rehearsal Gate

Before promoting any key rotation or backup configuration to pilot/production:
1. Run `npm run test:backup` (`scripts/backup-verify.test.mjs` and `scripts/restore-rehearsal.test.mjs`) to verify operational restore assertions (`browser_session`, rotated `k2,k1` `connector_credential` decrypt, revocation tombstone preservation, `integration_sync_job` idempotency/conflict/lease recovery, and paused `integration_sync_schedule` hold).
2. Run full disposable PostgreSQL restore rehearsal (`node scripts/restore-rehearsal.mjs` against disposable `TEST_DATABASE_URL`) and confirm `operationalAfterRestore.plaintextAbsentFromArchive === true` and `operationalAfterRestore.historicalK1DecryptedUnderK2K1 === true`.
