# Credential Authority & Custody Map (§5.2)

> Normative operational map across all credential, authorization binding, and session custody surfaces in North Star Commercial Support Platform.
> Aligned with Frozen Invariants **I-05** (append-audited, reversible), **I-09** (workspace/lead-scoped RBAC), **I-10/I-11** (anti-corruption integration boundary), **I-12** (raw immutable / no fabrication), **ADR-006**, **ADR-007**, and **ADR-009**.

---

## 1. Custody Surface Matrix

| Surface | Implementation / Port | Persistence Table & Migrations | Encryption Key Source | Allowed Modes | Primary Scope & Capabilities |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Canonical Multi-Strategy Connector Broker** | `PgCredentialBroker` (`infra/integration/pg-credential-broker.ts`) / `CredentialBrokerPort` (`ports/connector-credential-bundle.ts`) | `connector_credential` (`040`, `041`) + atomic `audit_record` | `CREDENTIAL_CUSTODY_KEYRING` (ordered `k2:<b64>,k1:<b64>`), fallback `PANCAKE_TOKEN_CUSTODY_KEY` / `CREDENTIAL_CUSTODY_KEY` (+ optional `CREDENTIAL_CUSTODY_KEY_ID`, default `k1`) | `synthetic`, `live` (explicitly allowlisted per row in `allowed_execution_modes`) | Multi-strategy connector custody: `page-access-token`, `api-key`, `system-user-token`, `private-app-token`, `oauth2-bundle`, `service-account`, `mcp-token`. Enforces workspace, active admin membership, active `source_connection`, resource ID, capability (`read\|validate\|sync\|write`), execution mode, and revocation. |
| **In-Memory Connector Broker (Non-Durable)** | `AesGcmCredentialBroker` (`ports/connector-credential-crypto.ts`, re-exported by `application/integration/aes-gcm-credential-broker.ts`) | None (process memory) | Same keyring contract; ephemeral 32-byte random key allowed **only** in `DEPLOYMENT_MODE=test` | `disabled`, `synthetic` (**never `live`**) | Allowed **only** via `createCredentialBroker` when `storeMode === 'memory'` AND `deploymentMode ∈ {'test','development'}` AND `providerExecutionMode !== 'live'`. |
| **Synthetic Provider OAuth Custody (Fixture-Only)** | `SyntheticProviderOAuthService` + `TestOnlyProviderCredentialStore` + `PgFixtureCredentialPersistence` (`infra/auth/pg-fixture-credential-persistence.ts`) | `synthetic_provider_credential` (`029`, `033`) + `audit_record` (`synthetic-provider-credential`) | `EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY` (strict 32-byte canonical base64; loopback PostgreSQL only) | **Test/Local fixture only** (`EXTERNAL_OAUTH_FIXTURE_ENABLED=true`, `DEPLOYMENT_MODE ∈ {'local','test'}`, forbidden in `pilot`/`production`) | Loopback OAuth2 fixture tokens (`oauth-fixture-*` / `oauth-fixture-refresh-*`) for `pancake`, `meta-page`, `google-ads`, `tiktok-ads`, `meta-ads` with refresh-lease locking. Never accepts live provider secrets. |
| **Ads Reporting Authorization Binding** | `PgFixtureCredentialPersistence.syncAdsBinding` + `PgAdsMcpAuthority.binding` | `ads_provider_binding` (`033`) | References `source_connection(workspace_id, id)` and `credential_version` (no secret stored in table) | Reporting-only (`purpose = 'acquisition-reporting'`) | Binds `(workspace_id, connection_id)` for `google-ads`, `tiktok-ads`, `meta-ads` to `advertiser_scope` and `credential_version`. Intentionally excluded from messaging and commercial mutation capabilities. |
| **MCP Credential & Execution Authority** | `PgAdsMcpAuthority` (`infra/mcp/pg-ads-mcp-authority.ts`) & `composeAdsMcp` (`app.module.ts`); Remote MCP via `PgCredentialBroker` (`mcp-token`) | Ads MCP: joins `ads_provider_binding` + `source_connection` + `synthetic_provider_credential` + `product_event` provenance. Remote MCP (e.g. Pancake Remote MCP): `connector_credential` (`auth_strategy = 'mcp-token'`, migration `041`) | Ads MCP: via `SyntheticProviderOAuthService.managedReader` (`EXTERNAL_OAUTH_FIXTURE_CUSTODY_KEY`). Remote MCP: via `PgCredentialBroker` (`CREDENTIAL_CUSTODY_KEYRING`) | Ads donor MCP: synthetic/local OIDC only. Remote MCP (`mcp-token`): governed by `allowed_execution_modes` (`synthetic` or `live`) | Ads MCP strictly validates active reporting binding + non-revoked/unexpired credential version and logs secret-free `mcp_execution` provenance. Remote MCP resolves `McpTokenBundle` (`mcpServerUrl`, `mcpToken`, `pageId`) through `PgCredentialBroker`. |
| **Browser OIDC Session & Companion Enrollment / Session Refs** | `OidcAuthModule` / `BrowserSessionController` / `PgBrowserSessionStore` | `browser_session`, `browser_login_transaction` (`039`) | `BROWSER_SESSION_ENCRYPTION_KEY` (AES-256-GCM outside PostgreSQL) | All OIDC-enabled modes (`oidc-fixture`, `oidc-live`) | Stores SHA-256 `id_digest` / `csrf_digest` / `state_digest` + AES-256-GCM encrypted OIDC access tokens & PKCE verifiers. **Human identity/session authority only** — never interchangeable with external connector credentials or browser extension page tokens. |

