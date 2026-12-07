# Pancake Live Pilot Owner Onboarding Guide (§4.1)

**Target Connector:** Pancake Direct Page Access Token (`pancake-page-token-api`)
**Scope:** Single designated pilot Page · Controlled Local Live Pilot (`127.0.0.1`)
**Read-Only Enforcement:** Strictly enforced in code (`write: false`, no outbound replies, no tag mutations, no autonomous actions — Frozen Invariant I-03; ingested records remain `completeness: 'UNKNOWN'`, `verification: 'UNVERIFIED'` — Frozen Invariant I-08).

> **ZERO SECRET PASTING RULE:** Never paste, send, or screenshot Pancake Page Access Tokens, MCP tokens, Keycloak passwords, database passwords, `CONTENT_DIGEST_KEYS_JSON`, `CREDENTIAL_CUSTODY_KEY`, or browser cookies in chat, issues, or git. Enter credentials only directly inside your local authenticated North Start UI or protected local env file.

> **NO OAUTH APP OR PUBLIC BACKEND URL NEEDED:** `pancake-page-token-api` uses a direct Page-scoped access token issued for your designated pilot Page. You do **not** need to register a Pancake OAuth App, submit App Review, or expose any public backend/webhook URL for this read-only pilot.

---

## 12-Step Owner Onboarding Checklist

1. **Verify Preflight & Local File Protection**
   Confirm `PRE-LIVE-PREFLIGHT.md` gates are satisfied on your workstation: `product/.runtime-local/runtime.env` is NTFS-restricted to your Windows user, `HOST=127.0.0.1`, `PROVIDER_EXECUTION_MODE=live`, `CREDENTIAL_CUSTODY_KEY` is a 32-byte base64 key, `BROWSER_SESSION_ENCRYPTION_KEY` is set, and durable `CONTENT_DIGEST_KEYS_JSON` is configured (`CONTENT_DIGEST_EPHEMERAL` unset/false).

2. **Confirm Isolated Local Runtime Health**
   Verify the backend readiness endpoint returns HTTP `200` on loopback only:
   `http://127.0.0.1:3000/health/readiness`
   And confirm `npm run runtime:verify` reports `overallReady: true` with `authMode: oidc-local-idp`, `providerExecutionMode: live`, and `dataClassification: real`.

3. **Confirm Local Keycloak Operator Account & Workspace Admin Role**
   Ensure your local operator user exists in Keycloak (`http://127.0.0.1:8081/admin/`, realm `north-start`) and has an active `admin` workspace membership in North Start (mapped by internal UUID from `(iss, sub)`).

4. **Open North Start Product Shell & Sign In via OIDC**
   Open the local application URL in your browser:
   `http://127.0.0.1:3000/v1/app/`
   Click **Sign in** to complete the Keycloak PKCE S256 login flow. Confirm you land back on `http://127.0.0.1:3000/v1/app/` with an active Admin session.

5. **Verify Runtime Identity in Settings**
   Open **Settings** inside `http://127.0.0.1:3000/v1/app/` and confirm the runtime panel displays your verified build SHA, `providerExecutionMode: live`, `authMode: oidc-local-idp`, and `dataClassification: real`.

6. **Select One Designated Pilot Page in Pancake**
   Choose **one** low-risk designated pilot Facebook/Pancake Page for initial live read-only validation. Do not enroll production-critical Pages until the first pilot Page verification passes.

7. **Obtain the Page ID and Direct Page Access Token**
   Open the official Pancake Developer / Pages portal directly in your browser:
   `https://developer.pancake.biz/`
   (and your Pancake Pages workspace at `https://pages.fm`)
   Locate your designated pilot Page's numeric `page_id` and generate/copy the Page Access Token directly in your browser (keep it only in your local clipboard long enough to submit in Step 8; never save it in notes or chat).

8. **Enroll the Pilot Page in North Start Integrations**
   In `http://127.0.0.1:3000/v1/app/`, navigate to **Integrations** -> select **Pancake Direct Page Access Token (`pancake-page-token-api`)** -> open the **Connect** wizard. Enter the display label, pilot `page_id`, and Page Access Token, then submit (`POST /v1/integrations/connectors/pancake-token/connect`). North Start seals the token with AES-256-GCM in PostgreSQL (`connector_credential`) and never echoes it back.

9. **Verify Masked Connection Status & Read-Only Scope**
   Confirm the new connection appears with `LIVE_READ_ONLY` health, `sourceAuthority: authorized_live_api`, masked token metadata only (zero plaintext token visible in UI or network response), and `write: false`.

10. **Run First On-Demand Read-Only Sync**
    Click **Sync now** on the enrolled Pancake connection (`POST /v1/integrations/connectors/pancake-token/:connectionId/sync`). Confirm the sync completes cleanly, creates a durable job receipt, and ingests conversations/messages without errors.

11. **Inspect Ingested Conversations, Leads & Honest Epistemic Badges**
    Navigate to **Inbox / Leads** in `http://127.0.0.1:3000/v1/app/` and inspect an ingested conversation from the pilot Page. Confirm:
    - Customer and Lead entities remain distinct (I-01).
    - Records carry honest `UNKNOWN` completeness / `UNVERIFIED` verification indicators (I-08).
    - No outbound message or Pancake mutation was sent (I-03).

12. **Verify Session Sign-Out, Rotation & Emergency Revocation**
    - Test **Sign out** (or SSO Sign out via `POST /v1/auth/logout-sso`): confirm your North Start browser session and Keycloak SSO session close cleanly while your enrolled Pancake connection remains intact in PostgreSQL custody.
    - Know your emergency controls: to rotate a token, use **Rotate token** (`POST /v1/integrations/connectors/pancake-token/:connectionId/rotate`); to immediately stop all access, click **Revoke / Disconnect** in North Start **and** revoke the Page Access Token inside `https://developer.pancake.biz/` / `https://pages.fm`.
