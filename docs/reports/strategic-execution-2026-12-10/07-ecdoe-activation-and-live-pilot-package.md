# ECDOE activation and live-pilot package

**Date:** 2026-12-10  
**Purpose:** A sanitized, owner-operated package for deciding whether to configure a bounded external pilot. This is preparation and execution guidance, not a live-readiness assertion or provider authorization.

## 1. Decision boundary

The package keeps deployment configuration, workspace authorization, provider credentials, and runtime capability separate. A connection is eligible for a pilot only after the named workspace owner confirms the account, resource, operation scope, retention, stop conditions, and evidence review. Synthetic fixtures, source contracts, and local tests prove executable contract behavior only; they do not prove provider approval, ownership, granted permissions, live data access, reliability, or production readiness.

The current engineering baseline is staged by the phase map: PH3 persistence/auth is in progress, PH4 Pancake sync remains gated by the Pancake spike verdict, and PH6 pilot learning follows the LVP slice. Do not skip these gates or infer a Learning Loop gate from passing automated tests.

## 2. Workspace identity worksheet

Complete these placeholders before any external authorization. Do not put access tokens, client secrets, private keys, or passwords in this document, tickets, screenshots, or chat.

| Field | Placeholder to complete | Rule |
| --- | --- | --- |
| Workspace ID | `<WORKSPACE_ID>` | Stable North Start workspace identifier; never substitute a provider account ID. |
| Workspace display name | `<WORKSPACE_DISPLAY_NAME>` | Human-readable label only. |
| Workspace owner principal | `<OWNER_PRINCIPAL_ID>` | Verified North Start identity; must approve scope and stop conditions. |
| Pilot operator principal | `<OPERATOR_PRINCIPAL_ID>` | Named person permitted to configure and run the bounded read operation. |
| Provider account/resource owner | `<PROVIDER_OWNER_NAME_OR_ID>` | External owner who can verify access and revoke it. |
| Connection ID | `<CONNECTION_ID>` | North Start connection identity, unique within the workspace. |
| Credential ID/version | `<CREDENTIAL_ID>` / `<CREDENTIAL_VERSION>` | Reference/metadata only; secrets never displayed. |
| Pilot label | `<PILOT_LABEL>` | Must identify test or design-partner scope without PII. |
| Approved window | `<START_TIMESTAMP>` to `<END_TIMESTAMP>` | Stop automatically at the approved end time. |
| Retention decision | `<RETENTION_POLICY_REFERENCE>` | Explicit owner/core approval; preserve only bounded evidence. |

A provider account, Page, advertiser, customer, shop, form, or campaign is a resource binding—not a workspace identity. Reject foreign workspace/resource bindings and fail closed.

## 3. Deployment configuration (field names only)

Set deployment-level fields in the approved environment/secret manager. Values below are deliberately omitted. The UI must never request deployment client secrets from an ordinary workspace operator.

