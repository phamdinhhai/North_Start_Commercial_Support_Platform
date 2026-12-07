# Google Ads MCP donor

Application wiring uses Model Context Protocol TypeScript SDK-derived framing documented in [its provenance record](../../src/adapters/mcp-sdk/PROVENANCE.md). The independent Python process installs [Google Ads MCP 0.0.6 at b2b5d546](https://github.com/googleads/google-ads-mcp/tree/b2b5d54616e4fbb410df9b4116319e1ef22f75fa), [Apache 2.0](https://github.com/googleads/google-ads-mcp/blob/b2b5d54616e4fbb410df9b4116319e1ef22f75fa/LICENSE), via the requirements file. No Google donor source is vendored. Its unmodified `ads_mcp.tools.search.search` builds the Ads query, calls the service seam and formats the streamed rows.

The fixture replaces the donor's external Google service factory with a single synthetic account and read-only report. It exposes only that report through the donor's FastMCP dependency. The wrapper checks the fixture OAuth token and account, constructs the fixed reporting query and returns typed fields. No donor server mutation tools, real credentials or provider API endpoints are available. An installed environment can generate an exact local dependency inventory with `uv pip freeze --python <venv-python>`; Python packages are isolated from the Node product install.

To exercise the Nest product routes:

1. From `product/`, install the requirements into a disposable Python 3.12 environment and run `npm run build`.
2. Set `NORTHSTAR_DONOR_GOOGLE_ACCOUNT` to an arbitrary synthetic ten-digit account, `NORTHSTAR_DONOR_GOOGLE_TOKEN` to a synthetic `oauth-fixture-` token with 32–256 URL-safe suffix characters, and `NORTHSTAR_DONOR_GOOGLE_PORT` to an unused port. Run `python scripts/mcp-interop/google_ads_donor_fixture.py`.
3. In another shell with the same synthetic account and token, set `DEPLOYMENT_MODE=test` and `NORTHSTAR_DONOR_GOOGLE_MCP_URL=http://127.0.0.1:<port>/mcp`. Run `node scripts/mcp-interop/ads-product-acceptance.cjs google-ads`. Stop the fixture when done.

The probe uses real Nest routes, runtime, MCP transport and donor execution with controlled membership, credential and PostgreSQL boundary doubles. Full application startup adds the existing OIDC mode and managed OAuth fixture configuration; the adapter is disabled without explicit test/local endpoint configuration. The probe is not hosted PostgreSQL, real provider, or browser acceptance.

The external browser runner also has a durable donor lane. Install the same requirements in an isolated Python 3.12 environment, set `QA_MCP_DONOR_PYTHON` to its executable, and use the established disposable `qa_browser_*` PostgreSQL setup for `npm run test:external-browser`. This lane starts the pinned donor on an ephemeral loopback port and uses the browser runtime's real OIDC session, CSRF hook, OAuth exchange and encrypted Google connection. It verifies the retained PostgreSQL provenance row, cross-workspace denial and credential revocation, alongside the ordinary browser and reporting assertions. Never point the runner at a retained or shared database.
