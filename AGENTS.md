# North_Start_Commercial_Support_Platform

> Revenue Continuity Platform — Multi-agent orchestration framework for agentic coding

## Project Overview

**Revenue Operating System** layer giữa Ad platforms, Pancake và CRM. Bảo toàn commercial meaning từ acquisition qua conversation, lead, handoff, Sales action, outcome, revenue và attribution.

**Tech Stack:** TypeScript, Node.js 22, NestJS + Fastify, Vitest
**Architecture:** Modular monolith, domain-driven, framework-independent domain core
**Code location:** `product/` (PH1–PH2 domain core + PH3 PostgreSQL persistence & pilot-loop API in progress; see `docs/reports/project-status-and-handover.md`)

## Quick Start

```bash
cd product/
npm ci
npm run typecheck
npm test
npm run build
```

## Canonical Sources

| Tier | Path | Use |
|------|------|-----|
| 1 | `docs/canonical/**` | Normative product truth — highest authority |
| 2 | `docs/north-star/`, `docs/architecture/` | Strategic + integration architecture |
| 3 | `docs/delivery/**` | Stories, contracts |
| 4 | `docs/research/pancake-revenue-platform-documentation/` | Detail supplements |
| 5 | `docs/_archive/**` | Legacy reference (superseded) |
| 6 | `AGENTS.md`, `.agents/`, `.codex/`, `.claude-flow/` | Build/test config |

> Source: `docs/canonical/README.md` tier hierarchy.

## Implementation Plan

- Entry: `docs/implementation-plan/00-README.md`
- Requirements: `docs/implementation-plan/03-requirements.md` (R-01…R-28)
- Architecture: `docs/implementation-plan/04-architecture.md` (C-01…C-12)
- Phase Map: `docs/implementation-plan/05-phase-map.md` (PH0…PH6)
- Phases: `docs/implementation-plan/phases/PH0*.md`…`PH6*.md`

## Frozen Invariants (I-01…I-12)

Tất cả invariant trong `docs/canonical/DOMAIN_INVARIANTS.md`. Code PHẢI enforce:
- **I-01:** Customer ≠ Lead — entities tách biệt
- **I-02:** Chain identity ba khái niệm — collapse = forbidden
- **I-03:** AI draft-only — never autonomous mutation
- **I-04:** Commercial Event pipeline bắt buộc — Interaction → AI → CE → Evidence → Policy → Action
- **I-05:** Append-audited, reversible — no overwrite
- **I-06:** Merge deferred — manual + evidence
- **I-07:** Stable Lead ID — immutable
- **I-08:** UNKNOWN visible — honest, confident, surfaced
- **I-09:** Lead-scoped access — RBAC
- **I-10:** CRM adapters do not own canonical commercial semantics — anti-corruption boundary
- **I-11:** Adapter = integration boundary — no inherited semantics
- **I-12:** Raw immutable — no fabrication

## Open Decisions (DO NOT RESOLVE)

0 canonical open decisions còn lại trong `docs/canonical/OPEN_DECISIONS.md` (tất cả 7 quyết định canonical `CE-1`, `CE-2`, `MM-1`, `ID-1`, `ID-2`, `PM-1`, `LG-1` đã được Repository Owner ký duyệt qua `ADR-005..008` và `ADR-010..013`).

> Mọi quyết định mới phát sinh ngoài các ADR đã duyệt PHẢI ghi RFC và chờ Owner approval — không tự ý suy diễn hoặc vượt ranh giới invariant `I-01…I-12`. Cite ADR tại các seam tương ứng (ví dụ `// ADR-006`, `// ADR-011`).

### Resolved 2026-11-18 (owner approval — follow the ADR, do not re-open)

| ID | ADR (`docs/implementation-plan/decisions/`) | Rule for agents |
|---|---|---|
| CE-2 | ADR-005 | `CommercialEvent` = inferred assertion only; observed/claimed/imported → `AssertionEnvelope`; technical records are not assertions; AI action proposals need a draft CE + evidence |
| PM-1 | ADR-006 | Enforce the capability matrix over the 4 existing roles; no new roles; admin-only for connector credentials, membership and high-risk actions |
| LG-1 | ADR-007 | Phase-gated scope; foundations flag-off + contract-tested; outbound/consequential provider capabilities remain per-capability gated (§1 active scope evolved 2026-12-08 by `ADR-010`) |
| MM-1 | ADR-008 | Versioned, multi-model `AttributionRecord` (`adr008-v1` last/first touch, 30d window); uncorroborated revenue stays `UNKNOWN`; credit ≠ causation; conversion export gated |

### Resolved 2026-12-08 (owner approval — `CAP-2026-12-08`, follow the ADR, do not re-open)

