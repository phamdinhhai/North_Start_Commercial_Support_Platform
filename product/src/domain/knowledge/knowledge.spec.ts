import { describe, expect, it } from 'vitest';
import {
  chunkKnowledgeText,
  rankLexicalChunks,
  tokenizeLexical,
  uniqueQueryTerms,
  type LexicalCandidateChunk,
} from './knowledge';

const provenance = {
  sourceKind: 'synthetic_fixture' as const,
  sourceSystem: 'synthetic-kb-seed',
  sourceRef: 'fixture:doc-1',
  capturedAt: '2026-12-06T00:00:00.000Z',
};

describe('KB-01 domain — lexical tokenization, deterministic chunking, and ranking', () => {
  it('folds Vietnamese diacritics and case deterministically without external models', () => {
    expect(tokenizeLexical('Chính sách hoàn học phí khóa IELTS 7.0!')).toEqual([
      'chinh',
      'sach',
      'hoan',
      'hoc',
      'phi',
      'khoa',
      'ielts',
      '7',
      '0',
    ]);
    expect(uniqueQueryTerms('Học phí học PHÍ ielts')).toEqual(['hoc', 'phi', 'ielts']);
  });

  it('chunks long content deterministically with bounded offsets and token counts', () => {
    const paragraphA = 'Chuong trinh IELTS Intensive gom 12 tuan hoc truc tuyen va kem 1-1 moi tuan.';
    const paragraphB = 'Chinh sach hoan hoc phi ap dung trong 7 ngay dau neu hoc vien chua khai giang.';
    const content = `${paragraphA}\n\n${paragraphB}\n\n${'Chi tiet lo trinh on luyen ky nang viet va noi. '.repeat(6)}`;

    const first = chunkKnowledgeText(content, { maxChars: 140, overlapChars: 20 });
    const second = chunkKnowledgeText(content, { maxChars: 140, overlapChars: 20 });
    expect(first).toEqual(second);
    expect(first.length).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < first.length; i++) {
      expect(first[i].chunkIndex).toBe(i);
      expect(first[i].endOffset).toBeGreaterThan(first[i].startOffset);
      expect(first[i].tokenCount).toBe(first[i].normalizedTokens.length);
    }
  });

  it('ranks lexical candidates deterministically and breaks ties stably', () => {
    const candidates: LexicalCandidateChunk[] = [
      {
        documentId: '00000000-0000-4000-8000-000000000002',
        externalKey: 'kb/refund',
        title: 'Chinh sach hoan hoc phi',
        revisionId: '10000000-0000-4000-8000-000000000002',
        revisionNumber: 1,
        chunkId: '20000000-0000-4000-8000-000000000002',
        chunkIndex: 0,
        content: 'Hoc vien duoc hoan hoc phi 100% truoc ngay khai giang.',
        normalizedTokens: tokenizeLexical('Hoc vien duoc hoan hoc phi 100% truoc ngay khai giang.'),
        isSynthetic: true,
        provenance,
      },
      {
        documentId: '00000000-0000-4000-8000-000000000001',
        externalKey: 'kb/schedule',
        title: 'Lich khai giang',
        revisionId: '10000000-0000-4000-8000-000000000001',
        revisionNumber: 1,
        chunkId: '20000000-0000-4000-8000-000000000001',
        chunkIndex: 0,
        content: 'Lich khai giang khoa moi vao thu hai hang tuan.',
        normalizedTokens: tokenizeLexical('Lich khai giang khoa moi vao thu hai hang tuan.'),
        isSynthetic: true,
        provenance,
      },
    ];

    const hitsA = rankLexicalChunks('hoàn học phí', candidates, 10);
    const hitsB = rankLexicalChunks('hoan hoc phi', candidates, 10);
    expect(hitsA).toEqual(hitsB);
    expect(hitsA).toHaveLength(1);
    expect(hitsA[0].externalKey).toBe('kb/refund');
    expect(hitsA[0].matchedTerms).toEqual(['hoan', 'hoc', 'phi']);
    expect(hitsA[0].score).toBeGreaterThan(0);

    // Exact tie breaks by documentId ascending
    const tied = rankLexicalChunks('khai giang', [
      { ...candidates[0], title: 'Doc', content: 'khai giang', normalizedTokens: ['khai', 'giang'] },
      { ...candidates[1], title: 'Doc', content: 'khai giang', normalizedTokens: ['khai', 'giang'] },
    ], 10);
    expect(tied.map((h) => h.documentId)).toEqual([
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
    ]);
  });
});
