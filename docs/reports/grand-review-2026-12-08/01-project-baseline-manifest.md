# GRAND-REVIEW-01 — Project Baseline Manifest

**Baseline date:** 2026-12-08  
**Evidence class:** independently inspected / source and CI verified

## Immutable review reference

| Item | Value | Evidence |
|---|---|---|
| Candidate worktree | `D:\AI-for-Enterprise\ns-integrated-candidate` | Git worktree inspection |
| Candidate branch | `candidate/integrated-ads-j02-j01` | `git status --branch` |
| Candidate SHA | `a857e422fff33b5e224d7e8e7f37c02644dcdc54` | `git rev-parse HEAD` |
| Candidate status | clean at review start | Git inspection |
| PR | #6, candidate → main | `gh pr view 6` |
| PR state | OPEN, MERGEABLE, 0 conflicts | GitHub API |
| Latest accepted Hosted CI | run `48028051186` | GitHub API |
| Hosted CI result | 4/4 jobs SUCCESS | GitHub API |
| Backend architecture | strict checker 0 findings | local candidate run + CI |
| Frontend contracts | 49/49 pass | local candidate run + CI |
| Connector parity | 14/14 pass; 6/6 verifier tests | local candidate run |
| PostgreSQL registration | 76 suites registered | `ci-integration.mjs --check-registration` |
| Local Product runtime | not listening at review | port inspection |
| Local Keycloak/PostgreSQL | not listening at review | port inspection |
| Disk | C: ~3.8 GB free; D: ~7.8 GB free | filesystem inspection |

## Protected boundaries

- Do not modify/reset `D:\AI-for-Enterprise\North_Start_Commercial_Support_Platform` (`main` dirty).
- Do not modify `D:\AI-for-Enterprise\ns-ep-1202` (canonical/integration worktree).
- Do not edit `docs/canonical/**` during review unless a new owner-approved amendment explicitly authorizes it.
- Do not treat CI, synthetic, parity or source inspection as authorized live-provider evidence.

## Evidence limitations

- Local Product/Keycloak/PostgreSQL runtime was unavailable at baseline.
- Live provider accounts and credentials were not authorized/provisioned.
- Production cutover remains NO-GO pending staging, TLS/OIDC, secret custody, off-host DR and live acceptance evidence.
- Current CI evidence is tied to `a857e42`; later local/uncommitted changes must not be mixed into this baseline.
