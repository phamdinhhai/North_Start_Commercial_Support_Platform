import { detectPromptInjection, foldVietnameseText } from './evidence-sufficiency-gate';

export interface ConversationTurnInput {
  readonly speaker: 'customer' | 'staff' | 'unknown';
  readonly text: string;
}

export interface ConversationReferenceState {
  readonly activeEntity: string | null;
  readonly ambiguous: boolean;
  readonly resolvedQuestion: string | null;
}

const DEICTIC_REFERENCE = /(?<![\p{L}\p{N}])(?:(?:khóa học|khoa hoc|khóa|khoa|lớp học|lop hoc|lớp|lop|gói dịch vụ|goi dich vu|gói|goi|chương trình|chuong trinh|sản phẩm|san pham|dịch vụ|dich vu)\s+(?:đó|do|ấy|ay|này|nay)|(?:the\s+)?(?:that|this)\s+(?:course|class|offering|product|plan|package|service|program)(?:\s+(?:course|class|plan|package|program|offering))?)(?![\p{L}\p{N}])/giu;

const VI_PRONOUN_REFERENCE = /(?<![\p{L}\p{N}])nó(?![\p{L}\p{N}])/giu;
const EN_PRONOUN_BEFORE_VERB = /(?<![\p{L}\p{N}])(it)(?=\s+(?:costs?|lasts?|starts?|meets?|begins?|includes?|offers?|has|takes?|delivers?|ships?|accepts?|supports?|requires?|covers?|runs?)\b)/giu;
const EN_PRONOUN_AFTER_AUX = /(?<=\b(?:does|is|of|for|about|with)\s)(it)(?![\p{L}\p{N}])/giu;

const OTHER_SUBJECT = /\b(?:so sanh|thay vi|con ve|chuyen sang|ca hai|hai (?:goi|khoa|lop|san pham|dich vu)|va|hoac|hay la|and|or|both|either|neither|compare|comparing|comparison|versus|vs|instead|switch to|rather than|between)\b/;

const AMBIGUOUS_SUBJECT_TOKENS = /\b(?:va|hoac|hay|voi|do|ay|nay|kia|khac|ca hai|and|or|versus|vs|both|either|neither|this|that|these|those|it|them|they|several|multiple|some|options|alternatives|products|courses|plans|packages|offerings|services)\b|[,;+/?]/;

const TRAILING_POLITE_PARTICLE = /^(?:a|nha|nhe|nhi|vay|please|thanks|thank)$/;
const EN_LEADING_ARTICLE = /^(?:the|a|an)$/;
const EN_TRAILING_CLASSIFIER = /^(?:course|class|plan|package|offering|product|service|program)$/;

const VI_PREFIX_TOPIC_PATTERNS: readonly RegExp[] = [
  /^(?:toi|minh|em|anh|chi|chung toi|ben minh|ben em)\s+(?:(?:dang|muon|can|se)\s+)?(?:tim hieu|quan tam den|quan tam toi|quan tam|xem xet|can nhac|hoi them ve|hoi ve|hoi tham ve|tham khao|dang ky)\s+(?:ve\s+)?(.+)$/,
  /^(?:cho\s+(?:minh|em|toi|anh|chi)\s+|xin\s+|nho\s+|tu van(?:\s+giup(?:\s+(?:minh|em|toi))?)?\s+)(?:hoi\s+)?(?:them\s+)?(?:ve\s+)?(.+)$/,
  /^(?:tim hieu|quan tam(?:\s+(?:den|toi))?|hoi)\s+(?:them\s+)?(?:ve\s+)?(.+)$/,
];

const VI_SUBJECT_FIRST_TOPIC = /^(.+?)\s+(?:hoc phi|gia ban|gia|chi phi|phi|thoi luong|lich hoc|khai giang|bao hanh|hoan tien|hoan hoc phi|doi tra|dung thu|hoc thu|giao hang|duoc giao|keo dai|o dau|khi nao|bao nhieu|la gi|nhu the nao|chap nhan|ho tro|co bao nhieu|co ho tro|co duoc)\b.*$/;

