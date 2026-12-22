# NORTH START â€” AI RUNTIME QUALIFICATION EVIDENCE

**Executable SHA:** `2b8aa34da17d9cf58ed83c813858c15cf5acdd67`  
**Schema Head:** `105_connected_data_quality_and_qualification_continuity` (`87` reversible migration pairs)

## 1. Exact Build & Verification Commands Run on `2b8aa34d`

| Verification | Command / Scope | Observed Result |
|--------------|-----------------|-----------------|
| Backend Typecheck | `cd product && npm run typecheck` | **PASS (`exit 0`)** |
| Strict Architecture Boundaries | `cd product && npm run architecture:check:strict` | **PASS (`0 findings`)** |
| Full Backend Unit Suite | `cd product && npm test` | **PASS (`408` files, `2,860 / 2,860` tests)** |
| Backend Production Build | `cd product && npm run build` | **PASS (`exit 0`)** |
| Frontend Typecheck, Contract Tests & Build | `cd frontend && npm run typecheck && npm test -- --run && npm run build` | **PASS (`154+` contract tests, Vite build `4.17s`)** |
| PG16 AI Runtime, E5/mMARCO RAG, EVAL-10 & EVAL-11 | `vitest run pg-ai-model-runtime-and-rag + eval10 + eval11` on PG16 `55514` | **PASS (`9 / 9` tests; `hybrid_e5_semantic` + `rerankerUsed: true`)** |
| Live OpenRouter Synthetic Qualification (`EVAL-12`) | `node product/evals/ultimate-ai/run-live-openrouter-qualification.mjs` | **PASS (`12 / 12`, `50` settled calls, `49,813` prompt + `13,311` completion tokens, `\$0.0000`)** |
| Core File Line-Count Guard (`< 500` lines) | `core-brain.service.ts` (`495`), `ai-model-gateway.service.ts` (`499`), `durable-agent-runtime.service.ts` (`494`), `pg-durable-agent-runtime.store.ts` (`491`), `multi-provider-model-adapters.ts` (`409`), `multimodal-vision.service.ts` (`186`) | **PASS (all `< 500` lines)** |

## 2. Owner-Authorized Losa247 Live Operational Evidence (Zero Data Loss)

- **Pre-Sync Backup:** `/backups/losa247-app-pre7sync-20261223-004209.dump` (`13.7 MB`, verified inside `ns-prod-qual-pg`).
- **Evidence Artifact:** `docs/reports/production-transformation/LOSA247-AUTHORIZED-7SOURCE-SYNC-AND-OMEDIA-QUALIFICATION.json`
- **7-Source Resumable Sync Outcome (`cong-ty-co-phan-losa247`):**
  - **4/4 TikTok Ads Accounts (`COMPLETED`, `0` failed records, surviving 186â€“196s past prior 180s lease limit):**
    - `Tri Dang`: `2,305` acquired (`+25` new, `2,280` deduplicated, `187.1s`)
    - `EDURA01`: `1,579` acquired (`+28` new, `1,551` deduplicated, `187.1s`)
    - `JLPT01`: `1,928` acquired (`+52` new, `1,876` deduplicated, `196.6s`)
    - `Kaiwa 2`: `1,228` acquired (`+26` new, `1,202` deduplicated, `186.3s`)
  - **3/3 Pancake Pages (Resumed from durable checkpoint with continuation cursor preserved):**
    - `Shiraki Hinako`: `+2,487` newly admitted receipts (`150` conversations)
    - `Há»c tiáº¿ng Nháº­t cĂ¹ng cĂ´ Yoko`: `+2,114` newly admitted (`1,155` deduplicated, `0` failed, `150` conversations)
    - `Anh Anh Sensei`: `+2,843` newly admitted receipts (`150` conversations)
  - **Aggregate Database Deltas:** `ads_reporting_observation`: `26,442 -> 27,098` (`+656`); `source_receipt`: `10,145 -> 17,595` (`+7,450`); `conversation_head_projection`: `450 -> 850` (`+400`); `crm_customer`: `441 -> 810` (`+369`); `media_asset_record`: `672 -> 1,171` (`+499`); `lead`: `0 -> 0` (preserved).
- **Bounded 5-Asset `O-MEDIA` Binary Qualification (`5/5 PASS`):**
  - `2/2` Pancake `avatar` assets (`image/jpeg`, `3,361 B` & `2,976 B`, SHA-256 verified, `streamable: true`).
  - `3/3` Pancake `conversation_attachment` assets (`image/webp`, `58,160 B`, `59,302 B`, `34,514 B`, SHA-256 verified, `streamable: true`).
  - Container default env remains fail-closed (`NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH=false`); all 18 recurring schedules remain safely paused.
