# Pancake POS read-only source provenance

This adapter extracts and adapts the order list/get request construction, routes and response envelope handling from [tranquan2206/pancake-pos-mcp](https://github.com/tranquan2206/pancake-pos-mcp/tree/d064c12cfeabfaeedcace8dc1449a9b266a462b1) at `d064c12cfeabfaeedcace8dc1449a9b266a462b1`. The extracted slice uses Node APIs and the existing North Star fixture relay. The exact upstream MIT license is retained in [LICENSE.pancake-pos-mcp](./LICENSE.pancake-pos-mcp).

- [request-builder.ts](https://github.com/tranquan2206/pancake-pos-mcp/blob/d064c12cfeabfaeedcace8dc1449a9b266a462b1/src/api-client/request-builder.ts) supplies shop-scoped URL construction, segment encoding and query credentials.
- [orders-tool.ts](https://github.com/tranquan2206/pancake-pos-mcp/blob/d064c12cfeabfaeedcace8dc1449a9b266a462b1/src/tools/orders-tool.ts) supplies list/get behavior and page arguments.
- [pancake-http-client.ts](https://github.com/tranquan2206/pancake-pos-mcp/blob/d064c12cfeabfaeedcace8dc1449a9b266a462b1/src/api-client/pancake-http-client.ts) and [response-parser.ts](https://github.com/tranquan2206/pancake-pos-mcp/blob/d064c12cfeabfaeedcace8dc1449a9b266a462b1/src/api-client/response-parser.ts) supply the GET response flow and pagination field names.

Pancake's [Order API reference](https://pos.pancake.vn/developers/api/en/order.md) specifies the shop routes, paginated list envelope, list field selection and flat order detail object. The adapter uses the documented detail object in place of the donor's `response.data` assumption. The [Open API overview](https://pos.pancake.vn/developers/api/en/overview.md) specifies the `/api/v1` base and `api_key` query mechanism. The synthetic contract accepts numeric POS order IDs. Live deployment compatibility and permissions require separate verification.

North Star bounds request targets, response size and time, verifies each returned order's shop ID, filters the projection to order ID and native status, and maps errors without echoing credential-bearing URLs or raw response bodies. Each call attempts one request. Operators can retry through North Star's intake/recovery owner. API consumers bind the configured shop and credential to an authorized workspace before calling the adapter.

On upstream changes, recheck source and license diff, official API version and the loopback contract. Replace the adapter behind its read interface if the upstream component or provider contract ceases to fit.
