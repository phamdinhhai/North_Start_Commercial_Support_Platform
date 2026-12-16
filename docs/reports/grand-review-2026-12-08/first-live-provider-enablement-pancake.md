# CP-6 · First live provider qualification for Pancake Conversations

**Decision pending.** Proposed first provider is Pancake Conversations over its Page-token REST path, using a dedicated Owner-approved test Page containing fabricated data only. Production stays `NO-GO`, external model assistance stays disabled, and live-verified providers remain `0/17` across the 17 registered connectors pending recorded acceptance (updated from the original `0/14` snapshot captured prior to adding the universal MCP connectors; historical portfolio growth did not change the `0` live-verified count).

## Owner inputs before execution

| Input | Required approval or evidence |
|---|---|
| Pilot scope | Workspace ID, dedicated test Page ID, known fabricated conversation and message IDs, run window, and authorized North Start admin |
| Pancake scope | Page owner and credential custodian, Page API entitlement, allowed history actions, and confirmation that the Page contains only fabricated data |
| Data capture | Exact fields, whether fabricated utterance text may be retained in protected context, retention and who may view receipts |
| Engineering | PostgreSQL migrations, encrypted custody, runtime isolation from other connectors, and redaction of URLs/headers/bodies across app logs and infrastructure |
| Rollback | Operator who owns runtime shutdown, connection and credential revocation, and post-rollback verification |

Ensure the isolated runtime has only this approved workspace/connection and the egress policy permits only the official host and required read paths. The provider Page token can also authorize writes, so test operator permissions and egress with that fact in mind. **Credential-bearing URL redaction requirement:** Pancake's REST API requires the Page token as a query parameter (`page_access_token` / `access_token`). Verify token-bearing URLs and query strings are stripped/redacted across application logs, HTTP client error traces, structured telemetry, reverse-proxy/ingress access logs, analytics, and screenshots before any artifact leaves the runtime. Provision the token out of band and enter it only in the authenticated product connector form. [Pancake authentication](https://developer.pancake.biz/) · [Existing J01 handoff](../../delivery/external-j01-readiness-handoff.md) · [CP-02 Provider Live Readiness Matrix](../controlled-pilot-02/02-provider-live-readiness-matrix.md)

## Authorized run and acceptance

1. Have the Page owner verify that the one designated conversation is the only conversation on the dedicated Page. Have the admin select `Pancake Conversations` and connect with its scoped Page token using the product's `pancake-page-token-api` connector. Read back the selected Page, active connection and credential version. The connector validation may list Page conversations.
2. Perform one on-demand sync with `limit=1`. The connector limits the conversation list and fetches messages for each selected conversation. Verify the provider-side or sanitized runtime request history, the expected Page and conversation, and the newly admitted receipt IDs. Record only allowed metadata and bounded status. Keep history completeness `UNKNOWN`; provider-native cursor continuity and webhook authenticity require separate qualification. [Connector command](../../../product/src/api/pancake-token-connector.controller.ts) · [Offline synchronization limits](../../delivery/external-pancake-offline-sync-handoff.md)
3. Check the result in the protected Inbox context and confirm the authorized workspace can see only the expected scope. Check the same connection access with a fixture account outside the workspace. Record request counts, native IDs, observation timestamps, audit correlation IDs, build SHA, and an internally redacted screenshot. Confirm no automatic commercial-state change, AI model request or provider mutation.
4. End the live window. Revoke the managed credential and source connection through the governed product lifecycle, then have the Page owner revoke or rotate the dedicated token. Restore disabled provider execution and verify no further provider requests and that only approved evidence remains in custody.

Stop for a scope mismatch, real customer content, unknown schema, throttling, authentication failure, any write attempt or unavailable custody/audit controls. End the run and record a bounded error code with the gate that failed. Treat synthetic rehearsal as fixture evidence. Mark the connector live-verified only with a successful authorized run, linked evidence and Owner sign-off.
