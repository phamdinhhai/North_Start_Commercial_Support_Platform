# WP-EXT-07 Pancake tag draft handoff

The eligible capability is an administrator's synthetic draft from one admitted Pancake observation. The optional HTTP entry point is `POST /v1/source-integrations/connections/:id/governed-tag-proposals`. It accepts only `{ fixture, requestKey, tagRef, rationale }`. The server resolves the principal and connection, decodes the fixture and creates the source receipt without claiming responsibility. A proposal cites the envelope linked by that receipt. Its response contains the receipt and a minimal proposal view. A missing native conversation identity, deletion-labelled observation or quarantined receipt cannot produce a proposal.

Retries reuse the existing source receipt's immutable observation and the existing Governed Actions request key. The submitted key is scoped by authenticated user and connection, then by workspace in the action store. A replay with changed action arguments or rationale is a request conflict. A successfully recorded receipt remains available if the proposal operation fails. A revoked or changed connection is checked again after intake and before proposing. This protects the draft request at that boundary. Preview, approval and live action would need independent current-state verification and authorization.

The production catalog is deny-all and the main application composition supplies no proposal provider. The route returns 404 with source synthetic mode off or with no explicitly composed proposal service. An authorized synthetic composition can register the adapter with the existing provider factory pattern:

```ts
{
  provide: SourceGovernedProposalService,
  inject: [SourceIntegrationService, GovernedActionService],
  useFactory: (source: SourceIntegrationService, actions: GovernedActionService) =>
    new SourceGovernedProposalService(source, actions),
}
```

Use the existing source synthetic feature gate plus the appropriate synthetic GovernedActionService, current actor policy and store. The integration test registers the adapter with a test-only capability catalog and real PostgreSQL stores. A database constraint rejects the first proposal event insert, rolling back its action transaction while the source receipt remains committed. A fresh app and database pool retry successfully through the action store, then a simulated lost response triggers another app restart. Concurrent HTTP retries recover the same proposal and receipt with one proposal event. The draft continues through preview, separate human approval and simulated dispatch. After a timeout, divergent readback preserves `UNKNOWN` and a repeat execution is refused. A subsequent matching readback resolves the outcome with one simulator dispatch and two appended verification events. The fixture catalog, simulator and test composition stay in the test harness. Operator UI and live authority require separate acceptance.

The change applies cleanly ahead of composition work. It adds no schema changes or dependencies. Roll back by leaving the adapter out of the application composition or by reverting the work package. Source receipts and append-only drafts already recorded remain under their existing retention and audit rules.

The synthetic `ads.campaign.budget.update` regression exercises a different operation through the same action authority and PostgreSQL store. A workspace administrator previews a bounded change to an exact minor-unit amount and a different administrator approves it. The test revokes the executor's PostgreSQL membership just after committing `EXECUTION_STARTED`. The last authorization check records `ACTION_AUTHORITY_REVOKED_BEFORE_DISPATCH` with `dispatched: false`; the simulator still has its original amount. Restoring membership requires fresh preview and approval before one simulated dispatch reaches `SUCCEEDED_VERIFIED`. This closes the gap across the execution-start transaction. The final check and the simulator call still run as separate operations. Nothing here registers the capability in the production catalog.
