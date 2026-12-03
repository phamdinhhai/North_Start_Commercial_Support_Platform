# Bounded external pilot readiness

This is pilot preparation, not authorization to activate a provider.

## Candidate slice

Pancake POS order context is the proposed first pilot. It is read-only and binds one workspace, one connection, one shop and one native order. Browser Companion and the bounded MCP-compatible stdio process use the same server endpoint.

## Required decisions

- Owner names the workspace and provider account.
- Core approves technical-context attachment and retention.
- Provider confirms the API product, permission, rate limit and credential mechanism.
- Core and External approve an additive POS provider/route and credential class. The current source and custody schema admits Pancake Conversations and Meta identities only.
- The pilot names the acting workspace principal and exact shop/order scope.

## Allowed operation and retained fields

Read one order by native shop and order identity. Return native identifiers, provider status when available, technical receipt ID, disposition and UNKNOWN completeness. Do not send messages, change orders, mutate payment or fulfillment, or infer revenue.

Retain only the signed binding, provider status if approved, observation timestamp, receipt identity, operation key, credential-version fence and bounded provenance. Exclude order notes, line-item content, payment instruments, customer PII and API keys unless separately approved.

## Verification and stop conditions

- Check authorization, scope and credential version before provider read and durable receipt acceptance.
- Revoke and rotation block new reads until explicit reconnect.
- Duplicate capture replay returns the existing receipt without a provider read.
- Foreign workspace, shop and order bindings fail closed.
- Validate provider response scope and schema independently.
- Preserve UNKNOWN on ambiguous or unverifiable state.
- Stop on scope mismatch, credential ambiguity, schema drift, unexpected fields, replay collision, transaction failure, revocation or any consequential effect.
- Quarantine the connection and revoke its credential on stop. Preserve immutable receipts and do not resend uncertain effects.

Managed POS custody is not enabled by this package. External will not alias a POS API key into Pancake Conversations or Meta OAuth identities. The additive schema and API-key rotation policy require Core ownership and Owner authorization.
