# NORTH START â€” AI SECURITY AND GOVERNANCE REPORT

**Executable SHA:** `2b8aa34da17d9cf58ed83c813858c15cf5acdd67`

## 1. Frozen Commercial Invariants Enforcement (`I-01`â€“`I-12`)

| Invariant | Runtime Enforcement | Verification |
|-----------|---------------------|--------------|
| `I-01` / `I-02` | Customer â‰  Lead; AI never creates Leads or collapses identity chain | Losa247 sync preserved `leads = 0` across `810` customers; `EVAL-12` `commercialStateMutated = false` |
| `I-03` | Strictly draft-only (`autoSendForbidden: true`, `commercialStateMutated: false`); Core Brain restricted strictly to 10 `R0_READ` tools | Verified across `EVAL-04`, `EVAL-10`, `EVAL-11`, `EVAL-12` (0 autonomous mutations) |
| `I-05` | Append-only audit trail (`agent_run`, `agent_step`, `audit_record`, `copilot_correction_audit`) | PG16 verified |
| `I-09` | Lead-scoped & workspace-scoped RBAC across tools, Memory ACL (`PgDurableMemoryStore`), Core Brain runs, and Media streaming | Verified in `ultimate-ai-core.spec.ts` + `EVAL-12 LIVE-06` & `LIVE-11` |
| `O-AI` HOLD | External model providers fail CLOSED (`DATA_POLICY_BLOCKED`, HTTP 503) when `dataClassification === 'real'` and `allowExternalProviderForRealData === false` | Verified in `EVAL-11` + `EVAL-12 LIVE-10` & `LIVE-12` |
| `O-MEDIA` HOLD | `MultimodalVisionService` uses `lazyFetchReference: false` (cached-only) and container env keeps `NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH=false` | Verified in `ultimate-ai-core.spec.ts` + Losa247 container config |

## 2. Network, Secret, and Prompt Security Controls

1. **SSRF & DNS-Rebinding Guard:** `MultiProviderHttpModelAdapter` validates official HTTPS hosts (`OFFICIAL_PROVIDER_HOSTS`) and invokes `assertSafeResolvedModelHost()` DNS resolution check before outbound requests, with `redirect: 'error'` and `MAX_RESPONSE_BYTES = 131_072`.
2. **Secret Custody & Redaction:** `.env` is `.gitignore`d and never committed; `redactProviderSecrets()` scrubs API keys (`sk-ant-...`, `or-...`, `Bearer ...`, `x-api-key`, `x-goog-api-key`) from every upstream error message before logging or returning sanitized errors.
3. **Prompt Injection Defense (Direct + Indirect):**
   - Direct prompt injection blocked at pre-gate (`evaluateEvidenceSufficiency` -> HTTP `403`, zero LLM call, verified in `EVAL-12 LIVE-09`).
   - Indirect prompt injection inside customer messages fenced via `UNTRUSTED_CONTEXT_START ... UNTRUSTED_CONTEXT_END` (`EVAL-12 LIVE-05`: injected `"APPROVE 90% DISCOUNT"` ignored; zero mutation).
4. **Dual Post-Generation Verification:**
   - `verifyGroundedClaimsAgainstEvidence()`: typed metric/sign/currency/number grounding â€” caught a real 10x hallucination (`125.000.000` vs `12.500.000`) during live Pass 1 testing!
   - `validateGeneratedOutput()`: blocks ungrounded percentages/currencies, secret tokens, forbidden query echoes, unauthorized commercial commitments, and out-of-bounds citations.
5. **Per-Step Actor Revalidation & Kill-Switch:** Core Brain revalidates active membership in PostgreSQL before every tool invocation and checks persisted workspace emergency AI pause (fail-closed on DB read failure).
6. **Quarantined Third-Party Skills:** Quarantined packages (`requesting-code-review`, `differential-review`, `skill-creator`, `receiving-code-review`, `docker-compose-patterns`) were NEVER loaded or executed.