| ID | ADR (`docs/implementation-plan/decisions/`) | Rule for agents |
|---|---|---|
| LG-1 (§1) | ADR-010 | Dual-Mode AI-native CRM & Commercial Operations Platform (Native CRM Mode with default `education_training` profile + optional CRM-connected Mode); authorizes governed Real Lead Intake & Approved Knowledge Base (`KB-02`); preserves `ADR-007` §§2–5 provider capability gates |
| CE-1 | ADR-011 | Freezes 7-state canonical `CommercialState` (`New`, `Accepted`, `Contacting`, `FollowUp`, `Won`, `Lost`, `Unknown`), deterministic transition matrix (`AI_MUTATION_FORBIDDEN`, append-only terminal corrections), and separation of configurable pipeline stages via advisory `canonicalStateHint` |
| ID-1 | ADR-012 | Enforces 6-entity separation (`Customer ≠ ContactPoint ≠ ExternalIdentity ≠ Organization ≠ Lead ≠ Deal`), `Known`/`Inferred`/`Unknown` evidence tiers, zero auto-merge, workspace-scoped HMAC duplicate-phone candidates (`NCB-SASHI-02`), manual `admin`/`manager` link + reversible append-only `Unlink / Undo` |
| ID-2 | ADR-013 | Dual-Mode CRM field authority (`north_start_authoritative`, `external_observed`, `unknown`), HubSpot first ADAPT target, immutable internal Lead ID, external merge/reparenting/delete diagnostic quarantine (`canonicalMergeApplied: false`), AGPL embedding rejected |

Also accepted: ADR-009 (keyed content digests; no body-derived hashes from the browser; no raw frame retention by default). Cite the ADR at resolved seams (e.g. `// ADR-006`, `// ADR-011`).

## Code Standards

### File Organization
- **NEVER** save to root folder
- `product/src/` — Source code files
- `product/src/**/*.spec.ts` — Unit & integration test files (co-located with source)
- `docs/` — Documentation
- `docs/config/` — Configuration files

### Quality Rules
- Files < 500 lines
- No hardcoded secrets
- Input validation at boundaries
- Typed interfaces for public APIs
- TDD London School (mock-first) preferred
- Coverage ≥ 80% line, 100% security-critical

### Mandatory Frontend Design & QA Framework (Impeccable v4.13.16 — Permanent Requirement)
- All frontend development, redesign, refactoring, styling, and UI/UX tasks MUST use the **Impeccable** frontend design skill installed at `.agent/skills/impeccable/` (`v4.13.16`, `https://github.com/pbakaus/impeccable`).
- Before editing any UI surface: run `.agent/skills/impeccable/scripts/impeccable.cmd context`, read `.agent/skills/impeccable/reference/craft-floor.md` & `operate.md`, and follow persistent North Start design guidelines in `docs/design-system/IMPECCABLE-DESIGN-CONTEXT.md`.
- Apply Impeccable workflows (`critique`, `audit`, `distill`, `clarify`, `layout`, `typeset`, `adapt`, `harden`, `polish`, `shot`): remove engineering codes (`BG-xx`, raw DB enums, `O-ACTIONS HOLD`), redundant titles/explanatory notes, and nested card clutter from operator views.
- Verify rendered screenshots on populated business data at `1920`, `1440`, `1280`, and mobile `390px` viewports, plus loading/empty/error/unauthorized states and independent visual/usability review before frontend acceptance.

### Forbidden Paths (DO NOT TOUCH)
- `src/bernstein/**` (archived under `docs/_archive/skills-templates-2026-09/` — do not recreate)
- `templates/**` (archived under `docs/_archive/skills-templates-2026-09/` — do not recreate)
- `.agents/skills/**`
- `docs/canonical/**` (frozen normative)

### Commit Messages
```
<type>(<scope>): <description>
```
Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `chore`

## Security

- NEVER commit secrets, credentials, or `.env` files
- NEVER hardcode API keys
- Always validate user input at boundaries
- Use parameterized queries for SQL
- Sanitize output to prevent XSS
- Validate file paths, prevent directory traversal
- PII/token redaction in logs/telemetry

## Human Gates

| Gate | When | Scope |
|------|------|-------|
| Gate #A | Before PH2 domain state machine | RFC CE-1/CE-2 |
| Gate before PH3 | Persistence + migration review | Engineering |
| Gate before PH4 | Pancake spike verdict | Product + Engineering |
| Gate L5 | Direction decision | Continue/Narrow/Pivot/Stop |

## Agent Coordination

### When to Use Swarms
**Invoke swarm cho:** Multi-file changes (3+), new features, cross-module refactoring, API changes with tests, security changes.

**Skip swarm cho:** Single file edits, simple bugs (1-2 lines), docs updates, config changes.

### One-Writer-Per-Worktree
Chỉ một agent/người sửa file tại một thời điểm. Read-only agents có thể share.

## Testing

```bash
cd product/
npm ci && npm run typecheck && npm test && npm run build
```

- Unit tests: mỗi invariant I-01…I-12 ≥ 1 test
- Integration tests: adapter/envelope/idempotency
- Contract tests: Pancake fixtures (PH4)
- E2E tests: L0 loop (PH5, PH6)

## Links

- Docs: `docs/implementation-plan/00-README.md`
- Canonical: `docs/canonical/README.md`
- Plan: `docs/implementation-plan/05-phase-map.md`
