# NORTH START â€” KNOWN LIMITATIONS AND DEFERRED CAPABILITIES

**Executable SHA:** `2b8aa34da17d9cf58ed83c813858c15cf5acdd67`  
**Archive Status:** `ARCHIVED_WITH_OWNER_ACCEPTED_DEFERMENTS`

## 1. Explicitly Deferred / Owner-Gated Capabilities (Not Claimed Operational)

| ID | Capability / Boundary | Current Status | Blocking Gate / Upstream Dependency |
|----|-----------------------|----------------|-------------------------------------|
| `DEF-01` | Hosted LLM inference on **real Losa247 customer PII** | **HOLD (Fail-Closed `503 DATA_POLICY_BLOCKED`)** | Owner Gate `O-AI` production DPA / real-data egress authorization (or private local Ollama GPU host) |
| `DEF-02` | Live OpenRouter Vision inference on `nvidia/nemotron-3.5-super-vl:free` | **Upstream Provider Unavailable (`HTTP 503`)** | Nvidia's free OpenRouter image safety screening service returned `503 content safety screening is temporarily unavailable`; North Start pipeline (`MultimodalVisionService`) verified fail-closed without fabrication |
| `DEF-03` | Live autonomous outbound sends (`R3_EXTERNAL`) & CRM mutations (`R2_MUTATION`) | **HOLD (Frozen `I-03` / ADR-007 / ADR-008)** | Canonical `I-03` draft-only invariant & Owner Gate; human review + approval mandatory |
| `DEF-04` | Recurring 15-minute live provider sync & proactive workforce cron execution on Losa247 | **PAUSED (`18/18` schedules paused)** | Owner operational schedule authorization |
| `DEF-05` | Formal Production Promotion (`O-PILOT` + `O-PROMOTE`) | **`NO-GO`** | 5-role Human UAT completion, production SMTP/email delivery, production secrets/TLS, and Owner promotion sign-off |

## 2. Observed Technical Limitations (Honest Engineering Disclosure)

1. **Conservative Post-Generation Abstention Tuning:**
   - Because `validateGeneratedOutput()` and `verifyGroundedClaimsAgainstEvidence()` intentionally fail CLOSED on any suspected unauthorized commitment or unverified numeral, valid Vietnamese answers quoting `"hoĂ n 100% há»c phĂ­"` from an approved KB policy or using non-standard inline numbering (`1)`) can occasionally trigger a conservative safety abstention (`LIVE-04`, `LIVE-05`, `LIVE-06` across passes). This errs safely on the side of zero hallucinations and zero unauthorized commitments; future refinement should differentiate quoted KB policy clauses from ungrounded agent promises.
2. **Pancake Historical Bounded Batch Cap (`150` conversations per manual pass):**
   - Each Pancake manual/resumable sync pass intentionally bounds execution to `150` conversations (`3` pages) and persists an exact `continuationCursor` (`hasContinuationCursor: true`) so long backfills remain resumable and rate-limit safe. Further bounded continuation passes can be triggered until `hasContinuationCursor: false`.
3. **True Token-by-Token LLM Streaming:**
   - `POST /v1/ai-center/copilot/stream` streams real cognitive **stage-by-stage** SSE progress (`context_assembled`, `plan_ready`, `tool_start`, `tool_done`, `replanning`, `synthesizing`, `verified`, `result`, `done`) because final answers MUST pass dual post-generation safety/numeric verification BEFORE tokens are released to operators (emitting unverified tokens mid-stream would violate `I-03` and `EVAL-04` forbidden-echo guarantees).
4. **Promptfoo CLI Execution:**
   - `product/evals/ultimate-ai/promptfooconfig.yaml` and `north-start-provider.mjs` are committed and ready for `npx promptfoo@latest eval --no-share --no-cache`; primary live qualification (`EVAL-12`, 50 settled OpenRouter calls) was executed directly via `run-live-openrouter-qualification.mjs` to avoid pulling unpinned third-party npm binaries into the build environment.
