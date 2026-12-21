import type { AuthContext } from '../../ports/auth';
import type { KnowledgeService } from '../knowledge/knowledge.service';
import type { UniversalCopilotCitation } from '../../ports/copilot-thread-store';

const ZERO_DECIMAL_CURRENCIES = new Set(['VND', 'JPY', 'KRW', 'IDR', 'CLP', 'PYG', 'UGX']);

export function formatCurrencyMinor(minor: number, currency = 'VND'): string {
  const iso = currency.trim().toUpperCase() || 'VND';
  if (ZERO_DECIMAL_CURRENCIES.has(iso)) return `${Math.round(minor).toLocaleString('vi-VN')} ${iso}`;
  return `${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${iso}`;
}

export function extractKbSearchQuery(question: string, contextText?: string | null): string {
  const combined = `${question} ${contextText ?? ''}`;
  const tokens = combined.replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter((w) => w.length >= 2);
  const prioritized = tokens.filter((t) =>
    /^(?:n[1-5]|jlpt|jlpt-n[1-5]|ielts|vip|sla|chiết|khấu|giảm|học|phí|hoàn|tiền|chính|sách|ưu|đãi|báo|giá|hậu|mãi)$/i.test(t),
  );
  if (prioritized.length > 0) return [...new Set(prioritized)].slice(0, 4).join(' ');
  return tokens.slice(0, 5).join(' ') || 'chính sách';
}

export function extractRealUtterance(fullState: unknown, currentContext: string | null | undefined): string | null {
  if (typeof currentContext === 'string' && currentContext.trim()) return currentContext.trim();
  const s = fullState as {
    handoff?: { context?: string | null };
    contextRevisions?: readonly { text?: string }[];
    envelope?: { rawPayload?: { utterance?: unknown; text?: unknown } };
    envelopes?: readonly { rawPayload?: { utterance?: unknown; text?: unknown } }[];
  } | null;
  const revText = s?.contextRevisions?.[s.contextRevisions.length - 1]?.text;
  if (typeof revText === 'string' && revText.trim()) return revText.trim();
  if (typeof s?.handoff?.context === 'string' && s.handoff.context.trim()) return s.handoff.context.trim();
  const rawObj = s?.envelope?.rawPayload ?? s?.envelopes?.[s.envelopes.length - 1]?.rawPayload;
  const raw = rawObj?.utterance ?? rawObj?.text;
  if (typeof raw === 'string' && raw.trim()) return raw.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 320);
  return null;
}

export function dedupeCitations(list: readonly UniversalCopilotCitation[]): UniversalCopilotCitation[] {
  const seen = new Set<string>();
  return list.filter((c) => (seen.has(c.sourceId) ? false : (seen.add(c.sourceId), true)));
}

export async function searchApprovedKb(
  knowledge: Pick<KnowledgeService, 'search'>,
  syntheticWorkspace: boolean | undefined,
  auth: AuthContext,
  primaryQuery: string,
  fallbackQueries: readonly string[],
) {
  const tries = [primaryQuery, ...fallbackQueries].filter(Boolean);
  for (const q of tries) {
    const res = await knowledge
      .search(auth, { query: q, limit: 3, isSynthetic: Boolean(syntheticWorkspace) })
      .catch(() => ({ hits: [] }));
    if (res.hits.length > 0) return res.hits;
  }
  return [];
}
