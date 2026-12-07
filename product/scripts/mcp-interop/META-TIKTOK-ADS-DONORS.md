# Meta and TikTok Ads MCP donors

The fixtures execute two reviewed MIT-licensed donor modules without vendoring them:

| Provider | Pinned source | Reused operation |
| --- | --- | --- |
| Meta Ads | [Gomarble a3b555a](https://github.com/gomarble-ai/facebook-ads-mcp-server/tree/a3b555a12dff5b888b172ef9113dd1f36d69e525) · [MIT](https://github.com/gomarble-ai/facebook-ads-mcp-server/blob/a3b555a12dff5b888b172ef9113dd1f36d69e525/LICENSE) | `server.py:get_adaccount_insights` constructs a campaign Insights request and calls the Graph transport seam. |
| TikTok Ads | [ysntony 18d0a64](https://github.com/ysntony/tiktok-ads-mcp/tree/18d0a6418bf462a1b3a67ad369cbd4a7819e8013) · [MIT](https://github.com/ysntony/tiktok-ads-mcp/blob/18d0a6418bf462a1b3a67ad369cbd4a7819e8013/LICENSE) | `tiktok_ads_mcp/tools/reports.py:get_reports` validates and constructs a BASIC campaign report, calls the advertiser client seam and interprets the returned rows. |

The runner checks each exact module's normalized source hash. For Meta only, it updates the legacy MCP 1.x FastMCP import in memory to use the installed FastMCP distribution. Neither donor's standalone server runs. The only served tool per provider validates the synthetic token and account. The Graph request and TikTok client are replaced by fixed local fixture implementations that reject unexpected paths, methods, parameters and account scope. The native fields stay distinct: Meta returns a zero impression count and missing spend; TikTok returns decimal spend and leaves impressions and currency unset.

The official remote endpoints require separate provider authorization for live execution. These fixtures don't exercise remote endpoints or provision OAuth authority. Pipeboard's Business Source License was not selected; the MIT Meta donor directly supports the required campaign Insights operation. The MIT TikTok donor was selected because its reporting function accepts an injected transport without importing its server or credential authority.

1. Build the product and use the isolated FastMCP Python environment documented in [the Google probe](GOOGLE-ADS-DONOR.md). Check out the relevant donor at its exact pin outside the Product worktree.
2. Set `NORTHSTAR_DONOR_ADS_ACCOUNT` to a synthetic `act_<digits>` for Meta or a synthetic digit string for TikTok. Set `NORTHSTAR_DONOR_ADS_TOKEN` to a synthetic `oauth-fixture-` token with a 32–256-character URL-safe suffix. Set `NORTHSTAR_DONOR_ADS_PORT` to an unused port.
3. From `product/`, run `python scripts/mcp-interop/meta_tiktok_donor_fixture.py <meta-ads|tiktok-ads> <pinned-checkout>`.
4. In another shell with the same fixture account and token, set `DEPLOYMENT_MODE=test` and `NORTHSTAR_DONOR_META_MCP_URL` or `NORTHSTAR_DONOR_TIKTOK_MCP_URL` to `http://127.0.0.1:<port>/mcp`. Run `node scripts/mcp-interop/ads-product-acceptance.cjs <meta-ads|tiktok-ads>`. Stop the process after verification.

This probe exercises the real Nest controller, Product MCP composition, shared transport and donor code with controlled membership, credential and PostgreSQL boundary doubles. It does not establish hosted OIDC/PostgreSQL, browser, or live-provider acceptance.

For the durable browser lanes, point `QA_META_ADS_DONOR_CHECKOUT` at the pinned Gomarble checkout, `QA_TIKTOK_ADS_DONOR_CHECKOUT` at the pinned ysntony checkout, and `QA_GOOGLE_ADS_DONOR_PYTHON` at the shared Python environment. Run the established external browser acceptance against a fresh disposable PostgreSQL database. Each lane exercises real browser OIDC, CSRF and managed OAuth, then verifies one donor invocation, a PostgreSQL provenance row joined to the active encrypted credential version, and denial for both foreign workspaces and revoked credentials.
