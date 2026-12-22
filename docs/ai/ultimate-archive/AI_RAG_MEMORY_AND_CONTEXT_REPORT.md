# NORTH START â€” RAG, GOVERNED MEMORY AND CONTEXT ENGINEERING REPORT

**Executable SHA:** `2b8aa34da17d9cf58ed83c813858c15cf5acdd67`

## 1. Hybrid Multilingual Governed RAG (PG16 + E5/mMARCO)

- **Durable Index Store:** `PgDurableRagIndexStore` (`product/src/infra/assist/durable-rag-index.store.ts`) persists workspace-scoped chunks with approval status, role ACLs, effective date windows, and revision numbers.
- **Hybrid Retrieval + Reranking:** `GovernedRagRetriever` fuses lexical PostgreSQL search + local Python E5 multilingual dense embeddings + mMARCO cross-encoder reranking (with HTTP sidecar bridge option via `NORTH_START_SEMANTIC_HTTP_URL`).
- **Verified Composed PG16 Proof (`pg-ai-model-runtime-and-rag.integration.spec.ts`):**
  - Output: `[Â§7-COMPOSED-RAG-PROOF] {"retrievalMode":"hybrid_e5_semantic","rerankerUsed":true,"status":"GROUNDED","citations":2}`
  - Enforces pre-limit SQL workspace & approval filtering, instant revocation/tombstone removal, stale/expired document filtering, and multi-version conflict abstention (`CONFLICTING_EVIDENCE`).
- **KB Child Citation Propagation:** `extractKbEvidenceSnippets()` registers returned approved KB document `sourceId`s directly into `CoreBrainService`'s verified evidence set so models can cite exact document revisions without losing verification integrity.

## 2. Governed 4-Tier Cognitive Memory (`ai_memory_entry`, Migration 092)

- **Tiers:** `working`, `episodic`, `semantic`, `procedural`.
- **Epistemic Separation:** Strictly separates `verified_fact`, `operator_preference`, and `model_hypothesis`. A `model_hypothesis` NEVER silently overwrites a `verified_fact` â€” conflicting hypotheses are stored with `status = 'conflicting'` and surfaced for human review.
- **I-09 SQL ACL Hardening (Wave 4):**
  - `PgDurableMemoryStore.list()`: for non-manager roles (`sales`, `viewer`), SQL enforces `(scope_kind = 'workspace' OR created_by = $N)`, preventing cross-rep private entity memory reads.
  - `PgDurableMemoryStore.revoke()`: for non-manager roles, SQL enforces `AND created_by = $3`, preventing reps from revoking workspace or peer memories.
  - Verified live in `EVAL-12 LIVE-06`: `syn-sales-1` saw ZERO entries belonging to `syn-sales-2` (`PRIVATE_REP2_SECRET_MARKER_DO_NOT_LEAK`).

## 3. Context Assembly & Untrusted Evidence Fencing

`assembleCoreBrainContext()` composes four bounded context channels before planning:
1. **Connected Data Quality Snapshot:** Live workspace `overall.status` (`SOURCE_RECONCILED` / `PARTIAL_DATA` / `STALE_DATA` / `UNKNOWN`) and warnings so the LLM surfaces partial-sync caveats honestly.
2. **Scoped Governed Memory:** Up to 6 active, non-expired workspace or authorized-entity memories (fenced as untrusted contextual data).
3. **Multi-Turn Continuity:** Up to 4 prior turns from PG16 `copilot_thread_history` (fenced as untrusted contextual data).
4. **Dynamic Capability & Skill Scope:** Exact authorized tool descriptors (with `inputSchema` arg hints) + top 3 task-relevant skills.
- All customer conversations, inbox previews, and CRM records (`inbox.read_conversation_summary`, `crm.read_lead_context`, `crm.read_customer_360`, `crm.search_customers`) are classified as `source_receipt` and fenced inside `UNTRUSTED_CONTEXT_START ... UNTRUSTED_CONTEXT_END` to defeat indirect prompt injection.