| Configuration field | Applies to | Handling |
| --- | --- | --- |
| `DEPLOYMENT_MODE` | Runtime | Must be an approved deployment mode; do not use a pilot document to change it. |
| `PROVIDER_EXECUTION_MODE` | Runtime | Explicitly choose the governed mode; never mix synthetic and live provider execution. |
| `PUBLIC_BASE_URL` | OAuth callback | HTTPS/public origin approved for the deployment; exact callback URI must be registered with the provider. |
| `OAUTH_META_CLIENT_ID`, `OAUTH_META_CLIENT_SECRET` | Meta OAuth clients | Deployment secret-manager values; server-side only. |
| `OAUTH_GOOGLE_ADS_CLIENT_ID`, `OAUTH_GOOGLE_ADS_CLIENT_SECRET` | Google Ads OAuth | Deployment secret-manager values; server-side only. |
| `OAUTH_TIKTOK_ADS_CLIENT_ID`, `OAUTH_TIKTOK_ADS_CLIENT_SECRET` | TikTok OAuth | Deployment secret-manager values; server-side only. |
| `CREDENTIAL_CUSTODY_KEY` | Encrypted credential custody | Required canonical 32-byte key format; inject out-of-band, never commit or log. |
| `BROWSER_SESSION_ENCRYPTION_KEY` | Durable browser sessions | Required canonical key format where durable browser sessions are enabled; inject out-of-band. |
| `DATABASE_URL` (or `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`) | Durable runtime | Use the isolated approved database; credentials are out-of-band and must not appear in reports. |
| `AUTH_MODE`, `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URI` | Authentication | Bind to the approved identity provider; workspace roles remain North Star roles. |
| `OIDC_BROWSER_ORIGIN`, `OIDC_AUTHORIZATION_ENDPOINT`, `OIDC_TOKEN_ENDPOINT`, `OIDC_CLIENT_ID` | Browser OAuth/OIDC | Values are deployment-specific and must be validated before use. |
| `CONTENT_DIGEST_KEYS_JSON` (or approved ephemeral local mode) | Content evidence | Production/pilot requires managed keys; never expose digest keys. |

The OAuth client registration lifecycle is deployment-level, while the authorization grant is workspace-level and bound to `(workspaceId, userId, connectorId)`. State and PKCE values are single-use and must not be copied into a report.

## 4. Provider matrix and operation contract

All rows begin as **read-only, bounded, and owner-authorized**. A connector marked implemented or synthetic-verified is not live-verified.

| Provider | Connector/auth surface | Exact configuration fields (names only) | Allowed pilot operation | Explicitly out of scope | Current evidence/boundary |
| --- | --- | --- | --- | --- | --- |
| Meta Ads | `meta-ads-oauth`; OAuth client registration; North Star capability boundary enforces read-only | `workspaceId`, `connectionId`, `accountId`, `clientId` (deployment), `clientSecret` (deployment), `redirectUri`, `accessToken`/managed credential reference, `scopes`, `credentialVersion` | Read campaign/ad-account reporting facts for an approved account, period, timezone, currency, native dimensions, and metrics | Campaign/ad-set/ad creation or editing, budget/bid changes, audience mutation, messaging, lead mutation, attribution claims | Synthetic adapter/fixtures and connector contracts only until owner grant, app access, account access, and a bounded read receipt are independently evidenced |
| Meta Lead Ads | `meta-lead-ads-oauth`; read-only scope set excludes messaging | `workspaceId`, `connectionId`, `pageId`, `formId`, `clientId` (deployment), `clientSecret` (deployment), `redirectUri`, `accessToken`/managed credential reference, `scopes`, `credentialVersion` | Discover the approved Page/form and retrieve approved lead metadata/fields under a written field contract | Sending messages, Page mutation, form mutation, unapproved submitted fields, raw PII expansion, lead deletion | Requires Page/form ownership, Lead Access Manager/app permissions, approved fields and retention; no live authorization is asserted |
| TikTok | `tiktok-ads-oauth`; portal-configured permissions plus North Star capability boundary | `workspaceId`, `connectionId`, `advertiserId`, `appId` (deployment), `appSecret` (deployment), `redirectUri`, `accessToken`/managed credential reference, `credentialVersion`, `scopes` (portal configured) | Read reporting facts for one approved advertiser and bounded period | Campaign/ad mutation, budget changes, audience mutation, creative upload, messaging, conversion writes | Synthetic advertiser/report fixtures only; portal approval, advertiser authorization and test asset remain external prerequisites |
| Google Ads | `google-ads-oauth`; PKCE; OAuth `adwords` scope is not inherently read-only, so North Star capability boundary is mandatory | `workspaceId`, `connectionId`, `customerId`, `loginCustomerId` (if manager binding), `clientId` (deployment), `clientSecret` (deployment), `redirectUri`, `accessToken`/managed credential reference, `refreshToken` (custodied), `credentialVersion`, `scopes`, `projectId`, `accessLevel` | Read reporting facts for one approved customer/test account and bounded period | Mutating campaigns, budgets, bids, targeting, audiences, billing, conversion uploads | Adapter/fixture contracts exist; Cloud project access, OAuth consent, manager/customer link and live account grant are not asserted. Do not add a legacy developer-token requirement to this package. |
| Pancake | `pancake-page-token-api`, `pancake-remote-mcp`, or separately approved POS connector; token/API-key custody class is distinct | Conversations: `workspaceId`, `connectionId`, `pageId`, `pageAccessToken`/managed credential reference, `baseUrl` (if approved), `credentialVersion`; Remote MCP: `mcpServerUrl`, `pageId`, `mcpToken`/managed credential reference; POS: `shopId`, `posApiKey`/managed credential reference, `baseUrl` (if approved) | Prefer one-page read-only conversation history or one-shop/one-order bounded context read, with native IDs and technical receipts | Sending/replying, order/payment/fulfilment mutation, broad backfill, inferred revenue, cross-page/shop access, aliasing POS credentials into Conversations | Synthetic transport and local fixtures are not Pancake authorization. Exact product, entitlement, signing/webhook contract, MCP allowlist, test Page/shop and retention require owner/provider confirmation; PH4 gate remains open |

