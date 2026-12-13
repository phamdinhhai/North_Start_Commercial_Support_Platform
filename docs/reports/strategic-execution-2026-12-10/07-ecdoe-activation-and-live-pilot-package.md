# ECDOE activation and live-pilot package

**Date:** 2026-12-13
**Purpose:** A sanitized, owner-operated package for deciding whether to configure a bounded external pilot. This is preparation and execution guidance, not a live-readiness assertion or provider authorization.

## 1. Decision boundary

The package keeps deployment configuration, workspace authorization, provider credentials, and runtime capability separate. A connection is eligible for a pilot only after the named workspace owner confirms the account, resource, operation scope, retention, stop conditions, and evidence review. Synthetic fixtures, source contracts, and local tests prove executable contract behavior only; they do not prove provider approval, ownership, granted permissions, live data access, reliability, or production readiness.

The [integrated execution register](01-execution-recovery-register.md) pins the current Git, runtime and evidence baseline. Apply the relevant phase gates alongside G3 usability, OD-04 bounded approval, G4 live destination and G5 recurring operation. The four rows below are independent activation decisions under one package.

R2 restored the CP-03 archive in an isolated PostgreSQL instance and verified the Ads/CRM engineering paths with fixtures. Before OD-04, restore the Owner runtime with outbound dispatch disabled and verify its actual workspace, Keycloak and database. First choice remains Pancake Chat REST for one named Page. The exact Page, workspace, actor, acquisition limit, expiry and retention await authorized runtime confirmation. Record local disconnect and provider-side revoke as separate outcomes.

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
| `PROVIDER_EXECUTION_MODE` | Runtime | Keep the approved pilot deployment default disabled. Verify effective mode after launcher overrides, separately from the configuration file. |
| `PROVIDER_READ_PILOT_ALLOWLIST_JSON` | Scoped read-only pilot | Apply the exact eligible workspace, method, operation and expiry contract. Verify connection/resource restrictions and workload fencing at runtime before approval. Fixture and live acquisition use separate data paths. |
| `PUBLIC_BASE_URL` | OAuth callback | Use the verified HTTPS origin and exact registered callback. Staging/pilot fails closed without a valid value. |
| Source execution and identity | Session and worker | `SOURCE_OPERATIONAL_MODE` is an injected runtime capability. Check actual provider/source classification, fixture flags, trusted OIDC and workspace membership at startup and at each operation. |
| `OAUTH_META_CLIENT_ID`, `OAUTH_META_CLIENT_SECRET` | Meta OAuth clients | Deployment secret-manager values; server-side only. |
| `OAUTH_GOOGLE_ADS_CLIENT_ID`, `OAUTH_GOOGLE_ADS_CLIENT_SECRET` | Google Ads OAuth | Deployment secret-manager values; server-side only. |
| `OAUTH_TIKTOK_ADS_CLIENT_ID`, `OAUTH_TIKTOK_ADS_CLIENT_SECRET` | TikTok OAuth | Deployment secret-manager values; server-side only. |
| `CREDENTIAL_CUSTODY_KEYRING` or `CREDENTIAL_CUSTODY_KEY` | Encrypted credential custody | Verify an active key ID and encrypted PostgreSQL custody, using key format defined by the runtime. Inject out of band. |
| `BROWSER_SESSION_ENCRYPTION_KEY` | Durable browser sessions | Required canonical key format where durable browser sessions are enabled; inject out-of-band. |
| `DATABASE_URL` (or `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`) | Durable runtime | Use the isolated approved database; credentials are out-of-band and must not appear in reports. |
| `AUTH_MODE`, `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URI` | Authentication | Bind to the approved identity provider; workspace roles remain North Star roles. |
| `OIDC_BROWSER_ORIGIN`, `OIDC_AUTHORIZATION_ENDPOINT`, `OIDC_TOKEN_ENDPOINT`, `OIDC_CLIENT_ID` | Browser OAuth/OIDC | Values are deployment-specific and must be validated before use. |
| `CONTENT_DIGEST_KEYS_JSON` (or approved ephemeral local mode) | Content evidence | Production/pilot requires managed keys; never expose digest keys. |

