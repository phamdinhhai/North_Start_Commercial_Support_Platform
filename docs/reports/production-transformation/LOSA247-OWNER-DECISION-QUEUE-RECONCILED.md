# Losa247 Reconciled Owner Decision Queue, Credential Governance, O-AI Options & Human UAT Thresholds

- **Program:** `NORTH START — LOSA247 FIRST ENTERPRISE OPERATIONAL ACTIVATION & CONNECTED INTELLIGENCE PROGRAM`
- **Owner Gates Status (`2026-12-23` Reconciled):** **`O-CRED` CLOSED BY OWNER · `O-SYNC` ACTIVE (`18/18` cron schedules) · `O-PAN` COMPLETED (`3/3` Pages `continuationCursor` exhausted: `29,940` receipts / `1,418` conversations / `1,336` customers / `1,992` media refs) · `O-META`/`O-TIK` CSV reconciliation temporarily deferred by Owner · `O-AI` ACTIVE (Read & Draft-Only `I-03` on `cong-ty-co-phan-losa247`: `nvidia/nemotron-3.5-super-vl:free` + Vision `tencent/hy4-flash`; ZERO Pancake sends, ZERO Ads edits) · Remaining HOLD gates for Public Production: `O-PILOT`, `O-MAIN`, `O-PROMOTE`, `O-PROD` (plus `O-ACTIONS`/`O-FIN`/`O-FUL` remain `I-03` draft-only)**
- **Formal Public Production Release Verdict:** **`NO-GO` (Ready for Losa247 Controlled Internal Pilot UAT)**

---

## 1. Credential Custody & Incident Reconciliation — `CRED-2026-12-17-MCP-01` (Sec 4)

- **Incident Status:** **`CLOSED_BY_OWNER` (`2026-12-23`)** — Owner explicitly directed closing/waiving `CRED-2026-12-17-MCP-01` for Losa247 pilot progression.
- **Explicit Technical Separation:**
  - Internal cryptographic key rotation (`CONTENT_DIGEST_MASTER_KEY_BASE64` HKDF key version rotation or `CREDENTIAL_CUSTODY_KEYRING` re-wrapping) protects internal database digests and encrypted storage at rest, **NOT** external provider credentials.
  - **`CRED-2026-12-17-MCP-01`** requires **issuer-side revocation and replacement** at the external provider console / MCP token issuer, plus Owner access-log review and explicit incident closure sign-off.
  - Direct API credentials (e.g. Meta System User token, TikTok Direct OAuth token, Pancake Page Access Token) are governed independently from exposed MCP credentials — never assume one authorizes or substitutes for the other.
  - **Zero-Secret Rule:** Owner must enter replacement credentials exclusively via authenticated Integration Center UI or sealed local runtime environment (`product/infra/production/qualification/.runtime-qual/.env.qual`), NEVER in chat or Git.

---

## 2. Reconciled 17 Owner Gates (`HOLD`) — Historical Limits vs Expanded Proposals (Sec 4 & Sec 12)

Historical bounded packet limits in `docs/program/OWNER_DECISION_QUEUE.json` remain the **authoritative baseline**. Any larger Losa247 operational proposal from Wave J is strictly labeled **`PROPOSAL ONLY`** and is NOT an active grant.

