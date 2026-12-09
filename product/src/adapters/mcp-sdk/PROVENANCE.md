# Model Context Protocol TypeScript SDK donor provenance

This bounded adapter slice adopts and adapts JSON-RPC stdio framing, protocol version/error constants, and SEP-986 tool-name validation from `@modelcontextprotocol/sdk` (`modelcontextprotocol/typescript-sdk`) without pulling the SDK's full Express/Hono/Zod server dependency tree into `product/package.json`.

## Pinned upstream provenance (verified from local repository lockfile and package metadata)

- **Repository:** `https://github.com/modelcontextprotocol/typescript-sdk`
- **npm package:** `@modelcontextprotocol/sdk@1.32.2`
- **Pinned Git commit (recorded in `docs/delivery/external-interoperability-handoff.md` and `docs/delivery/external-interoperability-decision-register.md`):** `3b73021a0a2272c0c04c3917bcdb03398b3ec63f`
- **npm tarball URL (from `product/scripts/mcp-interop/package-lock.json`):** `https://registry.npmjs.org/@modelcontextprotocol/sdk/-/sdk-1.32.2.tgz`
- **npm integrity (SHA-512):** `sha512-SWsVtH/0vULSQStoZ6xxH2K09Li8fXYTMC64ZeogCdpZ3XSi1eCPOByV1OpuJxuI3OcmHhosDWYyii07tpPsLw==`
- **License:** `MIT` (`Copyright (c) 2024 Anthropic, PBC`), exact notice preserved in [LICENSE.mcp-typescript-sdk.txt](./LICENSE.mcp-typescript-sdk.txt), matching `product/scripts/mcp-interop/LICENSE.mcp-sdk.txt` and the installed package `LICENSE` (`sha256:5e13dbbc1d120fc2a03cecde7c91424ae2d7de11b63d58ded2f4431e261ee50d`).

## Adapted upstream files (verified in `@modelcontextprotocol/sdk@1.32.2`)

1. `dist/esm/shared/stdio.js` (`src/shared/stdio.ts`, `sha256:0e5c9d7062e97b9fe501f45f553ac73b3461e21d861e6548ee0903ce2b08114d`)
   - Adopted: `ReadBuffer` newline-delimited JSON-RPC framing with `maxBufferSize` guard, `\r\n` stripping, buffer clear-on-overflow, and `serializeMessage` (`JSON.stringify(message) + '\n'`).
   - North Star tightening: default buffer ceiling reduced from 10 MiB to 32 KiB (`BOUNDED_STDIO_MAX_BUFFER_SIZE = 32_768`) to match `product/scripts/pancake-pos-mcp-stdio.mjs`; message deserialization uses strict zero-dependency JSON-RPC 2.0 structural checks with prototype-pollution key rejection (`__proto__`, `constructor`, `prototype`) and request-id bounds instead of pulling `zod`.
2. `dist/esm/shared/toolNameValidation.js` (`src/shared/toolNameValidation.ts`, `sha256:3763306540e3ec9918aafbd77343cc8fb5f5ad7fb69c6f44d25fad4b4c5db382`)
   - Adopted: SEP-986 `validateToolName` rules (`^[A-Za-z0-9._-]{1,128}$` length/character checks and compatibility warnings for leading/trailing `-` or `.`, spaces, and commas).
   - North Star tightening: pure validation without `console.warn` side effects so callers enforce strict fail-closed registration.
3. `dist/esm/types.js` (`src/types.ts`, `sha256:962836b0f8dad85bcd398ad3ddb5ba81a7c7530c706955aa846dd8dfc02dd6a9`)
   - Adopted: `JSONRPC_VERSION` (`"2.0"`), `LATEST_PROTOCOL_VERSION` (`"2025-11-25"`), `DEFAULT_NEGOTIATED_PROTOCOL_VERSION` (`"2025-03-26"`), `SUPPORTED_PROTOCOL_VERSIONS`, and standard `McpJsonRpcErrorCode` constants (`-32700`, `-32600`, `-32601`, `-32602`, `-32603`, `-32000`, `-32001`, `-32042`), plus protocol version negotiation helper.

## Boundary and invariants

- **I-03 (AI draft-only) / I-10 & I-11 (adapter boundary):** This module is a pure protocol framing and contract-validation primitive under `product/src/adapters/mcp-sdk/`. It performs no network I/O, executes no tools, holds no credentials, and owns no canonical commercial semantics.
- **No overlap with MCP core runtime:** `product/scripts/pancake-pos-mcp-stdio.mjs` and `product/scripts/mcp-interop/` remain untouched; this adapter module provides a typed TypeScript foundation ready for product-side MCP adapter consumers while keeping `product/package.json` free of Express/Hono/Zod transitive runtime dependencies.
- **Upgrade procedure:** When bumping `@modelcontextprotocol/sdk` in `product/scripts/mcp-interop/package.json`, re-verify the `LICENSE` file, compare `shared/stdio.ts`, `shared/toolNameValidation.ts`, and `types.ts`, update the recorded version/integrity/digests here and in `MCP_SDK_DONOR_PROVENANCE`, and rerun `vitest` and `mcp-interop` stdio tests.
