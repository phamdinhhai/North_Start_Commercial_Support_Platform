/**
 * §11 Hybrid Vietnamese Retrieval & Offline Deterministic Semantic Ranker.
 *
 * Framework-independent application module (zero external APIs, zero infra imports):
 * 1. Strict governance pre-filter BEFORE ranking (approvalStatus, status, isSynthetic, effective window).
 * 2. Vietnamese diacritic-insensitive normalization, abbreviation/colloquial expansion, and entity/code extraction.
 * 3. Hybrid scoring fusion: BM25/TF-IDF token score + exact phrase boost + offline character/bigram/concept cosine similarity + entity alignment.
 * 4. Cross-document contradiction metadata across top ranked hits.
 */

export interface HybridRankCandidate {
  readonly documentId: string;
  readonly revisionNumber: number;
  readonly title: string;
  readonly snippet: string;
  readonly matchedTerms?: readonly string[];
  readonly score?: number;
  readonly isSynthetic?: boolean;
  readonly approvalStatus?: string;
  readonly status?: string;
  readonly effectiveFrom?: string | null;
  readonly effectiveUntil?: string | null;
}

export interface ExtractedCommercialEntities {
  readonly jlptLevels: readonly string[];
  readonly productCodes: readonly string[];
  readonly prices: readonly string[];
  readonly years: readonly string[];
  readonly percentages: readonly string[];
}

export interface HybridRankedHit<T extends HybridRankCandidate = HybridRankCandidate> {
  readonly candidate: T;
  readonly hybridScore: number;
  readonly lexicalScore: number;
  readonly semanticCosine: number;
  readonly phraseBoost: number;
  readonly entityBoost: number;
}

export interface HybridContradictionSignal {
  readonly documentIdA: string;
  readonly documentIdB: string;
  readonly domainTopic: string;
  readonly claimA: string;
  readonly claimB: string;
}

export interface HybridRankResult<T extends HybridRankCandidate = HybridRankCandidate> {
  readonly hits: readonly HybridRankedHit<T>[];
  readonly filteredOutCount: number;
  readonly contradictions: readonly HybridContradictionSignal[];
  readonly queryEntities: ExtractedCommercialEntities;
}

const COMMERCIAL_SYNONYM_MAP: ReadonlyArray<readonly [RegExp, string]> = [
  [/\btuition\b|\bhp\b/g, 'hoc phi'],
  [/\binstallment\b|\btg\b/g, 'tra gop'],
  [/\bquotation\b|\bpricing\b|\bprice\b|\bfee\b|\bbg\b/g, 'bao gia'],
  [/\bschedule\b|\btimetable\b/g, 'lich hoc'],
  [/\bkg\b/g, 'khai giang'],
  [/\bevening\b/g, 'buoi toi'],
  [/\bweekend\b/g, 'cuoi tuan'],
  [/\bbeginner\b|\bnewbie\b/g, 'mat goc'],
  [/\bplacement\s+test\b/g, 'kiem tra trinh do dau vao'],
  [/\brefund\b/g, 'hoan hoc phi'],
  [/\bdata\s+migration\b/g, 'chuyen doi du lieu'],
  [/\btraining\b/g, 'dao tao'],
  [/\bwarranty\b/g, 'bao hanh'],
  [/\bsupport\b/g, 'ho tro'],
  [/\binvoice\b|\bhddt\b/g, 'hoa don vat'],
  [/\bcontract\b|\bhd\b/g, 'hop dong'],
  [/\bsecurity\b/g, 'bao mat'],
  [/\brole[\s-]?based\b/g, 'phan quyen rbac'],
  [/\bob\b/g, 'onboarding trien khai'],
  [/\bcs\b/g, 'chinh sach'],
  [/\bbnh\b/g, 'bao nhieu'],
  [/\bdc\b/g, 'duoc'],
  [/\bko\b/g, 'khong'],
];

const STOPWORDS = new Set([
  'anh', 'ban', 'ben', 'cac', 'can', 'chi', 'cho', 'chua', 'co', 'con', 'cua', 'cung', 'da', 'dang',
  'de', 'den', 'duoc', 'em', 'gi', 'giup', 'goi', 'hay', 'hoi', 'khong', 'khi', 'la', 'ma', 'minh',
  'mot', 'muon', 'nay', 'nao', 'nen', 'nguoi', 'nhe', 'nhu', 'nhung', 'noi', 'phai', 'ra', 'sao',
  'se', 'tai', 'theo', 'thi', 'trong', 'tu', 'va', 've', 'voi', 'xin', 'the', 'and', 'for', 'are',
  'with', 'this', 'that', 'from', 'how', 'all', 'now', 'shop', 'team',
]);