---

## 2. Authority Boundaries & Compatibility Rules

1. **Zero Silent Custody Downgrade (§5.1):**
   - `createCredentialBroker(db, env)` (`product/src/infra/integration/credential-broker.factory.ts`) replaces the legacy `try { resolvePilotStoreMode() } catch { storeMode = 'memory' }` pattern in `app.module.ts`.
   - Any malformed `DATABASE_URL`, missing PostgreSQL config when `PILOT_STORE_MODE=postgres` / `PILOT_STORE=postgres`, or unset store mode fails closed with `CredentialBrokerError('CREDENTIAL_UNAVAILABLE', 503)`.
   - `providerExecutionMode === 'live'` or `deploymentMode ∈ {'pilot', 'staging', 'production'}` strictly requires `storeMode === 'postgres'` AND an explicit strict custody keyring (`allowEphemeralTestFallback: false`) at startup.
   - In non-live `development`/`local` PostgreSQL runs where no custody key env var is supplied (e.g. non-connector E2E/browser suites), `createCredentialBroker` returns `UnavailableCredentialBroker` (never downgrading to in-memory storage or random keys; every broker operation fails closed with `503 CREDENTIAL_UNAVAILABLE`).

2. **Strict Segregation Between Fixture OAuth (`029`) and Live Connector Custody (`040`+`041`):**
   - `synthetic_provider_credential` (`PgFixtureCredentialPersistence`) is hard-fenced to loopback fixture tokens (`oauth-fixture-*`) and `DEPLOYMENT_MODE ∈ {'local','test'}`. It **MUST NEVER** be repurposed for live Pancake, live Ads, or live CRM tokens.
   - All live multi-strategy connectors — starting with Pancake Direct Page Access Token (`page-access-token`, route `pancake-page-api`) and Pancake Remote MCP (`mcp-token`) — use `CredentialBrokerPort` (`PgCredentialBroker` on `connector_credential`).
   - Future live Ads reporting connectors migrating off `synthetic_provider_credential` MUST either:
     - resolve live OAuth2 / service-account bundles from `connector_credential` (`oauth2-bundle` / `service-account`), and
     - update `ads_provider_binding` + `PgAdsMcpAuthority.binding()` to join against `connector_credential` (matching `credential_version`, `state = 'active'`, `revoked_at IS NULL`, `expires_at`) via a dedicated additive migration rather than weakening `synthetic_provider_credential` guards.

