# Product Preview Report

## Executed preview

Date 2026-12-04. Candidate \`878c5e2f8c70d12449e023e2a2ff7a221ce98d67\` was served from the existing frontend build with Vite preview on \`127.0.0.1:4174\`. The preview used no backend, no PostgreSQL, no provider, and no customer data. Browser was Chromium headless at 1440x900.

Evidence screenshot: \`D:/AI-for-Enterprise/ns-product-rebaseline-20261203/product-preview-login-1440.png\`.

## Observed behavior

- Application shell loaded HTTP 200 at \`/v1/app/\`.
- Login page rendered the North Start identity, synthetic-only sandbox notice, OIDC explanation, login action, and role guidance.
- Static assets and fonts loaded successfully.
- \`/v1/auth/session\` returned HTTP 404 because no backend was started. The UI displayed an invalid-response banner and remained on the login surface.
- No authenticated workspace, role-specific route, API mutation, database read, provider read, or browser companion operation was exercised.

## Role coverage

Marketing, Sales, Manager, and Integration workspace behavior requires an authorized synthetic backend and session issuer. The source exposes routes for Leads, Inbox, Pipeline, Tasks, Ads, Intelligence, Integrations, Reports, and Settings. Their runtime behavior remains unverified in this preview.

## Preview disposition

The frontend shell is technically renderable. The product preview is **PARTIAL**. The exact blocker for authenticated role preview is the absent backend/session endpoint. Starting the Nest backend requires a separately owned synthetic runtime and measured process lane. No retained PostgreSQL or provider access is authorized by this report.

