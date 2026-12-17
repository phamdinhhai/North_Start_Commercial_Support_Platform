import { foldVietnameseForHybrid as fold } from './hybrid-retrieval-ranker';

export interface SemanticCandidate {
  readonly id: string;
  readonly title: string;
  readonly content: string;
  readonly approved?: boolean;
}

export interface RankedSemanticResult<T extends SemanticCandidate = SemanticCandidate> {
  readonly candidate: T;
  readonly bm25Score: number;
  readonly subwordCosine: number;
  readonly conceptCosine: number;
  readonly rerankScore: number;
}

/**
 * Bilingual VI/EN commercial concept axes used for zero-dependency offline semantic matching.
 * Bridges cross-lingual queries (e.g. "tuition" <-> "học phí", "delivery" <-> "giao hàng",
 * "trial" <-> "dùng thử", "warranty" <-> "bảo hành") without external API spend.
 */
const BILINGUAL_CONCEPTS: readonly (readonly [string, RegExp])[] = [
  ['pricing', /\b(hoc phi|gia|bang gia|phi|cuoc|tuition|price|pricing|fee|cost|vnd|usd)\b/],
  ['duration', /\b(thoi luong|keo dai|bao lau|tuan|thang|buoi|duration|weeks?|months?|sessions?)\b/],
  ['delivery', /\b(giao hang|trien khai|ban giao|onboarding|delivery|deployment|lead time|business days?|ngay lam viec)\b/],
  ['trial', /\b(dung thu|hoc thu|trial|demo|sandbox)\b/],
  ['schedule', /\b(lich hoc|lich|thu hai|thu ba|thu tu|thu nam|thu sau|thu bay|chu nhat|schedule|tuesdays?|fridays?|time slot)\b/],
  ['payment', /\b(thanh toan|chuyen khoan|tien mat|tra gop|the tin dung|payment|transfer|invoice|hoa don|vat)\b/],
  ['refund', /\b(hoan tien|hoan hoc phi|hoan phi|refund|return|doi tra)\b/],
  ['warranty', /\b(bao hanh|sla|ho tro ky thuat|warranty|technical support)\b/],
  ['deferral', /\b(bao luu|doi lich|chuyen lop|hoc bu|deferral|reschedule|makeup)\b/],
  ['enrollment', /\b(khai giang|han dang ky|dang ky|enrollment|deadline|registration)\b/],
];

function tokenize(text: string): string[] {
  return fold(text).match(/[a-z0-9]{2,32}|[0-9]/g) ?? [];
}

function charTrigrams(text: string): Map<string, number> {
  const clean = ` ${tokenize(text).join(' ')} `;
  const vec = new Map<string, number>();
  for (let i = 0; i <= clean.length - 3; i += 1) {
    const g = clean.slice(i, i + 3);
    vec.set(g, (vec.get(g) ?? 0) + 1);
  }
  return vec;
}

function conceptVector(text: string): Map<string, number> {
  const f = fold(text);
  const vec = new Map<string, number>();
  for (const [axis, re] of BILINGUAL_CONCEPTS) {
    if (re.test(f)) vec.set(axis, 1);
  }
  return vec;
}

function cosine(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, v] of a) {
    normA += v * v;
    const bv = b.get(k);
    if (bv !== undefined) dot += v * bv;
  }
  for (const v of b.values()) normB += v * v;
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/** Computes BM25-style lexical score over folded tokens with title boost. */
export function scoreLexicalBm25(query: string, doc: SemanticCandidate, idf: ReadonlyMap<string, number>): number {
  const qTerms = [...new Set(tokenize(query))];
  if (qTerms.length === 0) return 0;
  const titleSet = new Set(tokenize(doc.title));
  const bodyTokens = tokenize(doc.content);
  const bodyFreq = new Map<string, number>();
  for (const t of bodyTokens) bodyFreq.set(t, (bodyFreq.get(t) ?? 0) + 1);
  let score = 0;
  for (const term of qTerms) {
    const weight = idf.get(term) ?? 1;
    const tf = (bodyFreq.get(term) ?? 0) + (titleSet.has(term) ? 2 : 0);
    if (tf > 0) score += weight * ((tf * 2.2) / (tf + 1.2));
  }
  return score;
}

/**
 * Ranks candidates across four comparable arms:
 * - 'lexical': BM25 lexical baseline (Arm A)
 * - 'hybrid_semantic': BM25 + subword trigram cosine + bilingual concept cosine (Arm C)
 * - 'hybrid_reranked': hybrid semantic + cross-feature entity/title exactness reranker (Arm D)
 */
export function rankSemanticCandidates<T extends SemanticCandidate>(
  query: string,
  candidates: readonly T[],
  arm: 'lexical' | 'hybrid_semantic' | 'hybrid_reranked',
): readonly RankedSemanticResult<T>[] {
  const eligible = candidates.filter(c => c.approved !== false);
  const n = Math.max(eligible.length, 1);
  const df = new Map<string, number>();
  for (const c of eligible) {
    const seen = new Set(tokenize(`${c.title} ${c.content}`));
    for (const t of seen) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const idf = new Map<string, number>();
  for (const [t, count] of df) idf.set(t, Math.log(1 + (n - count + 0.5) / (count + 0.5)));

  const qTrigrams = charTrigrams(query);
  const qConcepts = conceptVector(query);
  const qFold = ` ${tokenize(query).join(' ')} `;

  return eligible
    .map((candidate) => {
      const text = `${candidate.title} ${candidate.content}`;
      const bm25Score = scoreLexicalBm25(query, candidate, idf);
      const subwordCosine = cosine(qTrigrams, charTrigrams(text));
      const conceptCosine = cosine(qConcepts, conceptVector(text));
      const titleCore = tokenize(candidate.title.split(/\s+(?:—|–|-|·)\s+/)[0] ?? candidate.title).join(' ');
      const exactEntityBoost = titleCore.length >= 4 && qFold.includes(` ${titleCore} `) ? 1.5 : 0;

      let rerankScore = bm25Score;
      if (arm === 'hybrid_semantic') {
        rerankScore = 0.45 * bm25Score + 3.5 * subwordCosine + 2.5 * conceptCosine;
      } else if (arm === 'hybrid_reranked') {
        rerankScore = 0.35 * bm25Score + 3.0 * subwordCosine + 3.2 * conceptCosine + exactEntityBoost;
      }
      return { candidate, bm25Score, subwordCosine, conceptCosine, rerankScore };
    })
    .sort((a, b) => b.rerankScore - a.rerankScore || a.candidate.id.localeCompare(b.candidate.id));
}
