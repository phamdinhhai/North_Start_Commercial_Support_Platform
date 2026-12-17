import { detectPromptInjection, foldVietnameseText } from './evidence-sufficiency-gate';

const REFERENCE = /(?<![\p{L}\p{N}])(?:(?:khóa|khoa|lớp|lop|gói|goi|chương trình|chuong trinh|sản phẩm|san pham|dịch vụ|dich vu) (?:đó|do|ấy|ay)|(?:the )?that (?:course|class|offering|product|plan|package|service)(?: (?:course|class))?)(?![\p{L}\p{N}])/giu;
const OTHER_SUBJECT = /\b(?:so sanh|thay vi|con ve|chuyen sang|va|hoac|hay la|and|or|compare|versus|instead|switch to|rather than)\b/;
const VI_TOPIC = /^(?:toi|minh|em|chung toi)\s+(?:(?:dang|muon)\s+)?(?:tim hieu|quan tam den|quan tam toi|hoi ve)\s+(.+)$/;
const EN_TOPIC = /^(?:i|we)\s+(?:(?:am|are)\s+(?:looking at|interested in|considering)|(?:want to know about|would like to know about))\s+(.+)$/;

function explicitTopic(text: string): string | undefined {
  const words = text.trim().replace(/[.!?]+$/, '').split(/\s+/);
  const folded = foldVietnameseText(words.join(' '));
  const subject = folded.match(VI_TOPIC)?.[1] ?? folded.match(EN_TOPIC)?.[1];
  if (!subject || /\b(?:va|hoac|voi|do|ay|khac|and|or|versus|this|that|them|options)\b|[,;+/?]/.test(subject)) return undefined;
  const count = subject.split(' ').length;
  if (count < 2 || count > 10 || !/^[a-z0-9][a-z0-9 -]+$/.test(subject)) return undefined;
  return words.slice(-count).join(' ');
}

/**
 * Carry forward a single offering explicitly introduced by the customer.
 * Intervening customer turns can change the subject, so inspect only the
 * immediately preceding customer turn. Staff and unknown speakers cannot
 * supply the antecedent.
 */
export function resolveConversationQuestion(question: string, priorCustomerTurn: string | undefined): string | null {
  const normalized = question.normalize('NFC');
  const folded = foldVietnameseText(question);
  const references = [...normalized.matchAll(REFERENCE)];
  if (references.length === 0 || detectPromptInjection(question)) return question;
  if (references.length !== 1 || OTHER_SUBJECT.test(folded) || !priorCustomerTurn || detectPromptInjection(priorCustomerTurn)) return null;
  const entity = explicitTopic(priorCustomerTurn);
  if (!entity) return null;
  const reference = references[0];
  const index = reference.index;
  return normalized.slice(0, index) + entity + normalized.slice(index + reference[0].length);
}
