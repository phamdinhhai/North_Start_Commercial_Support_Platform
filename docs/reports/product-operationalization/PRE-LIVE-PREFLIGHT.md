# Pre-Live Security & Operational Preflight Report (§3.6)

**Date:** 2026-12-07
**Track:** Preflight + Auth-Security (Directive §3 & §11)
**Candidate Base:** `798178f` (reconciled over verified executable baseline `9bdbcfe7fd52fa90543359af8db4c0673b31bd81`, Hosted CI `47815480419` — 4/4 SUCCESS)
**Preflight Hardening Branch:** `w2/preflight-auth`
**Scope Evaluated:** Controlled Local Live Pilot on Owner workstation (`127.0.0.1`) with Pancake read-only ingestion (`pancake-page-token-api` / `pancake-remote-mcp`)

---

## 1. Executive Go / No-Go Verdict

| Target Environment | Verdict | Basis |
|---|---|---|
| **Controlled Local Live Pilot** (single Owner workstation, `127.0.0.1`, Pancake read-only) | **CONDITIONAL GO** | All §3.1–§3.5 & §11 code controls verified. Go once local `product/.runtime-local/runtime.env` supplies durable `CONTENT_DIGEST_KEYS_JSON` (with `CONTENT_DIGEST_EPHEMERAL` unset/false), verified NTFS ACLs, and `HOST=127.0.0.1`. |
| **Shared Pilot / Staging / Production / Public Network** | **NO-GO** | Requires HTTPS TLS termination, non-loopback OIDC IdP (`oidc-live`), verified maintained Keycloak release / CVE patch audit (replacing local pin `26.1.4`), secret manager custody, and backup/restore drill. |

---

## 2. Preflight Security Verification Matrix

### 2.1 Identity Classification Reconciliation (§3.1)

- **Contract (`product/src/ports/runtime-policy.ts`, `product/src/application/runtime/runtime-policy.ts`):**
  - `IdentityExecutionMode` explicitly separates `'legacy' | 'oidc-fixture' | 'oidc-local-idp' | 'oidc-live'`.
  - `RuntimeClassification` exposes `transportSecurity: 'loopback-http-local-only' | 'https-required'` and `fixtureIdentityAllowed: boolean`, surfaced read-only in `GET /v1/auth/session` (`runtime.*`).
  - Self-hosted local Keycloak on `http://127.0.0.1:8081/realms/north-start` (with `OIDC_FIXTURE_IDP` unset/false) classifies as `identityMode: 'oidc-local-idp'`, `transportSecurity: 'loopback-http-local-only'`, `fixtureIdentityAllowed: false`.
  - Explicit fixture IdP (`OIDC_FIXTURE_IDP=true`) classifies as `'oidc-fixture'` (`fixtureIdentityAllowed: true`) and **fails closed** with `RuntimePolicyError('FIXTURE_IDENTITY_LIVE_FORBIDDEN')` whenever `PROVIDER_EXECUTION_MODE=live`.
  - Both `'oidc-fixture'` and `'oidc-local-idp'` remain strictly forbidden in `staging` and `production` (`FIXTURE_IDENTITY_FORBIDDEN` / `LOCAL_IDP_FORBIDDEN`).

### 2.2 OIDC Token, PKCE, Nonce & Membership Audit (§3.1)

Verified by code inspection across `product/src/infra/auth/oidc-config.ts`, `oidc-token-verifier.ts`, `oidc-authenticator.ts`, `browser-session-protocol.ts`, and `browser-session.service.ts`:

| Control | Verified Enforcement |
|---|---|
| **JWKS Signature Verification** | Built on `jose` (`jwtVerify`) against sanitized remote `JwksKeyStore` (`kid` required, max 256 chars). Asymmetric JWS algorithms only (`RS256`, `RS384`, `RS512`, `PS256`, `PS384`, `PS512`, `ES256`, `ES384`, `EdDSA`); `none` and all `HS*` rejected before JWKS lookup. |
| **Issuer (`iss`) & Audience (`aud`)** | Exact verbatim `iss` match, explicit `aud` allowlist (`north-start-api` for access tokens; `clientId` + `azp` check for `id_token`), accepted `typ` allowlist (`jwt`, `at+jwt`, `application/at+jwt`), access token TTL capped at `<= 900` seconds. |
| **PKCE S256, `state` & `nonce`** | Authorization code flow enforces `code_challenge_method=S256` with 32-byte random verifier, single-use opaque `state` bound to HttpOnly `north_login` cookie via constant-time SHA-256 digest comparison, and mandatory `nonce` claim match on verified `id_token`. |
| **Server-Side Membership** | Only `(iss, sub)` leaves `OidcTokenVerifier`. `OidcAuthenticator` resolves `(iss, sub)` to internal platform UUID (`platform_user`) and reads active `workspace_membership` on every request (no claim-to-role trust, no auto-provisioning, immediate next-request revocation). |
| **Zero Unsigned Tokens** | `developmentTokensAllowed()` requires `AUTH_MODE=legacy` and `AUTH_DEV_UNSIGNED_TOKENS=true` outside `production`/`pilot`. In `AUTH_MODE=oidc`, unsigned tokens are never accepted. |

### 2.3 Durable Content Digest Authority (§3.2)

