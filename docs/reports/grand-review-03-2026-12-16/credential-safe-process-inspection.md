# Credential-safe process inspection

Use an allowlist-only inspection when checking the local runtime or a connector process.

- Record listener PID, executable path, release or source SHA, parent PID, start time and listening port.
- Record only approved boolean or enum settings such as worker, model and connector enablement.
- Hash configuration files locally when an identity is needed. Do not copy their contents into reports.
- Never print process arguments, full environment blocks, bearer tokens, cookies, authorization headers or raw process output.
- Store sanitized results with the incident record and review before packaging evidence.

The Antigravity MCP incident remains open until the Owner supplies issuer revocation or rotation evidence and a sanitized access-log review.
