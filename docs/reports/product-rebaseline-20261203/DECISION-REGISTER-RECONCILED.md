# Reconciled decision register

The canonical `docs/canonical/OPEN_DECISIONS.md` supersedes the earlier audit summary. Its current open rows are CE-1, ID-1, and ID-2. CE-2, MM-1, PM-1, and LG-1 are resolved through ADR-005, ADR-008, ADR-006, and ADR-007 respectively. The historical rows remain for traceability.

| Decision | Current disposition | Engineering consequence |
| --- | --- | --- |
| CE-1 | Open | Do not add a new commercial-state transition matrix. Preserve existing guarded transitions and UNKNOWN. |
| CE-2 | Resolved by ADR-005 | Use Commercial Assertion/AssertionEnvelope scope. Do not collapse technical receipts into assertions without explicit adapter mapping and policy. |
| MM-1 | Resolved by ADR-008, with LVP attribution UNKNOWN | Do not infer revenue or attribution in Ads or provider observations. |
| ID-1 | Open | No automatic identity merge or threshold implementation. |
| ID-2 | Open | Keep CRM mappings behind adapters and do not assign canonical CRM semantics. |
| PM-1 | Resolved by ADR-006 | Use the four-role capability matrix and preserve Lead-scoped access. |
| LG-1 | Resolved by ADR-007 | Treat the LVP loop as active scope. Keep broader engines synthetic or flag-off until separately gated. |

This register does not reopen resolved decisions and does not resolve CE-1, ID-1, or ID-2.