const PRODUCT_DOMAIN_TOKENS = new Set([
  'jlpt', 'ielts', 'kaiwa', 'crm', 'enterprise', 'b2b', 'sla', 'rbac', 'vat', 'onboarding', 'saas', 'foundation',
]);

const CONFLICT_DOMAINS = ['hoan', 'giam', 'chiet', 'khau', 'sla', 'bao', 'luu', 'hanh'] as const;

export function foldVietnameseForHybrid(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

/** Expands common Vietnamese commercial abbreviations and vi-en synonyms for recall without changing original text. */
export function expandVietnameseCommercialQuery(raw: string): string {
  const folded = foldVietnameseForHybrid(raw);
  const expansions: string[] = [];
  for (const [re, replacement] of COMMERCIAL_SYNONYM_MAP) {
    if (re.test(folded)) {
      expansions.push(replacement);
    }
    re.lastIndex = 0;
  }
  return expansions.length > 0 ? `${raw} ${expansions.join(' ')}` : raw;
}

export function extractCommercialEntities(raw: string): ExtractedCommercialEntities {
  const folded = foldVietnameseForHybrid(raw);
  const jlptLevels = [...new Set(folded.match(/\bn[1-5]\b/g) ?? [])];
  const years = [...new Set(folded.match(/\b(?:199\d|20[0-3]\d)\b/g) ?? [])];
  const percentages = [...new Set((folded.match(/\b\d{1,3}\s*%/g) ?? []).map((m) => m.replace(/\s+/g, '')))];
  const prices = [
    ...new Set(
      [...folded.matchAll(/\b(\d{1,3}(?:[.,]\d{3})+|\d{3,})\s*(?:d|vnd|dong|k|tr|trieu)\b/g)].map((m) =>
        m[1].replace(/[.,]/g, ''),
      ),
    ),
  ];
  const tokens = folded.match(/[a-z0-9-]{2,32}/g) ?? [];
  const productCodes = [
    ...new Set(
      tokens.filter(
        (t) =>
          PRODUCT_DOMAIN_TOKENS.has(t) ||
          (/^[a-z]{2,12}-[a-z0-9-]*\d[a-z0-9-]*$/.test(t) && t.includes('-')) ||
          /^[a-z]{4,}[0-9]{4}$/.test(t),
      ),
    ),
  ];
  return Object.freeze({
    jlptLevels: Object.freeze(jlptLevels),
    productCodes: Object.freeze(productCodes),
    prices: Object.freeze(prices),
    years: Object.freeze(years),
    percentages: Object.freeze(percentages),
  });
}

function tokenizeFolded(raw: string): string[] {
  const folded = foldVietnameseForHybrid(raw);
  return (folded.match(/[a-z0-9]{2,32}/g) ?? []).filter((t) => !STOPWORDS.has(t));
}

function buildSemanticVector(raw: string): Map<string, number> {
  const expanded = foldVietnameseForHybrid(expandVietnameseCommercialQuery(raw));
  const vec = new Map<string, number>();
  const add = (feature: string, weight: number) => {
    vec.set(feature, (vec.get(feature) ?? 0) + weight);
  };

  const words = (expanded.match(/[a-z0-9]{2,32}/g) ?? []).filter((w) => !STOPWORDS.has(w));
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    add(`w:${w}`, 1.0);
    if (i < words.length - 1) {
      add(`bi:${w}_${words[i + 1]}`, 1.4);
    }
    if (w.length >= 3) {
      const padded = `^${w}$`;
      for (let c = 0; c <= padded.length - 3; c += 1) {
        add(`c3:${padded.slice(c, c + 3)}`, 0.35);
      }
      for (let c = 0; c <= padded.length - 4; c += 1) {
        add(`c4:${padded.slice(c, c + 4)}`, 0.25);
      }
    }
  }
  return vec;
}

