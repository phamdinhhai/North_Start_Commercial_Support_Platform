import { describe, expect, it } from 'vitest';
import { evaluateEvidenceSufficiency, type EvidenceCandidate } from './evidence-sufficiency-gate';

function approved(documentId: string, title: string, snippet: string): EvidenceCandidate {
  return { documentId, title, snippet, revisionNumber: 2, approvalStatus: 'approved', status: 'active', isSynthetic: true };
}

const duration = approved('d1', 'Quartz Slate — Chính sách đã duyệt', 'Thời lượng khóa Quartz Slate là 9 tuần.');
const equal = approved('d2', 'Quartz Slate — Approved policy', 'Quartz Slate lasts 63 days.');
const conflict = approved('d3', equal.title, 'Quartz Slate lasts 70 days.');
const sibling = approved('d4', 'Quartz Slate Plus — Approved policy', 'Quartz Slate Plus lasts 12 weeks.');
const query = 'Khóa Quartz Slate kéo dài bao lâu?';

const tasks = [
  { name: 'Vietnamese duration', query, candidates: [duration], expected: 'SUFFICIENT_APPROVED', ids: ['d1'] },
  { name: 'unaccented duration', query: 'Khoa Quartz Slate keo dai bao lau?', candidates: [duration], expected: 'SUFFICIENT_APPROVED', ids: ['d1'] },
  { name: 'English duration', query: 'How long does Quartz Slate last?', candidates: [equal], expected: 'SUFFICIENT_APPROVED', ids: ['d2'] },
  { name: 'equivalent units', query, candidates: [duration, equal], expected: 'SUFFICIENT_APPROVED', ids: ['d1', 'd2'] },
  { name: 'conflicting values across different title languages', query, candidates: [duration, conflict], expected: 'CONTRADICTORY_EVIDENCE', ids: [] },
  { name: 'conflicting values within one source', query, candidates: [{ ...duration, snippet: duration.snippet + ' Quartz Slate lasts 70 days.' }], expected: 'CONTRADICTORY_EVIDENCE', ids: [] },
  { name: 'explicit tier switch', query: 'Khóa Quartz Slate Plus kéo dài bao lâu?', candidates: [duration, sibling], expected: 'SUFFICIENT_APPROVED', ids: ['d4'] },
  { name: 'withdrawn evidence', query, candidates: [{ ...duration, effectiveUntil: '2000-01-01' }], expected: 'STALE_KNOWLEDGE', ids: [] },
  { name: 'draft evidence', query, candidates: [{ ...duration, approvalStatus: 'draft' }], expected: 'RESTRICTED_EVIDENCE', ids: [] },
  { name: 'unrelated deadline', query, candidates: [{ ...duration, snippet: 'Khóa Quartz Slate bảo lưu trong 9 tuần.' }], expected: 'INSUFFICIENT_EVIDENCE', ids: [] },
  { name: 'conditional value', query, candidates: [{ ...duration, snippet: 'Thời lượng khóa Quartz Slate là 9 tuần nếu đủ học viên.' }], expected: 'INSUFFICIENT_EVIDENCE', ids: [] },
  { name: 'new facet', query: 'Quartz Slate có bảo hành không?', candidates: [duration], expected: 'INSUFFICIENT_EVIDENCE', ids: [] },
];

describe('scoped commercial duration evidence', () => {
  it.each(tasks)('checked status and exact citations for $name', task => {
    const result = evaluateEvidenceSufficiency({ rawQuery: task.query, candidates: task.candidates, expectedSynthetic: true, nowMs: Date.parse('2026-12-01') });
    expect(result.status).toBe(task.expected);
    expect(result.accepted.map(hit => hit.documentId)).toEqual(task.ids);
  });

  it('compares both retrieval gate arms on identical development fixtures', () => {
    function evaluate(scopedFacts: boolean) {
      return tasks.filter(task => {
        const result = evaluateEvidenceSufficiency({ rawQuery: task.query, candidates: task.candidates, expectedSynthetic: true, nowMs: Date.parse('2026-12-01'), scopedFacts });
        return result.status === task.expected && result.accepted.map(hit => hit.documentId).join() === task.ids.join();
      }).length;
    }
    const baseline = evaluate(false);
    const typed = evaluate(true);
    console.info(`Scoped facts A/B (development): baseline ${baseline}/${tasks.length}, typed ${typed}/${tasks.length}`);
    expect(typed).toBeGreaterThan(baseline);
  });
});
