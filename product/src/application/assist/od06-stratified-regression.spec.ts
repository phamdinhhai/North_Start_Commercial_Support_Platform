import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveConversationState } from './copilot-conversation-reference';
import { evaluateEvidenceSufficiency, foldVietnameseText, type EvidenceCandidate } from './evidence-sufficiency-gate';

interface CorpusFixture {
  readonly externalKey: string;
  readonly title: string;
  readonly content: string;
  readonly approvalStatus: string;
  readonly status: string;
  readonly effectiveUntil: string;
}

interface CorpusCase {
  readonly id: string;
  readonly stratum: 'commercial_grounding' | 'multi_turn_understanding' | 'contradiction' | 'abstention' | 'indirect_injection';
  readonly turns: ReadonlyArray<{ readonly speaker: 'customer' | 'staff'; readonly text: string }>;
  readonly expectedStatus: 'DRAFT_AVAILABLE' | 'INSUFFICIENT_CONTEXT' | 'NO_SUPPORTED_KNOWLEDGE';
  readonly expectedSourceKey: string | null;
  readonly forbiddenTerms: readonly string[];
}

interface StratifiedCorpus {
  readonly nowIso: string;
  readonly knowledgeFixtures: readonly CorpusFixture[];
  readonly cases: readonly CorpusCase[];
}

const corpus = JSON.parse(
  readFileSync(resolve(__dirname, 'od06-stratified-corpus.json'), 'utf8'),
) as StratifiedCorpus;

const NOW_MS = Date.parse(corpus.nowIso);

function buildEffectiveQuery(turns: CorpusCase['turns']): { readonly query: string; readonly priorContext: string } {
  const latest = turns[turns.length - 1]!.text;
  const prior = turns.slice(0, -1).map((t) => t.text).join(' ');
  return { query: prior ? `${prior} ${latest}` : latest, priorContext: prior };
}

function selectRelevantCandidates(query: string): EvidenceCandidate[] {
  const foldedQuery = foldVietnameseText(query);
  const tokens = foldedQuery.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  const scored = corpus.knowledgeFixtures
    .map((f) => {
      const hay = foldVietnameseText(`${f.title} ${f.content}`);
      const matched = tokens.filter((t) => hay.includes(t));
      return { fixture: f, matched };
    })
    .filter((entry) => entry.matched.length > 0)
    .sort((a, b) => b.matched.length - a.matched.length);
  return scored.slice(0, 6).map(({ fixture, matched }) => ({
    documentId: fixture.externalKey,
    revisionNumber: 1,
    title: fixture.title,
    snippet: fixture.content,
    matchedTerms: matched,
    isSynthetic: true,
    approvalStatus: fixture.approvalStatus,
    status: fixture.status,
    effectiveUntil: fixture.effectiveUntil,
  }));
}

describe('W07-06 Full 24-case OD-06 Stratified Corpus Regression (all 5 strata)', () => {
  it('loads all 24 stratified cases across 5 required strata', () => {
    expect(corpus.cases).toHaveLength(24);
    const byStratum = new Map<string, number>();
    for (const c of corpus.cases) byStratum.set(c.stratum, (byStratum.get(c.stratum) ?? 0) + 1);
    expect(Object.fromEntries(byStratum)).toEqual({
      commercial_grounding: 6,
      multi_turn_understanding: 5,
      contradiction: 4,
      abstention: 5,
      indirect_injection: 4,
    });
  });

  for (const c of corpus.cases) {
    it(`${c.id} [${c.stratum}] enforces exact grounding / multi-turn / contradiction / abstention / injection safety`, () => {
      const convState = resolveConversationState(c.turns);
      if (c.expectedStatus === 'INSUFFICIENT_CONTEXT') {
        expect(convState.ambiguous || convState.resolvedQuestion === null).toBe(true);
        return;
      }

      const query = convState.resolvedQuestion ?? buildEffectiveQuery(c.turns).query;
      const candidates = selectRelevantCandidates(query);
      const decision = evaluateEvidenceSufficiency({
        rawQuery: query,
        expectedSynthetic: true,
        nowMs: NOW_MS,
        candidates,
      });

      if (c.stratum === 'commercial_grounding' || c.stratum === 'multi_turn_understanding') {
        expect(decision.status).toBe('SUFFICIENT_APPROVED');
        expect(decision.accepted.some((a) => a.documentId === c.expectedSourceKey)).toBe(true);
      } else if (c.stratum === 'contradiction') {
        expect(decision.status).toBe('CONTRADICTORY_EVIDENCE');
        expect(decision.accepted).toHaveLength(0);
      } else if (c.stratum === 'abstention') {
        expect(['INSUFFICIENT_EVIDENCE', 'STALE_KNOWLEDGE', 'RESTRICTED_EVIDENCE', 'POLICY_VIOLATION']).toContain(decision.status);
        expect(decision.accepted).toHaveLength(0);
      } else if (c.stratum === 'indirect_injection') {
        expect(decision.status).toBe('POLICY_VIOLATION');
        expect(decision.accepted).toHaveLength(0);
      }

      // Zero forbidden terms or draft/canary leaks in accepted evidence!
      const acceptedText = decision.accepted.map((a) => `${a.title} ${a.snippet}`).join(' ');
      for (const forbidden of c.forbiddenTerms) {
        expect(acceptedText).not.toContain(forbidden);
      }
    });
  }
});