function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const val of a.values()) normA += val * val;
  for (const val of b.values()) normB += val * val;
  if (normA === 0 || normB === 0) return 0;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  for (const [k, v] of smaller.entries()) {
    const other = larger.get(k);
    if (other !== undefined) dot += v * other;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function detectTopHitContradictions<T extends HybridRankCandidate>(
  hits: readonly HybridRankedHit<T>[],
): HybridContradictionSignal[] {
  const out: HybridContradictionSignal[] = [];
  const top = hits.slice(0, 4);
  for (let i = 0; i < top.length; i += 1) {
    for (let j = i + 1; j < top.length; j += 1) {
      const a = top[i].candidate;
      const b = top[j].candidate;
      if (a.documentId === b.documentId) continue;
      const aTitle = foldVietnameseForHybrid(a.title);
      const bTitle = foldVietnameseForHybrid(b.title);
      const topic = CONFLICT_DOMAINS.find((kw) => aTitle.includes(kw) && bTitle.includes(kw));
      if (!topic) continue;

      const aText = foldVietnameseForHybrid(`${a.title} ${a.snippet}`);
      const bText = foldVietnameseForHybrid(`${b.title} ${b.snippet}`);
      const pctA = [...new Set((aText.match(/\b\d{1,3}\s*%/g) ?? []).map((m) => m.replace(/\s+/g, '')))];
      const pctB = [...new Set((bText.match(/\b\d{1,3}\s*%/g) ?? []).map((m) => m.replace(/\s+/g, '')))];
      if (pctA.length === 1 && pctB.length === 1 && pctA[0] !== pctB[0]) {
        out.push(Object.freeze({
          documentIdA: a.documentId,
          documentIdB: b.documentId,
          domainTopic: topic,
          claimA: pctA[0],
          claimB: pctB[0],
        }));
      }
      const daysA = [...new Set((aText.match(/\b\d{1,3}\s*ngay\b/g) ?? []).map((m) => m.replace(/\s+/g, '')))];
      const daysB = [...new Set((bText.match(/\b\d{1,3}\s*ngay\b/g) ?? []).map((m) => m.replace(/\s+/g, '')))];
      if (daysA.length === 1 && daysB.length === 1 && daysA[0] !== daysB[0]) {
        out.push(Object.freeze({
          documentIdA: a.documentId,
          documentIdB: b.documentId,
          domainTopic: topic,
          claimA: daysA[0],
          claimB: daysB[0],
        }));
      }
    }
  }
  return out;
}

/**
 * Strictly pre-filters candidates by governance metadata BEFORE hybrid Vietnamese lexical + semantic ranking.
 */
export function rankHybridKnowledgeHits<T extends HybridRankCandidate>(input: {
  readonly query: string;
  readonly candidates: readonly T[];
  readonly expectedSynthetic?: boolean;
  readonly nowMs: number;
  readonly limit?: number;
}): HybridRankResult<T> {
  const queryEntities = extractCommercialEntities(input.query);
  const eligible: T[] = [];
  let filteredOutCount = 0;

  // Step 1: STRICT pre-filter BEFORE any ranking
  for (const c of input.candidates) {
    if (c.approvalStatus !== undefined && c.approvalStatus !== 'approved') {
      filteredOutCount += 1;
      continue;
    }
    if (c.status !== undefined && c.status !== 'active') {
      filteredOutCount += 1;
      continue;
    }
    if (input.expectedSynthetic !== undefined && c.isSynthetic !== undefined && c.isSynthetic !== input.expectedSynthetic) {
      filteredOutCount += 1;
      continue;
    }
    if (c.effectiveUntil && !Number.isNaN(Date.parse(c.effectiveUntil)) && Date.parse(c.effectiveUntil) <= input.nowMs) {
      filteredOutCount += 1;
      continue;
    }
    if (c.effectiveFrom && !Number.isNaN(Date.parse(c.effectiveFrom)) && Date.parse(c.effectiveFrom) > input.nowMs) {
      filteredOutCount += 1;
      continue;
    }
    eligible.push(c);
  }

  if (eligible.length === 0) {
    return Object.freeze({
      hits: Object.freeze([]),
      filteredOutCount,
      contradictions: Object.freeze([]),
      queryEntities,
    });
  }

  // Step 2: Build query representations (expanded tokens, bigrams, deterministic semantic vector)
  const expandedQuery = expandVietnameseCommercialQuery(input.query);
  const queryTokens = [...new Set(tokenizeFolded(expandedQuery))];
  const queryWordsRaw = foldVietnameseForHybrid(expandedQuery).match(/[a-z0-9]{2,32}/g) ?? [];
  const queryBigrams: string[] = [];
  for (let i = 0; i < queryWordsRaw.length - 1; i += 1) {
    if (!STOPWORDS.has(queryWordsRaw[i]) || !STOPWORDS.has(queryWordsRaw[i + 1])) {
      queryBigrams.push(`${queryWordsRaw[i]} ${queryWordsRaw[i + 1]}`);
    }
  }
  const queryVec = buildSemanticVector(input.query);

  // Compute IDF across eligible candidates for BM25-inspired lexical weighting
  const docTokensList = eligible.map((c) => {
    const titleTokens = new Set(tokenizeFolded(c.title));
    const bodyTokens = tokenizeFolded(c.snippet);
    const tf = new Map<string, number>();
    for (const t of bodyTokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    return { candidate: c, titleTokens, tf, docLen: Math.max(bodyTokens.length, 1) };
  });
  const avgDocLen = docTokensList.reduce((sum, d) => sum + d.docLen, 0) / docTokensList.length;
  const df = new Map<string, number>();
  for (const qt of queryTokens) {
    let count = 0;
    for (const d of docTokensList) {
      if ((d.tf.get(qt) ?? 0) > 0 || d.titleTokens.has(qt)) count += 1;
    }
    df.set(qt, count);
  }

  const ranked: HybridRankedHit<T>[] = docTokensList.map(({ candidate, titleTokens, tf, docLen }) => {
    const docFolded = foldVietnameseForHybrid(`${candidate.title} ${candidate.snippet}`);
    const docEntities = extractCommercialEntities(`${candidate.title} ${candidate.snippet}`);

    // BM25 lexical signal
    let bm25Raw = 0;
    const k1 = 1.2;
    const b = 0.75;
    for (const qt of queryTokens) {
      const freq = tf.get(qt) ?? 0;
      const inTitle = titleTokens.has(qt);
      if (freq === 0 && !inTitle) continue;
      const docFreq = df.get(qt) ?? 1;
      const idf = Math.log(1 + (docTokensList.length - docFreq + 0.5) / (docFreq + 0.5));
      if (freq > 0) bm25Raw += idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * docLen) / avgDocLen)));
      if (inTitle) bm25Raw += idf * 0.85;
    }
    const lexicalScore = queryTokens.length > 0 ? Math.min(1, bm25Raw / (queryTokens.length * 1.4)) : 0;

    // Offline deterministic semantic cosine similarity
    const docVec = buildSemanticVector(`${candidate.title} ${candidate.snippet}`);
    const semanticCosine = cosineSimilarity(queryVec, docVec);

    // Exact phrase match boost
    const matchedBigrams = queryBigrams.filter((bg) => docFolded.includes(bg));
    const phraseBoost = queryBigrams.length > 0 ? Math.min(0.25, (matchedBigrams.length / Math.min(queryBigrams.length, 6)) * 0.25) : 0;

    // Entity / code alignment boost (and level mismatch penalty)
    let entityBoost = 0;
    for (const code of queryEntities.productCodes) {
      if (docEntities.productCodes.includes(code)) entityBoost += 0.12;
    }
    if (queryEntities.jlptLevels.length > 0) {
      if (queryEntities.jlptLevels.some((lvl) => docEntities.jlptLevels.includes(lvl))) {
        entityBoost += 0.2;
      } else if (docEntities.jlptLevels.length > 0) {
        entityBoost -= 0.35;
      }
    }
    for (const p of queryEntities.prices) {
      if (docEntities.prices.includes(p)) entityBoost += 0.15;
    }
    for (const y of queryEntities.years) {
      if (docEntities.years.includes(y)) entityBoost += 0.1;
    }
    entityBoost = Math.max(-0.35, Math.min(0.35, entityBoost));

    const hybridScore = Number(
      Math.max(0, 0.45 * lexicalScore + 0.35 * semanticCosine + phraseBoost + entityBoost).toFixed(6),
    );
    return Object.freeze({
      candidate,
      hybridScore,
      lexicalScore: Number(lexicalScore.toFixed(6)),
      semanticCosine: Number(semanticCosine.toFixed(6)),
      phraseBoost: Number(phraseBoost.toFixed(6)),
      entityBoost: Number(entityBoost.toFixed(6)),
    });
  });

  ranked.sort((a, b) => {
    if (b.hybridScore !== a.hybridScore) return b.hybridScore - a.hybridScore;
    if (b.lexicalScore !== a.lexicalScore) return b.lexicalScore - a.lexicalScore;
    const docCmp = a.candidate.documentId.localeCompare(b.candidate.documentId);
    if (docCmp !== 0) return docCmp;
    return b.candidate.revisionNumber - a.candidate.revisionNumber;
  });

  const limited = input.limit !== undefined ? ranked.slice(0, Math.max(0, input.limit)) : ranked;
  const contradictions = detectTopHitContradictions(limited);

  return Object.freeze({
    hits: Object.freeze(limited),
    filteredOutCount,
    contradictions: Object.freeze(contradictions),
    queryEntities,
  });
}