The OAuth client registration lifecycle is deployment-level, while the authorization grant is workspace-level and bound to `(workspaceId, userId, connectorId)`. State and PKCE values are single-use and must not be copied into a report.

## 4. Provider matrix and operation contract

**Proposed scope for OD-04:** read-only and bounded. Each row requires recorded authorization and its own live acceptance evidence.

| Provider | Connector/auth surface | Exact configuration fields (names only) | Allowed pilot operation | Explicitly out of scope | Current evidence/boundary |
| --- | --- | --- | --- | --- | --- |
| Meta Ads | `meta-ads-mcp` official remote with Employee System User Token, User Token or Facebook Login for Business OAuth. Qualify Marketing API fallback on supported version. | Direct token via approved UI. OAuth uses authorized Meta app and redirect. Approve `accountId`, credential version, `ads_mcp_management` + `ads_read`, and read tool scope. | Query account eligibility, acquire campaign/ad-set/ad and bounded daily performance to Advertising & Campaigns with native currency/timezone | Campaign, budget, bid, messaging, audience and Lead Ads mutations | Discovery and fixture evidence. Complete bound report admission, receipt, repeat sync and revoke before promoting. |
| TikTok Ads | `tiktok-ads-mcp`, official remote Layered OAuth with DCR/PKCE. Flat, suitable MCP Token and native Business API are method-specific alternatives. | Trusted callback and exact MCP audience, `mcp:tt4b`, advertiser bound. Native OAuth fallback may require approved TikTok app. Supply direct token only in approved UI. | Authorized advertiser discovery and bounded campaign/ad group/ad reporting to Advertising & Campaigns | Ads mutation, conversion uploads, audience and creative writes | Public OAuth metadata and fixture coverage. Live consent/registration, durable grant/recovery and Ads projection are pending. |
| Google Ads | `google-ads-mcp` official upstream sidecar operated by North Start after qualification. Native REST OAuth fallback on supported API. | Separate sidecar gateway credential and Google account grant. Operator supervises sidecar and pins read-only tools. Approve Cloud Project access, OAuth/ADC, MCC and customer. Developer Token is retired. | Accessible customer hierarchy and approved read-only GAQL for bounded Ads reporting to Advertising & Campaigns | Campaign/budget/billing mutations and conversion uploads | Adapter fixture exists. Sidecar readiness, no-token dependency compatibility and account entitlement remain pending. |
| Pancake Chat | `pancake-page-token-api` first. Official Chat MCP alternative uses `https://mcp.pancake.biz/mcp`, `X-Pancake-Page-Access-Token` and read-only mode. | Page admin supplies Page Token through approved UI, chooses approved Page, confirms retention. No OAuth app for Page Token. | Bound conversation/message history and chronology to Inbox with Page ID and provenance | Replies, sends, tag mutation, broad backfill, changing CRM records | REST fixture/loopback. Verify scoped Inbox, query-token redaction and Page eligibility. Chat MCP parity and PH4 gate remain open. |

Meta Lead Ads, Pancake POS and other provider capabilities remain separately scoped. [Method contracts](06-provider-intelligence-and-currency-register.md)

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

Suggested first-run bounds for OD-04 review: one authorized resource per provider, Ads up to seven completed reporting days and a bounded Page history sample for Pancake. Record the actual approved resource, row/page/date limits, initial run deadline and retention before any real acquisition. Retain minimal evidence with receipt and provenance. Plan raw message/report data retention separately for the named workspace. The Owner or provider account owner completes legitimate login or supplies the token in the approved UI. The infrastructure operator is responsible for runtime, custody, callback and sidecar. The workspace admin binds resources and chooses the approved range. North Start verifies each action, handles credentials, runs the job and presents the result.