- **Enforcement (`product/src/infra/crypto/configured-content-digester.ts`):**
  - `CONTENT_DIGEST_EPHEMERAL=true` is now **hard-rejected** (`Error('content_digest_keys_required')`) whenever `PROVIDER_EXECUTION_MODE=live` OR `DEPLOYMENT_MODE` is `'pilot' | 'staging' | 'production'` (even if `NODE_ENV=development` or `CONTENT_DIGEST_KEYS_JSON` is also present).
  - Real/live execution requires durable `CONTENT_DIGEST_KEYS_JSON` (per-workspace active + retired 32-byte base64 HMAC keys) so server restarts and PostgreSQL backup/restore cycles preserve receipt HMAC verification.
  - Historical `kid` verification remains intact across key rotations, and missing/foreign keys strictly return `'UNKNOWN'` without cross-key comparison (I-08, ADR-009).

### 2.4 Loopback Interface Restriction (§3.5)

- **Enforcement (`product/src/main.ts`):**
  - Default listener bind interface changed from `'0.0.0.0'` to `process.env.HOST?.trim() || '127.0.0.1'`.
  - Bootstrap log reports the exact bound interface (`listening on http://${host}:${port}`), preventing accidental LAN exposure of plain loopback HTTP during local pilot operation.

### 2.5 RP-Initiated Keycloak SSO Logout (§11)

- **Enforcement (`browser-session-config.ts`, `browser-session.service.ts`, `browser-session.controller.ts`):**
  - `endSessionEndpoint` is configured via `OIDC_END_SESSION_ENDPOINT` (strictly validated against `OIDC_ISSUER` origin with no query params) or safely derived as `${issuer}/protocol/openid-connect/logout` for Keycloak `/realms/<realm>` issuers.
  - `POST /v1/auth/logout` remains `204` backward compatible and adds `X-OIDC-End-Session-Supported: true|false`.
  - `POST /v1/auth/logout-sso` requires valid same-origin `Origin` and `X-CSRF-Token` (preventing cross-site logout CSRF), revokes **only** the local North Start BFF session (`browser_session` row + `north_session` / `north_login` cookies), **never revokes external provider connections (`connector_credential` / `source_connection`)**, never leaks access tokens into redirect URLs, and returns `200 { loggedOut: true, ssoRedirectUrl, redirectUrl }` with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.

### 2.6 Local Secret Protection & Windows NTFS ACL Verification (§3.4)

- Local runtime secrets live strictly inside gitignored `product/.runtime-local/runtime.env` (never committed, never echoed by `runtime-ctl.mjs` or structured logs).
- Before enrolling any live Pancake credential, Owner MUST restrict Windows NTFS permissions on `product\.runtime-local` to the current user account and verify:

```powershell
icacls D:\AI-for-Enterprise\North_Start_Commercial_Support_Platform\product\.runtime-local /inheritance:r /grant:r "$env:USERNAME:(OI)(CI)F"
icacls D:\AI-for-Enterprise\North_Start_Commercial_Support_Platform\product\.runtime-local
```

- Keycloak administration must use the interactive Admin Console (`http://127.0.0.1:8081/admin/`) or TTY-interactive `kcadm.sh` without plaintext env/CLI password arguments, followed by deleting `~/.keycloak/kcadm.config` (`RUNTIME-OPERATIONS.md` §4).

---

## 3. Approved Controlled Pilot Scope & Owner-Only Authorization

- **Approved Connectors:** `pancake-page-token-api` (primary shortest route) and `pancake-remote-mcp` (secondary read-only MCP route). All other 12 connectors remain outside this pilot authorization.
- **Approved Data Scope:** One designated Pancake pilot Page, read-only conversations and messages (`write: false`). Outbound replies, tag mutations, and autonomous CRM writes remain strictly disabled (I-03).
- **Epistemic Guarantees:** All ingested records preserve `completeness: 'UNKNOWN'`, `verification: 'UNVERIFIED'`, `sourceAuthority: 'authorized_live_api'`, and raw immutable envelope storage (I-08, I-12).
- **Owner-Only Authorization Rule:** Only the workspace Owner/Admin may generate, enter, rotate, or revoke Pancake credentials, exclusively via the authenticated local UI (`http://127.0.0.1:3000/v1/app/`) or local secret-protected `runtime.env`. **Never paste tokens, passwords, custody keys, or cookies into chat, tickets, or git.**

---

## 4. Remaining Risks & Pre-Startup Operational Notes

1. **Runtime env alignment (`runtime-ctl.mjs` / `runtime.env`):** Because `configured-content-digester.ts` now rejects `CONTENT_DIGEST_EPHEMERAL=true` when `PROVIDER_EXECUTION_MODE=live`, `product/.runtime-local/runtime.env` (and `runtime-ctl.mjs` template generation) must set durable `CONTENT_DIGEST_KEYS_JSON` and remove/unset `CONTENT_DIGEST_EPHEMERAL` before starting live mode.
2. **Keycloak post-logout redirect allowlist:** Ensure the Keycloak client `north-start-web` allows `http://127.0.0.1:3000/v1/app/*` (or `+`) under **Valid post logout redirect URIs** so RP-initiated SSO logout redirects cleanly back to `http://127.0.0.1:3000/v1/app/`.
3. **Keycloak `26.1.4` version pin:** Acceptable strictly for local loopback pilot (`127.0.0.1:8081`); must be audited against current maintained releases and CVEs before any non-local deployment.
4. **On-demand sync cadence:** Recurring background sync scheduler daemon is not yet active; live pilot sync runs on-demand via Admin Sync (`POST /v1/integrations/connectors/pancake-token/:connectionId/sync` or UI Sync button).
5. **Loopback HTTP transport:** Loopback HTTP (`127.0.0.1`) is safe only on a single-user trusted workstation with local firewall isolation; never bind `HOST=0.0.0.0` without HTTPS TLS termination.