3. **Route & Source Authority Isolation (§4):**
   - `source_connection` (`041`) allows `'pancake-page-api'` exclusively for `provider = 'pancake'`, yielding `health = 'LIVE_READ_ONLY'`, `sourceAuthority = 'authorized_live_api'`, `synthetic = false`, `commercial_envelope.is_synthetic = false`, `acquisition_mode = 'automatic_observation'`, and `acquisition_source = 'system'`.
   - Synthetic routes (`*-synthetic`) yield `health = 'SYNTHETIC_ONLY'`, `sourceAuthority = 'synthetic_fixture'`, `synthetic = true`, `acquisition_mode = 'imported_record'`, `acquisition_source = 'manual'`.
   - Both `SourceIntegrationService` (`assertSourceAdmission`) and `PancakeTokenConnectorService` strictly reject any synthetic ↔ live route/mode crossover (`400`/`403`).
   - Neither live HTTP 200 responses nor stored credentials upgrade `verification` beyond `'UNVERIFIED'` (`providerAttestation: 'NOT_AVAILABLE'`, `independentVerification: 'NOT_AVAILABLE'`).

4. **Browser Session vs. Connector Credential Separation:**
   - `browser_session` / `browser_login_transaction` (`039`) authenticate the **human operator** (OIDC + CSRF + PKCE) and use a dedicated key (`BROWSER_SESSION_ENCRYPTION_KEY`).
   - Browser Companion enrollment/session refs bind an operator workstation session for governed operator workflows; they MUST NOT read `connector_credential` ciphertext or reuse `CREDENTIAL_CUSTODY_KEYRING`.

---

## 3. Custody Key Lifecycle & Rotation Contract (§5.3)

- **Keyring Env Format:** `CREDENTIAL_CUSTODY_KEYRING="k2:<canonical-32B-base64>,k1:<canonical-32B-base64>"`
  - First entry (`k2`) is the **active encryption key** used for all new `store()` and `rotate()` operations.
  - Subsequent entries (`k1`, ...) are **historical decryption keys** retained until all rows have been rotated/re-encrypted.
  - Fallback for single-key deployments: `PANCAKE_TOKEN_CUSTODY_KEY` or `CREDENTIAL_CUSTODY_KEY` with optional `CREDENTIAL_CUSTODY_KEY_ID` (default `'k1'`).
  - Every key in the keyring is validated as canonical 32-byte base64 (`^[A-Za-z0-9+/]{43}=$` + round-trip check); duplicate key IDs or malformed entries fail closed with `503 CREDENTIAL_UNAVAILABLE`.
- **Database Columns (`041`):**
  - `connector_credential.key_id TEXT NOT NULL DEFAULT 'k1'` (`length 1..64`, no control characters)
  - `connector_credential.algorithm_version TEXT NOT NULL DEFAULT 'aes-256-gcm-v1'` (`= 'aes-256-gcm-v1'`)
- **AAD Binding & Backward Compatibility:**
  - All new/rotated ciphertexts use `connector-credential-bundle/v2` AAD binding `[version, workspaceId, connectionId, connectorId, authStrategy, resourceId, credentialVersion, keyId, algorithmVersion]`.
  - `openCredentialBundle` selects the decryption key by `metadata.keyId` from the keyring and rejects missing key IDs or tampered ciphertexts/metadata with `503 CREDENTIAL_UNAVAILABLE`.
  - Pre-`041` rows defaulted to `('k1', 'aes-256-gcm-v1')` transparently fall back to `connector-credential-bundle/v1` AAD verification during read until re-sealed under `v2` on next rotation.
- **Rotation Runbook:**
  1. Generate a new 32-byte base64 key (`k2`).
  2. Deploy with `CREDENTIAL_CUSTODY_KEYRING="k2:<new>,k1:<old>"`. Existing `k1` rows remain readable; new/rotated credentials seal with `k2`.
  3. Rotate active connector credentials (or run a governed re-encryption pass) until `SELECT count(*) FROM connector_credential WHERE state <> 'revoked' AND key_id = 'k1'` reaches `0`.
  4. Remove `k1` from `CREDENTIAL_CUSTODY_KEYRING`.