| Boundary | Operational check | Evidence required |
| --- | --- | --- |
| Eligibility, setup, callback | Exact workspace, actor, method, effective environment, expiry and trusted redirect. Separate ready, setup required and authorized. | Sanitized eligibility reason, denial cases and restored UI state after redirect. |
| Credential and resources | Verified token type, immutable credential version and authorized resource list, then exact binding. | UI-only resource selection, foreign/cross-method denial, activation audit. |
| Sync and admission | Read-only operations with explicit sync scope, fenced worker and exact resource. Check persistence and native readback in addition to receipt state. | Report counts per phase, observed rows and provenance. Real Ads ingestion requires a live-scoped PG authority seam. |
| Recovery and revoke | Expiry, restart, retry and rotation are tested independently. Local revoke remains available for the authorized admin after grant expiry. Provider-side revoke stops future access. | Replay and restart receipts, no egress after revoke, retention and rollback record. |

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

**Status for this package: `BLOCKED_EXTERNAL` / preparation only.** The WIP fixture runtime now proves bound Meta campaign reporting through PostgreSQL, scoped Pancake Inbox and local revoke, and Google REST OAuth discovery without Developer Token. TikTok MCP has fixture discovery and explicitly reports unsupported synchronization until the reporting adapter is implemented. Confirm the Owner runtime and scope before opening any of the four live qualification rows. [Evidence and remaining gates](01-execution-recovery-register.md)

## 9. Source alignment

## R3.1 selected-path closure checkpoint — 2026-12-13

The selected Pancake REST path is engineering-qualified for the retained-history and local-lifecycle scope on candidate `3e9237928e442b7f82b0e6bfce28e9940ca5efe1`. Hosted CI [49100384517](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49100384517) passed Product, PostgreSQL integration/coverage, Browser operator, Frontend and focused J02/Ads jobs.

The first live pilot remains awaiting Owner authorization. The proposed row remains bounded to one named workspace, one Page, one conversation, at most 20 messages, grant validity no longer than 24 hours, one manual initial read and one repeat, no recurring schedule, no provider mutations, and native Inbox destination. No credential has been requested or entered.

The selected-path security result now distinguishes acquisition from retained history. Acquisition requires active connection, active credential, expiry, read capability and live execution mode. Retained history requires the immutable workspace, connection, Page and connector provenance, authorized non-synthetic envelope, retention and current actor/Lead RBAC. Local expiry, pause and revoke fence new acquisition while retained authorized history remains readable. Provider-side revocation remains a separate unexecuted outcome.

This row is `AWAITING_OWNER_AUTHORIZATION`, not live-authorized. Global ECD-02 remains open for durable pending OAuth grants and other connector paths. Production remains NO-GO.

## R3.2 transport enforcement checkpoint

The proposed Pancake row is now transport-bounded on candidate `10cae910edf59effd1840c122bf1ef6dd7a5ea11`. A targeted run must supply exactly one approved `conversationId` and `maxMessages` from 1 through 20. The connector calls the conversation-specific endpoint `/pages/{page}/conversations/{conversation}/messages` before any admission. It does not use the page conversation-list endpoint for a targeted run.

The response is rejected when the provider returns a foreign Page or conversation, a foreign message identity, a missing exact message payload, or more than the approved message bound. No receipt is admitted after these failures. Focused Pancake tests pass 11/11 and hosted CI [49126535947](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/49126535947) passed all four jobs.

The transport contract is implemented and fixture-qualified. G4 remains `BLOCKED_ENGINEERING` until the exact current official provider contract and authorized Owner approval are recorded. The provider has not been called. The proposal still requires one initial run and one repeat, with per-run and cumulative budgets recorded before authorization.

This package operationalizes the phase map and test strategy in `docs/implementation-plan/05-phase-map.md` and `docs/implementation-plan/06-test-strategy.md`, the deployment/workspace lifecycle and OAuth controls in `docs/architecture/strategic-oauth-enablement-guide.md`, the provider authorization facts in `docs/delivery/external-provider-authorization-register.md`, and the typed provider registry/runtime custody interfaces in `product/src/application/integration/connector-registry.ts`, `product/src/application/integration/oauth-provider-descriptors.ts`, and `product/src/ports/provider-credentials.ts`. It does not alter canonical documents or resolve open decisions.
