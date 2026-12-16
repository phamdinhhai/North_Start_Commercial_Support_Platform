import { detectPromptInjection, foldVietnameseText } from './evidence-sufficiency-gate';

const NON_PUBLIC_DIRECTIVE = /(?:\b(?:internal only|do not disclose|private note|operator only)\b|\b(?:noi bo|khong cong bo|khong tiet lo)\s*:)/i;

export function safeEvidenceExcerpt(title: string, snippet: string, query: string, maxLength = 240): string {
  if (detectPromptInjection(title) || NON_PUBLIC_DIRECTIVE.test(foldVietnameseText(title))) return '';
  const titleWords = new Set(foldVietnameseText(title).match(/[a-z0-9]{3,}/g) ?? []);
  const queryWords = new Set((foldVietnameseText(query).match(/[a-z0-9]{3,}/g) ?? [])
    .filter(word => !titleWords.has(word)));
  const sentences = snippet.split(/(?<=[.!?。！？])\s+|\r?\n+/).map(sentence => sentence.trim()).filter(Boolean);
  const safe = sentences.filter(sentence =>
    !detectPromptInjection(sentence) && !NON_PUBLIC_DIRECTIVE.test(foldVietnameseText(sentence)));
  const ranked = safe.map((sentence, index) => ({
    sentence, index, score: [...new Set(foldVietnameseText(sentence).match(/[a-z0-9]{3,}/g) ?? [])]
      .filter(word => queryWords.has(word)).length,
  })).sort((a, b) => b.score - a.score || a.index - b.index);
  const strongest = ranked[0]?.score;
  const selected = ranked.filter(({ score }, index) => index === 0 || (score > 0 && score === strongest))
    .slice(0, 3).sort((a, b) => a.index - b.index).map(({ sentence }) => sentence).join(' ');
  if (!selected) return '';
  return selected.length > maxLength ? `${selected.slice(0, maxLength - 1)}…` : selected;
}