For every provider, `scopes` means the provider-requested or portal-configured permission declaration; it does not grant authority by itself. The runtime must independently check workspace authorization, connection status, credential version, resource binding, operation capability, and response schema before accepting evidence.

## 5. Credential entry through the UI

1. A verified workspace admin opens **Settings → Integrations** and selects the named connector. The screen displays provider, resource scope, allowed operations, requested permissions, retention, and stop conditions before credential entry.
2. The admin starts the provider OAuth flow where supported. The server creates a single-use `state` and PKCE `S256` verifier where required; the browser receives only the authorization URL. Never paste an authorization code into chat or a report.
3. The provider consent screen is completed by the external owner/admin. On callback, the server validates state, code, redirect binding, provider identity, requested/granted permission behavior, and resource selection.
4. For token-entry connectors, use the UI secret field only. The UI submits over the approved TLS origin; it must not echo, persist to browser storage, include in URLs, or show the value after submission. The API returns metadata only.
5. The admin selects the exact Page/form/advertiser/customer/shop and confirms the operation allowlist. Do not enable a broader account or resource merely because a provider token can reach it.
6. The system stores an encrypted credential or vault reference and returns `credentialId`, `credentialVersion`, state, expiry metadata, and redacted scope/resource metadata. It must not return a token, secret, digest, or private key.
7. Run a dry-run/resource-discovery check, then one bounded read. Record the operation key, receipt ID, schema result, completeness, and evidence level. A failure remains a failure; do not fabricate a successful live result.

Required UI confirmation text should make clear: **read-only is a North Star capability boundary; provider OAuth permission may be broader; no send or mutation is enabled by this package.**

## 6. Run, stop, rotate, and revoke

### Before each run

- Verify the workspace and acting principal, approved time window, connector status, active credential version, resource binding, and operation allowlist.
- Confirm synthetic and live modes are not mixed.
- Use an idempotency/operation key and bounded time range/page/shop/customer scope.
- Preserve raw provider receipt only where the approved contract permits it; otherwise retain minimized native IDs, timestamps, provenance, and `UNKNOWN` completeness.

### Stop triggers

Stop immediately and quarantine the connection on scope mismatch, foreign workspace/resource, missing or expired credential, version conflict, revoked/disabled state, unexpected response fields, schema drift, duplicate/replay collision, rate-limit or transaction ambiguity, unauthorized operation request, suspected PII over-collection, or any consequential effect. Do not retry an uncertain consequential effect. Preserve the immutable receipt and mark the outcome `UNKNOWN` where verification is incomplete.

### UI stop/revoke procedure

