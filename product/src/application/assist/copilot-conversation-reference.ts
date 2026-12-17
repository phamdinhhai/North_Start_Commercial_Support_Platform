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
const EN_PRONOUN_BEFORE_VERB = /(?<![\p{L}\p{N}])(it)(?=\s+(?:costs?|lasts?|starts?|meets?|begins?|includes?|offers?|has|takes?|delivers?|ships?|accepts?|supports?|requires?|covers?|runs?|ends?|awards?)\b)/giu;
const EN_PRONOUN_AFTER_AUX = /(?<=\b(?:does|is|of|for|about|with)\s)(it)(?![\p{L}\p{N}])/giu;
const EN_POSSESSIVE_REFERENCE = /(?<![\p{L}\p{N}])(its)(?=\s+(?:tuition|price|cost|fee|monthly|setup|schedule|duration|warranty|delivery|trial|return|start|deadline|location|campus|support|payment|certificate|entry|cancellation)\b)/giu;

/**
 * Commercial facet-only follow-up questions that omit both an explicit entity name
 * and an explicit pronoun (zero-anaphora / ellipsis), e.g.:
 * - "What is the tuition?" / "What is the enrollment deadline?" / "When does class start?"
 * - "Lịch học thế nào?" / "Thời gian giao hàng bao lâu?" / "Dùng thử được bao lâu?"
 */
const ELLIPSIS_FACET_FOLLOWUP = /^(?:(?:what is|what are|how much is|how long is|when is|where is|do you know|can you share|could you share|please share|tell me|and what about|how about)\s+(?:the\s+)?(?:tuition|price|pricing|monthly price|setup fee|fee|cost|duration|class schedule|schedule|start date|enrollment deadline|registration deadline|deadline|location|campus|warranty|delivery time|lead time|trial period|return window|return policy|refund policy|support hours|payment methods?|entry requirements?|certificate|service area|cancellation notice)|(?:when does|where does|how long does)\s+(?:the\s+)?(?:class|course|program|delivery|shipping|trial|warranty|setup)\s+(?:start|begin|meet|last|take|run|end|hold|happen)|(?:hoc phi|gia|gia ban|phi thang|phi cai dat|phi khoi tao|thoi luong|lich hoc|ngay khai giang|khai giang|han dang ky|dia diem|co so|bao hanh|thoi gian giao hang|giao hang|dung thu|hoc thu|doi tra|hoan tien|gio ho tro|phuong thuc thanh toan|thanh toan|yeu cau dau vao|chung chi|khu vuc phuc vu|thong bao huy)\b.*)$/;

const OTHER_SUBJECT = /\b(?:so sanh|thay vi|con ve|chuyen sang|ca hai|hai (?:goi|khoa|lop|san pham|dich vu)|va|hoac|hay la|and|or|both|either|neither|compare|comparing|comparison|versus|vs|instead|switch to|rather than|between)\b/;

const AMBIGUOUS_SUBJECT_TOKENS = /\b(?:va|hoac|hay|voi|do|ay|nay|kia|khac|ca hai|and|or|versus|vs|both|either|neither|this|that|these|those|it|them|they|several|multiple|some|options|alternatives|products|courses|plans|packages|offerings|services)\b|[,;+/?]/;

const TRAILING_POLITE_PARTICLE = /^(?:a|nha|nhe|nhi|vay|please|thanks|thank)$/;
const EN_LEADING_ARTICLE = /^(?:the|a|an)$/;
const EN_TRAILING_CLASSIFIER = /^(?:course|class|plan|package|offering|product|service|program)$/;

const STAFF_FOCUS_TOPIC_PATTERNS: readonly RegExp[] = [
  /^(?:let'?s|let us|we can|we should|we'?ll)\s+(?:focus on|look at|review|check|discuss|start with|go over)\s+(.+)$/,
  /^(?:chung ta|hay)\s+(?:cung\s+)?(?:tap trung vao|xem xet|xem ky|trao doi ve)\s+(.+)$/,
];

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
  return foldVietnameseText(word)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/^["'([{\u201c]+|["')\]}\u201d,.;:!?]+$/g, '');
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

  const enPoss = [...normalized.matchAll(EN_POSSESSIVE_REFERENCE)];
  if (enPoss.length > 0) return enPoss;

  return [...normalized.matchAll(EN_PRONOUN_AFTER_AUX)];
}

function isEllipsisFacetFollowUp(normalized: string): boolean {
  if (extractExplicitTopic(normalized)) return false;
  const trimmed = normalized.trim().replace(/[.!?。！？]+$/, '').trim();
  const folded = foldVietnameseText(trimmed).replace(/\s+/g, ' ');
  if (!folded || OTHER_SUBJECT.test(folded) || folded.split(' ').length > 10) return false;
  // Do not treat a turn as ellipsis if it already contains an explicit product/level code (e.g. N4, IELTS, Pro, 6.5)
  if (/\b(?:n[1-5]|ielts|toeic|jlpt|kaiwa|hsk|crm|pos|erp|saas|pro|vip|starter|growth|enterprise|basic|standard|premium)\b|\b[a-z]+\d+|\d+\.\d+/.test(folded)) {
    return false;
  }
  return ELLIPSIS_FACET_FOLLOWUP.test(folded);
}

