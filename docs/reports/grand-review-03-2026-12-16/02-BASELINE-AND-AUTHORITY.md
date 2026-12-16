# Baseline and authority

Evidence window begins 2026-12-16 08:17 UTC / 15:17 ICT. The initial clean checkout was candidate/gr02-trains-ad-batch3, HEAD 0d569fa48481953ce134e389aacb0a96907ac968. The API listener on :3000 reported revision 0d569fa48481. Its immutable release directory and public frontend hashes tie it to that exact commit. The dist folder in the development checkout still contained an older build when first inspected.

| Identity | Verified observation |
|---|---|
| LIVE-OP | http://127.0.0.1:3000/v1/app/ on loopback, deploymentMode development, real data, provider mode live, local OIDC |
| API and worker | PID 58668 and 60780. API build timestamp 07:17:36.519Z. Worker tick at 08:18:15.038Z, 30 s poll, no failed claims at that tick |
| OIDC | :8081 realm north-start, north-start-web client, north-start-api audience. Normal sign-in also exercised separately |
| Frontend | index-CVZXK4Nd.js, entry SHA-256 dcf79d4f5ab5d0174b6a44449a86fa154821a6fdfecb7a42460c7eb43621f67a. HTML SHA-256 430e722038d35e53c3d82b6e81457b05e2da8f0d92fe9e72a92dabe01a9e4bb0 |
| Database | PostgreSQL 16.15, north_start_op on :55460, 68 applied migrations, 058 historically absent, 069_external_v2_account_first_connections at head. See local migration manifest |
| Health | /health and /health/readiness returned 200, database and durable migrations ready |
| Release refs | GitHub PR #9 open/draft, head 0d569fa4, base main. PR run 49742450218 and push run 49742443436 succeeded. main SHA be8000cbe14d6802e3ddee111ac5b0d7d8d73b93. GitHub's branch response returned protected=false. Owner's OD-02B HOLD still governs changes. Ruleset grants were not inferred from that flag |
| Successor | Local candidate/gr03-commercial-review, product commit 2da6915791b7370b85b12bf1d2e7c754a177162c. Tested on isolated services. No hosted CI run or release promotion for this commit |
| Previous references | 5b2955f1 and 649526a7 are earlier release history. The earlier 0/14 pending Owner login statement is superseded for credential supply and local storage |

**Authority reconciliation.** The Dec 14 decision board held hosted inference disabled. The later canonical ledger records operationalExternalLlm=LOCAL_OWNER_ENABLED_PRODUCTION_NO_GO and OD-06 fabricated benchmark complete. Configured gpt-4o-mini, 50,000 micro-USD per request, 5,000,000 daily and concurrency 4 establish configuration only. This directive authorizes no new spending. No hosted calls or transmission of conversation text were necessary for this review. Historical scoped Viewer reporting remains applicable at its exact approved scope. Current signed-in route behavior is in the security report. The earlier broad statement that Viewer cannot report is inaccurate.

**Environment separation.** LIVE-OP observations use read-only aggregate queries, public sign-in and scoped read-only surfaces. Real source data is present in an Education workspace labelled as a demo. Treat that workspace as restricted and exclude it from demo recordings and disposable tests. No operational cleanup or scope expansion occurred. SYNTH-E2E uses a fresh database, fixture OIDC, actual Nest, React and Chromium. PROTOCOL-FIXTURE intercepts provider or API responses. Offline unit runs use synthetic data without a database and carry a separate offline-test qualifier. A full ISO-CLONE restore of operational PostgreSQL and Keycloak is pending.

OD-03 apply, OD-07-W2, OD-08, OD-02B, OD-10 cohort launch, deferred HubSpot/Zalo Personal, external writes and Public Production remain gated. Prior evidence and decisions remain in their original registers.