1. Operator selects **Settings → Integrations → [connection] → Stop sync**. This disables new reads and queues, but does not erase immutable audit evidence.
2. Admin selects **Revoke connection** and confirms the connection ID, resource scope, reason, and current credential version. The server marks the credential/connection revoked and rejects subsequent reads.
3. Revoke at the provider portal as well (OAuth grant, Page token, advertiser/customer authorization, MCP token, or API key), then record provider-side confirmation reference without recording the secret.
4. If rotation is needed, use **Rotate credential**, supply the new secret only in the UI, require the expected old version, and re-run resource/scope validation. A rotation does not silently re-enable a stopped connection.
5. Verify status is `REVOKED` or `DISABLED`, no new provider calls occur, and the final audit receipt is workspace-scoped. Reconnect requires an explicit owner decision and a new authorization flow.

## 7. Evidence levels and acceptance record

| Level | Meaning | Permitted claim |
| --- | --- | --- |
| E0 — design | Field/operation contract and open questions reviewed | Proposed, not executable proof |
| E1 — static/source | Registry, adapter, policy, and tests inspected | Code path/validation exists; no provider access claim |
| E2 — synthetic | Local fixture/loopback or signed synthetic transport passes | Executable contract and redaction behavior; no live data claim |
| E3 — owner authorization | Named owner confirms account, resource, permissions, retention, and stop conditions | Authorization facts are documented; still no successful live observation |
| E4 — bounded live observation | One approved read yields independently verified receipt, scope, schema, provenance, and completeness | One bounded observation only; not reliability, scale, or production readiness |
| E5 — repeated pilot evidence | Time-bounded repeated observations with reconciliation, failures, stop/revoke drill, and human review | Pilot learning evidence only; requires gate decision |

The acceptance record must state: workspace/resource binding, operator, connector and credential version, operation key, requested and effective scope, time window, retained fields, response schema result, receipt/provenance, completeness (`UNKNOWN` when unverified), failures, stop/revoke result, and reviewer decision. Never promote E1/E2 evidence to live claims.

## 8. `BLOCKED_EXTERNAL` boundaries

Mark the package `BLOCKED_EXTERNAL`—and do not claim live readiness—until each applicable item is closed by the external owner/provider:

- Provider account, Page, form, advertiser, customer, shop, or test asset ownership is not verified.
- App review, OAuth consent, portal permission, account link, Lead Access Manager assignment, or provider entitlement is pending.
- Pancake product/API approval, exact history route, webhook/signing contract, MCP allowlist, or POS entitlement is unconfirmed.
- Credential has not been entered through the approved UI/custody path, or provider-side revoke/rotation cannot be demonstrated.
- Approved fields, retention, consent, PII handling, rate limits, and stop conditions are not signed off.
- A live endpoint, TLS/callback origin, isolated database/runtime, durable custody, or workspace RBAC boundary is unavailable or unverified.
- Any response has unexpected fields, ambiguous identity, incomplete provenance, or a scope mismatch.
- The relevant human gate is open: Pancake spike verdict before PH4, persistence/auth review before pilot exposure, or L5 direction decision after learning evidence.
- The request asks for send/mutation, autonomous AI action, auto-merge, attribution certainty, CRM semantic ownership, or any operation outside the frozen read-only boundary.

**Status for this package: `BLOCKED_EXTERNAL` / preparation only.** No provider is declared live-ready, production-ready, or authorized by this document.

## 9. Source alignment

This package operationalizes the phase map and test strategy in `docs/implementation-plan/05-phase-map.md` and `docs/implementation-plan/06-test-strategy.md`, the deployment/workspace lifecycle and OAuth controls in `docs/architecture/strategic-oauth-enablement-guide.md`, the provider authorization facts in `docs/delivery/external-provider-authorization-register.md`, and the typed provider registry/runtime custody interfaces in `product/src/application/integration/connector-registry.ts`, `product/src/application/integration/oauth-provider-descriptors.ts`, and `product/src/ports/provider-credentials.ts`. It does not alter canonical documents or resolve open decisions.
