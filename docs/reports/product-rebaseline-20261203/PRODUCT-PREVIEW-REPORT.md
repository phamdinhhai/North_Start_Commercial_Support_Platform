# Product Preview Report

## Available surfaces

The frontend source at Core handover `7e5b312` exposes login and session handling, overview, Inbox, Leads, Sales pipeline, tasks, Ads, Commercial Intelligence, integrations, reports, settings, Lead detail, qualification, source association, handoff, acceptance, contact attempts, outcomes, and manager exceptions.

The workspace explicitly labels synthetic-only behavior and prevents direct provider messaging from the visible surfaces. The data provider uses same-origin `/v1` requests, CSRF headers for mutations, stale-session generation checks, cursor pagination, and denied routes.

## Usability findings from source and preserved evidence

- Marketing can inspect synthetic Ads fixtures and chart data. The Ads page does not read durable provider reporting projections.
- Sales can inspect a Lead and use separate context, handoff, acceptance, task, contact-attempt, outcome, and follow-up commands. The complete provider-to-Sales journey is not demonstrated in one preview.
- Managers can inspect reports and manager exceptions. Qualification and distribution remain dependent on exact source and policy state.
- Administrators can inspect integrations and settings. Provider authorization and credential custody remain synthetic or test-scoped.
- Integration operators have source and health surfaces, but current lifecycle controls and canonical runner acceptance remain open.

## Preview execution

No new preview server or Chromium session was started. Host RAM was approximately 3.54 GiB at the latest inventory and unrelated Node, Docker and WSL processes were active. Existing browser evidence was preserved as historical evidence. A safe preview requires an isolated synthetic backend, a measured resource lane, and a named process owner.

## Known dead ends

- J02-A browser admission expects a contact value from a response that intentionally returns only bounded contact kind and provenance.
- Observation selection may choose a first receipt while the resolver requires the eligible signed receipt.
- The J02 observation queue requires caller and grant workspace alignment to be verified in the consolidated candidate.
- Ads navigation is functional at the fixture level but does not establish durable Ads acquisition intelligence.