const EN_PREFIX_TOPIC_PATTERNS: readonly RegExp[] = [
  /^(?:i'm|i am|we're|we are)\s+(?:(?:currently|just)\s+)?(?:looking at|looking into|interested in|considering|asking about|inquiring about|enquiring about|checking on|checking|reviewing|evaluating|learning about|curious about)\s+(.+)$/,
  /^(?:i|we)\s+(?:want to|would like to|'d like to|need to)\s+(?:know|ask|learn|inquire|enquire|hear)\s+(?:more\s+)?about\s+(.+)$/,
  /^(?:i'd|we'd)\s+like to\s+(?:know|ask|learn|inquire|enquire|hear)\s+(?:more\s+)?about\s+(.+)$/,
  /^(?:can you|could you|please)?\s*(?:tell me|let me know|share details|give me info(?:rmation)?)\s+(?:more\s+)?about\s+(.+)$/,
  /^(?:i have a question|my question is|asking|inquiring|enquiring)\s+about\s+(.+)$/,
  /^(?:how much is|what is the (?:price|cost|tuition|fee|monthly price|setup fee|schedule|class schedule|duration|warranty|delivery time|trial period|return window|start date|enrollment deadline|entry requirement|location|support hours) (?:of|for)|what are the (?:support hours|payment methods) (?:of|for))\s+(.+)$/,
];

const EN_EMBEDDED_QUESTION_TOPIC = /^(?:how much does|how long does|how long is|when does|where does)\s+(.+?)\s+(?:cost|last|start|meet|begin|award|include|require|take|deliver|ship)$/;

function cleanWordForFold(word: string): string {
  return foldVietnameseText(word).replace(/^["'([{\u201c\u2018]+|["')\]}\u201d\u2019,.;:!?]+$/g, '');
}

function normalizeCandidateSpan(originalWords: readonly string[], foldedWords: readonly string[], start: number, count: number): string | undefined {
  let s = start;
  let e = start + count;
  while (s < e && EN_LEADING_ARTICLE.test(foldedWords[s])) s += 1;
  while (e - s > 2 && EN_TRAILING_CLASSIFIER.test(foldedWords[e - 1])) e -= 1;
  const subFolded = foldedWords.slice(s, e);
  if (subFolded.length < 2 || subFolded.length > 10) return undefined;
  const joined = subFolded.join(' ');
  if (AMBIGUOUS_SUBJECT_TOKENS.test(joined) || !/^[a-z0-9][a-z0-9 .-]+$/.test(joined)) return undefined;
  return originalWords.slice(s, e).map(w => w.replace(/^["'([{\u201c\u2018]+|["')\]}\u201d\u2019,.;:!?]+$/g, '')).join(' ');
}

function matchPatternWords(
  folded: string,
  foldedWords: readonly string[],
  originalWords: readonly string[],
  pattern: RegExp,
): string | undefined {
  const match = folded.match(pattern);
  const rawSubject = match?.[1]?.trim();
  if (!rawSubject) return undefined;
  const subjectWords = rawSubject.split(/\s+/).filter(Boolean);
  if (subjectWords.length === 0) return undefined;
  for (let i = 0; i <= foldedWords.length - subjectWords.length; i += 1) {
    let ok = true;
    for (let j = 0; j < subjectWords.length; j += 1) {
      if (foldedWords[i + j] !== subjectWords[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return normalizeCandidateSpan(originalWords, foldedWords, i, subjectWords.length);
  }
  return undefined;
}

/** Extract a single unambiguous offering entity explicitly introduced by a customer turn. */
export function extractExplicitTopic(text: string): string | undefined {
  const trimmed = text.trim().replace(/[.!?。！？]+$/, '').trim();
  if (!trimmed || detectPromptInjection(trimmed)) return undefined;
  const rawWords = trimmed.split(/\s+/).filter(Boolean);
  while (rawWords.length > 0 && TRAILING_POLITE_PARTICLE.test(cleanWordForFold(rawWords[rawWords.length - 1]))) {
    rawWords.pop();
  }
  if (rawWords.length < 2) return undefined;
  const foldedWords = rawWords.map(cleanWordForFold);
  const folded = foldedWords.join(' ');
  if (OTHER_SUBJECT.test(folded)) return undefined;

  for (const pattern of VI_PREFIX_TOPIC_PATTERNS) {
    const found = matchPatternWords(folded, foldedWords, rawWords, pattern);
    if (found) return found;
  }
  for (const pattern of EN_PREFIX_TOPIC_PATTERNS) {
    const found = matchPatternWords(folded, foldedWords, rawWords, pattern);
    if (found) return found;
  }
  const embeddedEn = matchPatternWords(folded, foldedWords, rawWords, EN_EMBEDDED_QUESTION_TOPIC);
  if (embeddedEn) return embeddedEn;

  const viSubjectFirst = matchPatternWords(folded, foldedWords, rawWords, VI_SUBJECT_FIRST_TOPIC);
  if (viSubjectFirst) return viSubjectFirst;

  return undefined;
}

function findReferenceMatches(normalized: string): readonly RegExpMatchArray[] {
  const deictic = [...normalized.matchAll(DEICTIC_REFERENCE)];
  if (deictic.length > 0) return deictic;

  // Fallback to unambiguous singular pronoun coreference only when the question
  // does not already introduce its own explicit offering entity.
  if (extractExplicitTopic(normalized)) return [];

  const viPronouns = [...normalized.matchAll(VI_PRONOUN_REFERENCE)];
  if (viPronouns.length > 0) return viPronouns;

  const enBefore = [...normalized.matchAll(EN_PRONOUN_BEFORE_VERB)];
  if (enBefore.length > 0) return enBefore;

  return [...normalized.matchAll(EN_PRONOUN_AFTER_AUX)];
}

function resolveEntityFromPriorCustomerTurns(priorTurns: readonly string[]): { entity: string | null; ambiguous: boolean } {
  let activeEntity: string | null = null;
  let ambiguous = false;
  for (const turn of priorTurns) {
    const trimmed = turn.trim();
    if (!trimmed) continue;
    if (detectPromptInjection(trimmed)) {
      activeEntity = null;
      ambiguous = true;
      continue;
    }
    const folded = foldVietnameseText(trimmed);
    if (OTHER_SUBJECT.test(folded)) {
      activeEntity = null;
      ambiguous = true;
      continue;
    }
    const introduced = extractExplicitTopic(trimmed);
    if (introduced) {
      activeEntity = introduced;
      ambiguous = false;
      continue;
    }
    // Keep the carried entity only if this intervening turn is a clean single-reference follow-up.
    const refs = findReferenceMatches(trimmed.normalize('NFC'));
    if (refs.length === 1 && activeEntity) {
      continue;
    }
    activeEntity = null;
    ambiguous = true;
  }
  return { entity: activeEntity, ambiguous };
}

/**
 * Resolve active entity state across a full multi-turn conversation.
 * Staff and unknown speakers cannot supply or update the customer antecedent.
 */
export function resolveConversationState(turns: readonly ConversationTurnInput[]): ConversationReferenceState {
  const customerTurns = turns.filter((t) => t.speaker === 'customer' && t.text.trim().length > 0).map((t) => t.text);
  if (customerTurns.length === 0) {
    return Object.freeze({ activeEntity: null, ambiguous: false, resolvedQuestion: null });
  }
  const latest = customerTurns[customerTurns.length - 1];
  const prior = customerTurns.slice(0, -1);
  const resolved = resolveConversationQuestion(latest, prior);
  const latestEntity = extractExplicitTopic(latest);
  if (latestEntity) {
    return Object.freeze({ activeEntity: latestEntity, ambiguous: false, resolvedQuestion: resolved });
  }
  const priorState = resolveEntityFromPriorCustomerTurns(prior);
  return Object.freeze({
    activeEntity: resolved ? priorState.entity : null,
    ambiguous: priorState.ambiguous || resolved === null,
    resolvedQuestion: resolved,
  });
}

/**
 * Carry forward a single offering explicitly introduced by the customer.
 * Supports either the immediately preceding customer turn or ordered prior customer turns.
 * Staff and unknown speakers cannot supply the antecedent.
 */
export function resolveConversationQuestion(
  question: string,
  priorCustomerTurn: string | readonly string[] | undefined,
): string | null {
  const normalized = question.normalize('NFC');
  const folded = foldVietnameseText(question);
  const references = findReferenceMatches(normalized);
  if (references.length === 0 || detectPromptInjection(question)) return question;
  if (references.length !== 1 || OTHER_SUBJECT.test(folded) || !priorCustomerTurn) return null;

  const priorList = typeof priorCustomerTurn === 'string' ? [priorCustomerTurn] : priorCustomerTurn;
  if (priorList.length === 0) return null;
  const { entity } = resolveEntityFromPriorCustomerTurns(priorList);
  if (!entity) return null;

  const reference = references[0];
  const index = reference.index;
  if (index === undefined) return null;
  return normalized.slice(0, index) + entity + normalized.slice(index + reference[0].length);
}