| Gate ID | Scope | Status | Authoritative Historical Packet Limit (`OWNER_DECISION_QUEUE.json`) | Expanded Operational Proposal (NOT Authorized) | Required Owner Action |
|---|---|---|---|---|---|
| `O-CRED` | `CRED-2026-12-17-MCP-01` | **`CLOSED_BY_OWNER`** | Owner closed/waived incident on `2026-12-23` | N/A | Closed |
| `O-PAN` | Pancake metadata/history | **`COMPLETED`** | All 3 Losa247 Pages drained via `continuationCursor` (`hasRemainingCursor: false`: `29,940` receipts, `1,418` convs, `1,336` customers, `1,992` media refs) | Recurring 15m sync active via `O-SYNC` | Complete |
| `O-META` | Meta direct Graph API | **`CSV_DEFERRED_BY_OWNER`** | CSV reconciliation temporarily waived by Owner (`2026-12-23`); 7 accounts active on 30m cron | Reconcile CSV before formal accounting sign-off | Deferred |
| `O-TIK` | TikTok direct API / MCP | **`CSV_DEFERRED_BY_OWNER`** | CSV reconciliation temporarily waived by Owner (`2026-12-23`); 8 accounts active on 30m cron | Reconcile CSV before formal accounting sign-off | Deferred |
| `O-MEDIA` | Pancake binary media | **`BOUNDED_QUALIFIED`** | 5/5 live binary qualification PASS; container lazy-fetch default remains fail-closed `false` | Expand cache policy if needed | Qualified |
| `O-EXTRA` | Additional narrow OD-04 streams | `HOLD` | Split per stream/resource/method (notes, POS, lead forms, etc.) | None active | Individually enumerate and approve per stream |
| `O-SYNC` | Recurring schedules & webhooks | **`ACTIVE`** | `18/18` schedules active (`3` Pancake 15m, `7` Meta 30m, `8` TikTok 30m) on `ns-prod-qual-worker` | Monitor worker ticks | Active |
| `O-REPAIR` | OD-03 historical repair | `HOLD` | Exact snapshot/map, dry-run, backup/restore, reversible apply | None active | Approve exact repair mapping before any protected DB change |
| `O-AI` | OD-06 hosted model execution | **`ACTIVE_DRAFT_ONLY`** | Authorized on `cong-ty-co-phan-losa247` (`nvidia/nemotron-3.5-super-vl:free` + Vision **`tencent/hy4-flash`**); strictly `I-03` read/draft-only (ZERO Pancake sends, ZERO Ads toggles) | Other workspaces remain fail-closed | Active under `I-03` |
| `O-ACTIONS` | External action execution | `HOLD` | Typed payload, human approval != provider execution grant | Remains draft-only (I-03) | Explicit per-action class authorization |
| `O-FIN` | OD-07-W2 Finance | `HOLD` | Synthetic rehearsal + policy approval before external financial action | Read-only reconciliation only | Approve business policy & separate external finance authority |
| `O-FUL` | OD-08 Fulfillment | `HOLD` | Synthetic rehearsal + role/rollback before external fulfillment | Read-only only | Approve fulfillment policy & external authority separately |
| `O-CLEANUP` | Sensitive/local archival housekeeping | `HOLD` | Preserve legacy workspaces (`north_start_qual` has 3 legacy test workspaces) & unresolved paths | Optional archival of 3 synthetic workspaces after backup | Explicit Owner sign-off before deleting any workspace or archive |
| `O-MAIN` | OD-02B protected `main` merge | `HOLD` | Exact SHA + full CI + independent QA + rollback | Merge candidate branch | Explicit PR/merge approval |
| `O-PROMOTE` | OD-02C operational promotion | `HOLD` | Separate from merge; backup/restore + cutover rehearsal | Promote candidate | Explicit cutover approval |
| `O-PILOT` | OD-10 real internal pilot | `HOLD` | 6-persona UAT, source reconciliation, measurement baseline | Losa247 first-enterprise internal pilot | Approve pilot scope, users & start date |
| `O-PROD` | OD-09 public production | `HOLD` | Separate from internal pilot; requires SMTP, MFA, off-host backups, WAF | Later public rollout | Explicit public production approval |

---

## 3. Concrete `O-AI` Candidate Model Comparison (Sec 12)

Hosted LLM execution remains **`HOLD` (`$0` spent)**. North Start strictly separates:
- **Stage 1 (`O-AI-SYNTH`):** Blinded **EVAL-09 Track B** on **synthetic-only** data in isolated AI Lab (`0` Losa247 customer PII egress).
- **Stage 2 (`O-AI-LIVE` — Separate Future Gate):** Any real Losa247 customer data egress requires an independent data-processing agreement (DPA), zero-data-retention (ZDR) guarantee, and explicit Owner sign-off.

