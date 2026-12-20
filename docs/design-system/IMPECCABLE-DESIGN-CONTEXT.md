# North Start (LosaCRM) — Persistent Impeccable Design Context & Frontend Governance

> **Mandatory Permanent Framework:** Every frontend design, redesign, refactoring, styling, or UI/UX improvement task in this repository MUST follow the **Impeccable** frontend design skill installed at `.agent/skills/impeccable/`.
> **Installed Skill Version:** `impeccable` **v4.13.16** (`Apache-2.0`, official source `https://github.com/pbakaus/impeccable` / `https://impeccable.style/`).
> **Product Truth Anchor:** `PRODUCT.md` (schema v1).

---

## 1. Installed Skill Inventory & Supported Commands

Run from repository root (`D:/AI-for-Enterprise/ns-unified-runtime-closure`):

- **Windows CLI:** `.agent/skills/impeccable/scripts/impeccable.cmd <command>`
- **POSIX CLI:** `.agent/skills/impeccable/scripts/impeccable <command>`
- **Verified Setup Command:** `impeccable.cmd context` (loads `PRODUCT.md`, detects `.impeccable/config.json`, confirms `platform: web`).
- **Supported Workflow Commands:** `init`, `document`, `extract`, `shape`, `critique`, `audit`, `distill`, `clarify`, `layout`, `typeset`, `colorize`, `bolder`, `quieter`, `adapt`, `harden`, `onboard`, `optimize`, `animate`, `delight`, `polish`, `shot`, `live`, `generate`.

---

## 2. Persistent North Start Design Context (`Operate` Mode)

1. **Surface Mode:** `Operate` (enterprise commercial SaaS workspace — precision, scanability, density, and earned familiarity comparable to HubSpot, Linear, Attio, MISA AMIS, and Base.vn).
2. **Color & Surface Architecture:**
   - Primary Navigation Shell: Deep Navy (`#0F1C36`) sidebar with crisp contrast (`>= 4.5:1`).
   - Primary Action & Focus Accent: Commercial Blue (`#2457D6`), restrained to primary CTAs, active tabs/routes, and focus indicators.
   - Semantic States (paired with icons/text, never color-only): Success (Emerald), Warning (Amber), Danger (Red), Info (Slate/Blue), Unknown (Neutral outlined).
   - Surfaces: Clean light content canvas (`#F8FAFC` / `#FFFFFF`) separated by subtle borders and spacing — **zero nested cards inside cards**, **zero decorative colored sidebars/accents**, **zero hero-metric bloat**.
3. **Typography & Data Presentation:**
   - Single cohesive sans-serif UI family with fixed `rem` hierarchy and `tabular-nums` on every financial figure, metric, count, and timestamp.
   - Primary UI language: Business Vietnamese (`lang="vi"`), centralized via `frontend/src/design-system/terminology.ts` and `frontend/src/modules/operations/business-labels.ts`.
4. **Impeccable `Distill` & `Clarify` Mandates (Zero Engineering Leakage):**
   - **FORBIDDEN in normal operator UI:** internal tracking codes (`BG-01..BG-35`, `I-01..I-12`, `O-ACTIONS HOLD`, `CE-1`), raw `snake_case` database enums (`pending_ack`, `nurture_active`, `OPEN_SERVICE_CASE_SUPPRESSES_SALES_PUSH`), raw technical jargon (`append-only`, `SoD`, `DAG`, `UUID` as primary label), repeated subtitles, and decorative badges.
   - **REQUIRED in normal operator UI:** plain Vietnamese business status labels, task-first headings, single clear primary action, actionable empty/error states, and progressive disclosure for admin/diagnostic IDs.
5. **Mandatory Verification Gate Before Frontend Acceptance:**
   - Read `.agent/skills/impeccable/reference/craft-floor.md` & `operate.md` before UI edits.
   - Verify rendered screenshots on populated commercial data across **1920, 1440, 1280, and 390px mobile**.
   - Verify loading, empty, error, disabled, unauthorized (`0` background `403`s for restricted roles), keyboard focus, and `0px` horizontal overflow.
   - Obtain independent visual & usability review and resolve all P0/P1/P2 findings.
