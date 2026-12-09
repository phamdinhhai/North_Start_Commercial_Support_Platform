# CONTROLLED-PILOT-01 continuation

Candidate branch `candidate/controlled-pilot-01` resumes checkpoint `8059639`. The worktree is `ns-integrated-candidate`. PR #7 merged into `be8000cbe14d6802e3ddee111ac5b0d7d8d73b93` from the recorded frozen head. All four jobs in [post-merge Hosted CI](https://github.com/phamdinhhai/North_Start_Commercial_Support_Platform/actions/runs/48257731104) passed.

| Item | Evidence and remaining work |
| --- | --- |
| 1. Branch recovery | Git and GitHub agreed on the checkpoint. Brand assets and protocol fixes were already on the candidate. |
| 2. CP-1 policy timing | The ratification package now records the exact 10-minute warning as 600 seconds. |
| 3. CP-1 workspace gates | Distribution and Attention require deployment opt-in and exact workspace IDs. Missing, empty and invalid allowlists fail closed. Attention intake, reconciliation and dashboard projections use the same workspace decision. |
| 4. CP-1 activation | Ratification of DIST-POL-01..04 and ATT-POL-01..05 is still pending in the owner package. The intended activation workspace is `acceptance-general-9d39aa63`. |
| 5. CP-2 Sales | Lead Detail shows five decision questions, a readable Vietnamese audit timeline and an Admin inspector. The browser regression covers the header and audit interaction. |
| 6. CP-2 invitations | Admins can copy a generated invitation link. The UI clears it when the workspace session changes. |
| 7. CP-3 manager cockpit | Eight exception groups are computed in PostgreSQL. Coverage includes workspace isolation, deduplication and Attention availability. |
| 8. UT1 workspace OAuth | Migration 054 stores app credentials with AES-256-GCM. Admins configure Meta, Google Ads, TikTok and Zalo OA inside the product. The API returns secret-free metadata and copyable callback URLs. |
| 9. UT1 OAuth recovery | Pre-exchange PKCE state survives service restart and is consumed atomically. Post-exchange grants that are waiting for resource selection still require the original app process. |
| 10. UT1 MCP | Governed Streamable HTTP supports session negotiation, bounded JSON/SSE and configured tool allowlists for existing Pancake Chat and Google Ads paths. Pancake Chat supports page discovery before selection. Remaining work includes Meta Ads MCP, TikTok Ads MCP with Auto-DCR, separate Pancake POS MCP discovery, and Google Ads self-hosted sidecar onboarding and structured tool compatibility. |
| 11. UT1 restart and sync | A PG16 test commits a Pancake HTTP page from a child process, exits it, resumes the same cursor in a new process, deduplicates the overlap, and confirms that replay sends no additional provider request. Both new PG16 suites are registered in CI. |
| 12. CP-5 Copilot eval | The deterministic test fixture scored 10/10 criteria. External provider quality and latency still require a ratified gated run. See [first model proposal](first-model-activation-proposal.md). |
| 13. CP-6 Pancake | [First live provider runbook](first-live-provider-enablement-pancake.md) records the approval and acceptance sequence. Live providers remain 0/14. |
| 14. CP-6 metrics | [Pilot measurement baseline](pilot-success-measurement-baseline.md) defines denominators and evidence requirements. Pilot values remain unmeasured. |
| 15. Release decision | Production NO-GO. External LLM disabled. HubSpot DEFERRED. This candidate is for draft review. Controlled activation and post-activation browser evidence follow Owner ratification. |

For workspace activation after ratification, set both deployment switches and both matching allowlists to the one approved workspace. Record the scoped policy revisions and compare the user-facing API and dashboard with a second workspace that remains outside the allowlists.

## Local acceptance record

The runtime on port 3000 applied migration 054. PostgreSQL, migration readiness and the browser shell returned healthy. A Chromium and Keycloak walkthrough passed for all six pilot personas across 22 views, including Operations and Integrations. Provider execution, external model execution, Distribution and Attention used disabled process overrides during this run. Screenshots and the browser summary are stored locally under `product/.runtime-local/controlled-pilot-01-resume/`.