| Candidate Option | Provider / Deployment | Vietnamese & Multi-Domain Quality | Est. Cost for 30-Prompt EVAL-09 Track B | Est. Monthly Pilot Cost (~10k turns/mo) | Data Privacy & Egress Profile | Recommended Use |
|---|---|---|---|---|---|---|
| **Option A (Recommended for Track B):** `gemini-2.5-flash` / `gemini-2.5-pro` | Google Vertex AI (Enterprise ZDR) or Paid AI Studio | Strong Vietnamese reasoning, long context (1M), native structured tool calling | `~$0.15 – $0.80` (hard cap `$5`) | `~$25 – $90 / mo` | Paid Vertex AI tier: zero training on prompts, regional endpoint (`asia-southeast1`) | Best latency/cost balance for EVAL-09 Track B + Commercial Copilot |
| **Option B:** `claude-sonnet-4` | Anthropic API (Commercial ZDR) / Vertex AI | Top-tier instruction adherence, citation discipline & refusal calibration | `~$0.90 – $1.80` (hard cap `$5`) | `~$120 – $220 / mo` | Commercial API: zero training by default; ZDR addendum available | Best benchmark comparator for safety/citation rigor |
| **Option C:** `gpt-4.1` / `gpt-4.1-mini` | OpenAI Enterprise / Azure OpenAI (`Southeast Asia`) | Strong JSON tool calling & Vietnamese fluency | `~$0.20 – $1.20` (hard cap `$5`) | `~$35 – $150 / mo` | Azure OpenAI / Enterprise API: zero training, regional isolation | Strong alternative if Losa247 prefers Microsoft/Azure tenancy |
| **Option D (Zero Egress):** `Qwen2.5-32B-Instruct` (AWQ/FP8) via local `vLLM` | Self-hosted private GPU (`1x RTX 4090 / A100 40GB` or `2x L4`) | Solid Vietnamese & commercial summarization; weaker than frontier models on complex multi-hop conflicts | `$0` API spend (GPU infra cost) | Dedicated GPU server (`~$350 – $700 / mo` or on-prem hardware) | **100% Zero External Egress** (all prompts stay on Losa247 LAN/VPC) | Mandatory path if Losa247 policy prohibits all cloud LLM egress |

---

## 4. Frozen 6-Persona Human UAT Acceptance Thresholds (Sec 15)

The authoritative Human UAT thresholds remain **strictly frozen** and are **never** conflated with the offline AI evaluation threshold (`85%`):

| Metric | Frozen Mandatory Threshold | Scope & Notes |
|---|---|---|
| Overall Task Completion Rate | **`>= 90%`** | Across all 6 business personas (`Workspace Admin`, `Commercial Manager`, `Sales`, `Marketing`, `Customer Service`, `Read-only Viewer`) |
| Critical Business Task Completion | **`100%`** | Zero failed P0 commercial journeys (auth, RBAC deny, Lead/Deal/Order continuity, Inbox SLA, revenue corroboration) |
| Business Correctness | **`100%`** | Exact parity with PG16 & canonical invariants (`I-01..I-12`, zero fabricated Leads/revenue, zero permission escalation) |
| Target Time-to-Completion | **`>= 80%`** | Tasks completed within target operational duration |
| System Usability Scale (SUS) | **`>= 75`** | Measured per independent human UAT session |
| Single Ease Question (SEQ) | **`>= 5.5 / 7.0`** | Average perceived ease across core workflows |
| Finance Reviewer Verification | **Mandatory Pass** | Explicit verification of `finance_reviewer` bundle (admin ceiling bounded — can corroborate payments/reports, **blocked `403`** on unrelated workspace admin, RBAC mutation, or offboarding endpoints) |
