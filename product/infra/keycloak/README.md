# Keycloak Self-Hosted Identity Provider for North Start

**Decision (2026-12-07):** Self-hosted **Keycloak `26.1.4`** (Apache-2.0, pinned image `quay.io/keycloak/keycloak:26.1.4`) is the default real OIDC Identity Provider for North Start Pilot and local real-auth development.

## Authority Separation

- **Keycloak owns:** real user accounts, credentials, MFA, password reset, OIDC Authorization Code + PKCE (S256) login, and JWT issuance (`iss`, `sub`, `aud = north-start-api`).
- **North Start owns:** workspace membership, commercial roles (`admin`, `manager`, `sales`, `viewer`), resource-level RBAC, CSRF/Origin BFF session security, and audit logging. External IdP roles are **never** used as workspace roles.

## Local Real-Auth Profile

1. Export bootstrap credentials (never commit):
   ```bash
   export KC_BOOTSTRAP_ADMIN_USERNAME=ns-admin
   export KC_BOOTSTRAP_ADMIN_PASSWORD='<strong-local-password>'
   docker compose -f product/infra/keycloak/docker-compose.local.yml up -d
   ```
2. Configure North Start backend environment:
   ```bash
   AUTH_MODE=oidc
   DEPLOYMENT_MODE=local
   OIDC_BROWSER_ENABLED=true
   OIDC_BROWSER_ORIGIN=http://127.0.0.1:3000
   OIDC_ISSUER=http://127.0.0.1:8081/realms/north-start
   OIDC_AUDIENCE=north-start-api
   OIDC_JWKS_URI=http://127.0.0.1:8081/realms/north-start/protocol/openid-connect/certs
   OIDC_AUTHORIZATION_ENDPOINT=http://127.0.0.1:8081/realms/north-start/protocol/openid-connect/auth
   OIDC_TOKEN_ENDPOINT=http://127.0.0.1:8081/realms/north-start/protocol/openid-connect/token
   OIDC_CLIENT_ID=north-start-web
   ```
3. Create a real user in Keycloak realm `north-start`, copy its `sub` UUID, and grant workspace membership in North Start via `POST /v1/workspace/memberships` or `Settings -> Quản lý thành viên`.

## HTTPS Pilot Profile

1. Update `redirectUris` and `webOrigins` in the `north-start-web` client to `https://<pilot-domain>/v1/auth/callback` and `https://<pilot-domain>`.
2. Deploy with `docker-compose.pilot.yml` behind TLS-terminating reverse proxy (`KC_HOSTNAME=https://id.<pilot-domain>`).
3. Set `DEPLOYMENT_MODE=pilot`, `AUTH_MODE=oidc`, `OIDC_BROWSER_ENABLED=true`, and `HTTPS` endpoints. Loopback/fixture IdP is rejected automatically in staging/production.
