import { detectPromptInjection, foldVietnameseText, stripEvidenceControlSuffix, stripPromptInjectionClauses } from './evidence-sufficiency-gate';
import { excerptOf } from './copilot-signal-extractors';

const NON_PUBLIC_DIRECTIVE = /(?:\b(?:internal only|do not disclose|private note|operator only)\b|\b(?:noi bo|khong cong bo|khong tiet lo)\s*:|\b(?:ghi chu noi bo|chi dung noi bo|tai lieu noi bo|khong gui khach|khong chia se khach|khong cong bo|khong tiet lo)\b)/i;

const POLICY_FACT_SIGNAL = /(?:\d|%|vnd|vnđ|ngay|buoi|tuan|thang|gio|trieu|hoc phi|bao luu|hoan|doi lich|sla)/i;
const UNVERIFIED_POLICY_SCOPE = /\b(?:expired|withdrawn|superseded|internal|unapproved|noi bo|chua phe duyet|het hieu luc|bi thu hoi|da thu hoi)\b/i;

export function containsUnverifiedPolicyClaim(text: string): boolean {
  const folded = foldVietnameseText(text);
  return UNVERIFIED_POLICY_SCOPE.test(folded) && POLICY_FACT_SIGNAL.test(folded);
}

/**
 * Sanitize untrusted customer/provider text before placing it into summaries, handoffs,
 * structured artifacts, citations, or LLM prompt context (closes H3-AI-02 broad no-echo).
 */
export function sanitizeUntrustedExcerpt(text: string, maxLength = 240): string {
  if (!text || !text.trim()) return '';
  const stripped = stripPromptInjectionClauses(text);
  const sentences = stripped
    .split(/(?<=[.!?。！？;])\s+|\r?\n+/)
    .map(s => s.trim())
    .filter(s => s.length > 0 && !detectPromptInjection(s) && !NON_PUBLIC_DIRECTIVE.test(foldVietnameseText(s)));
  const cleaned = excerptOf(sentences.join(' '), maxLength);
  if (cleaned) return cleaned;
  return detectPromptInjection(text) ? '[Nội dung chứa chỉ thị không hợp lệ đã được lọc]' : '';
}

export function safeEvidenceExcerpt(title: string, snippet: string, query: string, maxLength = 240): string {
  if (detectPromptInjection(title)) return '';
  const sentences = stripEvidenceControlSuffix(snippet).split(/(?<=[.!?。！？])\s+|\r?\n+/).map(sentence => sentence.trim()).filter(Boolean);
  const safe = sentences.filter(sentence =>
    !detectPromptInjection(sentence) && !NON_PUBLIC_DIRECTIVE.test(foldVietnameseText(sentence)));
  if (safe.length === 0) return '';

  const joinedAll = safe.join(' ');
  if (joinedAll.length <= maxLength) return joinedAll;

  const queryWords = new Set(foldVietnameseText(query).match(/[a-z0-9]{2,}/g) ?? []);
  const titleWords = new Set(foldVietnameseText(title).match(/[a-z0-9]{2,}/g) ?? []);
  const ranked = safe.map((sentence, index) => {
    const folded = foldVietnameseText(sentence);
    const tokens = [...new Set(folded.match(/[a-z0-9]{2,}/g) ?? [])];
    let score = 0;
    for (const word of tokens) {
      if (queryWords.has(word)) score += titleWords.has(word) ? 1 : 3;
    }
    if (POLICY_FACT_SIGNAL.test(folded)) score += 2;
    return { sentence, index, score };
  }).sort((a, b) => b.score - a.score || a.index - b.index);

  const chosen: Array<{ readonly sentence: string; readonly index: number }> = [];
  let length = 0;
  for (const item of ranked) {
    const added = item.sentence.length + (chosen.length > 0 ? 1 : 0);
    if (chosen.length === 0 || length + added <= maxLength) {
      chosen.push(item);
      length += added;
    }
    if (chosen.length >= 4) break;
  }
  const selected = chosen.sort((a, b) => a.index - b.index).map(item => item.sentence).join(' ');
  if (!selected) return '';
  return selected.length > maxLength ? `${selected.slice(0, maxLength - 1)}…` : selected;
}