function extractStaffFocusedTopic(text: string): string | undefined {
  const trimmed = text.trim().replace(/[.!?。！？]+$/, '').trim();
  if (!trimmed || detectPromptInjection(trimmed)) return undefined;
  const rawWords = trimmed.split(/\s+/).filter(Boolean);
  if (rawWords.length < 3) return undefined;
  const foldedWords = rawWords.map(cleanWordForFold);
  const folded = foldedWords.join(' ');
  if (OTHER_SUBJECT.test(folded)) return undefined;
  for (const pattern of STAFF_FOCUS_TOPIC_PATTERNS) {
    const found = matchPatternWords(folded, foldedWords, rawWords, pattern);
    if (found) return found;
  }
  return undefined;
}

function resolveEntityFromPriorTurns(
  priorTurns: readonly (string | ConversationTurnInput)[],
): { entity: string | null; ambiguous: boolean } {
  let activeEntity: string | null = null;
  let ambiguous = false;
  for (const rawTurn of priorTurns) {
    const speaker = typeof rawTurn === 'string' ? 'customer' : rawTurn.speaker;
    if (speaker === 'unknown') continue;
    const trimmed = (typeof rawTurn === 'string' ? rawTurn : rawTurn.text).trim();
    if (!trimmed) continue;
    if (detectPromptInjection(trimmed)) {
      activeEntity = null;
      ambiguous = true;
      continue;
    }
    const folded = foldVietnameseText(trimmed);
    if (speaker === 'staff') {
      // Only explicit consultant narrowing prompts ("Let's focus on <Entity>") may supply a topic;
      // customer-perspective phrasing echoed by staff is ignored, and clarifying questions keep current state.
      const focused = extractStaffFocusedTopic(trimmed);
      if (focused) {
        activeEntity = focused;
        ambiguous = false;
      }
      continue;
    }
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
    // Keep the carried entity only if this intervening turn is a clean single-reference or facet-ellipsis follow-up.
    const refs = findReferenceMatches(trimmed.normalize('NFC'));
    if ((refs.length === 1 || isEllipsisFacetFollowUp(trimmed.normalize('NFC'))) && activeEntity) {
      continue;
    }
    activeEntity = null;
    ambiguous = true;
  }
  return { entity: activeEntity, ambiguous };
}

/**
 * Resolve active entity state across a full multi-turn conversation.
 * Authenticated staff topic-focusing turns may narrow an ambiguous customer inquiry,
 * while unknown speakers and injected turns are strictly ignored/blocked.
 */
export function resolveConversationState(turns: readonly ConversationTurnInput[]): ConversationReferenceState {
  const nonEmpty = turns.filter((t) => t.speaker !== 'unknown' && t.text.trim().length > 0);
  const lastCustomerIdx = [...nonEmpty].map((t) => t.speaker).lastIndexOf('customer');
  if (lastCustomerIdx < 0) {
    return Object.freeze({ activeEntity: null, ambiguous: false, resolvedQuestion: null });
  }
  const latest = nonEmpty[lastCustomerIdx].text;
  const prior = nonEmpty.slice(0, lastCustomerIdx);
  const resolved = resolveConversationQuestion(latest, prior);
  const latestEntity = extractExplicitTopic(latest);
  if (latestEntity) {
    return Object.freeze({ activeEntity: latestEntity, ambiguous: false, resolvedQuestion: resolved });
  }
  const priorState = resolveEntityFromPriorTurns(prior);
  return Object.freeze({
    activeEntity: resolved ? priorState.entity : null,
    ambiguous: priorState.ambiguous || resolved === null,
    resolvedQuestion: resolved,
  });
}

/**
 * Carry forward a single offering explicitly focused in prior conversation turns.
 * Supports a single prior customer turn string, ordered customer turn strings, or ordered typed turns.
 * Unknown speakers and prompt injections cannot supply an antecedent.
 */
export function resolveConversationQuestion(
  question: string,
  priorTurns: string | readonly (string | ConversationTurnInput)[] | undefined,
): string | null {
  const normalized = question.normalize('NFC');
  const folded = foldVietnameseText(question);
  if (detectPromptInjection(question)) return question;
  const priorList: readonly (string | ConversationTurnInput)[] = !priorTurns
    ? []
    : (typeof priorTurns === 'string' ? [priorTurns] : priorTurns).filter((t) =>
      typeof t === 'string' ? t.trim().length > 0 : t.text.trim().length > 0,
    );
  const references = findReferenceMatches(normalized);
  const ellipsis = references.length === 0 && priorList.length > 0 && isEllipsisFacetFollowUp(normalized);
  if (references.length === 0 && !ellipsis) return question;
  if ((!ellipsis && references.length !== 1) || OTHER_SUBJECT.test(folded) || priorList.length === 0) return null;

  const { entity } = resolveEntityFromPriorTurns(priorList);
  if (!entity) return null;

  if (ellipsis) {
    const cleanQ = normalized.trim().replace(/[?？]+$/, '').trim();
    return `${entity} — ${cleanQ}?`;
  }

  const reference = references[0];
  const index = reference.index;
  if (index === undefined) return null;
  const replacement = reference[0].toLowerCase() === 'its' ? `${entity}'s` : entity;
  return normalized.slice(0, index) + replacement + normalized.slice(index + reference[0].length);
}
