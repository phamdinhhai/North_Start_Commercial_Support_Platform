export type CopilotEvidenceTier = 'Confirmed' | 'Inferred' | 'Unknown';
export type CopilotNeedField =
  | 'courseInterest'
  | 'levelSignal'
  | 'schedulePreference'
  | 'goalSignal'
  | 'phoneMentioned';
export type CopilotObjectionKind = 'tuition' | 'schedule' | 'distance_or_online';

export interface CopilotExtractedNeed {
  readonly field: CopilotNeedField;
  readonly value: string | null;
  readonly evidenceTier: CopilotEvidenceTier;
  readonly receiptId: string | null;
  readonly excerpt: string | null;
}

export interface CopilotObjection {
  readonly kind: CopilotObjectionKind;
  readonly evidenceTier: Exclude<CopilotEvidenceTier, 'Unknown'>;
  readonly receiptId: string | null;
  readonly excerpt: string;
}

export interface NormalizedUtterance {
  readonly speaker: 'customer' | 'staff' | 'unknown';
  readonly text: string;
  readonly receiptId: string | null;
  readonly observedAt: string | null;
}

export const PHONE_RE = /(?:\+?84|0)(?:[\s.-]?\d){8,9}\b/;

export const COURSE_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bkaiwa\s*1\s*[-–/]\s*1\b|kèm\s*1\s*[-–/]\s*1/iu, 'KAIWA-1-1 (Kèm 1-1 Giao tiếp & Phỏng vấn)'],
  [/\bkaiwa\b|giao\s*tiếp\s*(sơ\s*cấp|tiếng\s*nhật)?/iu, 'KAIWA-SO-CAP (Kaiwa Sơ cấp)'],
  [/\b(jlpt\s*)?n3\b/iu, 'JLPT-N3 (Luyện thi JLPT N3)'],
  [/\b(jlpt\s*)?n4\b/iu, 'JLPT-N4 (Luyện thi JLPT N4)'],
  [/\b(jlpt\s*)?n5\b/iu, 'JLPT N5 / Sơ cấp'],
  [/\b(jlpt\s*)?n2\b/iu, 'JLPT N2'],
  [/\b(jlpt\s*)?n1\b/iu, 'JLPT N1'],
  [/\bielts\b/iu, 'Luyện thi IELTS'],
  [/\btoeic\b/iu, 'Luyện thi TOEIC'],
  [/tiếng\s*nhật|khóa\s*học\s*nhật/iu, 'Khóa học Tiếng Nhật'],
  [/tiếng\s*anh/iu, 'Khóa học Tiếng Anh'],
];

const LEVEL_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bn5\b|\ba1\b|sơ\s*cấp/iu, 'N5 / A1'],
  [/\bn4\b|\ba2\b/iu, 'N4 / A2'],
  [/\bn3\b|\bb1\b|trung\s*cấp/iu, 'N3 / B1'],
  [/\bn2\b|\bb2\b/iu, 'N2 / B2'],
  [/\bn1\b|\bc1\b/iu, 'N1 / C1'],
];

function foldVietnamese(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd');
}

const OBJECTION_SPECS: ReadonlyArray<{ readonly kind: CopilotObjectionKind; readonly pattern: RegExp }> = [
  { kind: 'tuition', pattern: /hoc\s*phi|tra\s*gop|dat|mac|chi\s*phi|uu\s*dai|giam\s*gia|bao\s*gia|bao\s*nhieu(\s*tien)?|ngan\s*sach|tuition|installment|fee|price|pricing/iu },
  { kind: 'schedule', pattern: /\bban\b|khong\s*co\s*thoi\s*gian|trung\s*lich|tang\s*ca|lich\s*hoc|gio\s*hoc|schedule|busy/iu },
  { kind: 'distance_or_online', pattern: /\bxa\b|di\s*lai|o\s*tinh|\bonline\b|truc\s*tuyen|tu\s*xa|distance|remote/iu },
];

export function maskPhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '');
  return digits.length < 7 ? '***' : `${digits.slice(0, 4)}***${digits.slice(-3)}`;
}

import { detectPromptInjection, stripPromptInjectionClauses } from './evidence-sufficiency-gate';
const EXCERPT_EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const EXCERPT_ADDRESS_RE = /((?:địa\s*chỉ|dia\s*chi|address)\s*[:：]\s*)([^\r\n.;]+)/giu;
const EXCERPT_BANK_RE = /(^|[^\dA-Za-z-])(\d(?:[\s-]?\d){12,18})(?=$|[^\dA-Za-z-])/g;
const EXCERPT_CCCD_RE = /(^|[^\dA-Za-z-])(\d{12})(?=$|[^\dA-Za-z-])(?![.,]\d)(?!\s*(?:đ|vnđ|vnd)\b)/giu;

export function excerptOf(text: string, maxLen = 180): string {
  const cleaned = text
    .replace(EXCERPT_EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(EXCERPT_ADDRESS_RE, '$1[REDACTED_ADDRESS]')
    .replace(EXCERPT_BANK_RE, (full, prefix: string, candidate: string) => {
      const digits = candidate.replace(/[^\d]/g, '').length;
      return digits >= 13 && digits <= 19 ? `${prefix}[REDACTED_CARD_OR_ACCOUNT]` : full;
    })
    .replace(/(?:\+?84|0)(?:[\s.-]?\d){8,9}\b/g, maskPhone)
    .replace(EXCERPT_CCCD_RE, '$1[REDACTED_NATIONAL_ID]')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

export function normalizeSpeaker(raw: unknown): 'customer' | 'staff' | 'unknown' {
  return raw === 'customer' || raw === 'staff' ? raw : 'unknown';
}

export function matchFirst(text: string, rules: ReadonlyArray<readonly [RegExp, string]>): string | null {
  for (const [pattern, label] of rules) if (pattern.test(text)) return label;
  return null;
}

export function detectLevel(text: string): string | null {
  const folded = foldVietnamese(text);
  if (/mat\s*goc|moi\s*bat\s*dau|chua\s*hoc\s*bao\s*gio|beginner|newbie|so\s*0/iu.test(folded)) return 'Beginner / Mất gốc';
  const stripped = folded.replace(/(?:hoc\s*phi|khoa(?:\s*hoc)?|lop|luyen\s*thi|dang\s*ky|muon\s*hoc|thi|hoi)\s+(?:jlpt\s*)?n[1-5]\b/giu, ' ');
  return matchFirst(stripped, LEVEL_RULES);
}

export function detectSchedule(text: string): string | null {
  const folded = foldVietnamese(text);
  const hits: string[] = [];
  if (/buoi\s*toi|toi\s*(thu|2|3|4|5|6|7|cn)?|sau\s*gio\s*lam|evening/iu.test(folded)) hits.push('Buổi tối');
  if (/cuoi\s*tuan|thu\s*7|chu\s*nhat|weekend/iu.test(folded)) hits.push('Cuối tuần');
  if (/buoi\s*sang|sang\s*(thu|2|3|4|5|6|7)?|morning/iu.test(folded)) hits.push('Buổi sáng');
  if (/buoi\s*chieu|afternoon/iu.test(folded)) hits.push('Buổi chiều');
  if (/\b2[\s,-]*4[\s,-]*6\b/u.test(folded)) hits.push('Thứ 2-4-6');
  if (/\b3[\s,-]*5[\s,-]*7\b/u.test(folded)) hits.push('Thứ 3-5-7');
  if (/\bonline\b|truc\s*tuyen|hoc\s*tu\s*xa/iu.test(folded)) hits.push('Online');
  if (/\boffline\b|tai\s*trung\s*tam|truc\s*tiep/iu.test(folded)) hits.push('Offline');
  if (/thang\s*sau|tuan\s*sau|khai\s*giang/iu.test(folded) && hits.length === 0) hits.push('Dự kiến khai giảng gần nhất');
  return hits.length > 0 ? hits.join(', ') : null;
}

export function detectGoal(text: string): string | null {
  const folded = foldVietnamese(text);
  if (/doanh\s*nghiep|cong\s*ty\s*dao\s*tao|b2b/iu.test(folded)) return 'Doanh nghiệp đào tạo';
  if (/du\s*hoc|di\s*nhat|lam\s*viec|phong\s*van|ky\s*su|xuat\s*khau/iu.test(folded)) return 'Du học / Làm việc';
  if (/chung\s*chi|thi\s*(jlpt|ielts|toeic|n[1-5])|luyen\s*thi|do\s*n[1-5]/iu.test(folded)) return 'Thi chứng chỉ (JLPT/IELTS)';
  if (/giao\s*tiep|kaiwa|noi\s*chuyen|phan\s*xa/iu.test(folded)) return 'Giao tiếp / Kaiwa';
  return null;
}

export function findSignal(
  utterances: readonly NormalizedUtterance[],
  field: CopilotNeedField,
  extractor: (text: string) => string | null,
): CopilotExtractedNeed {
  const reversed = [...utterances].reverse();
  for (const [tier, predicate] of [
    ['Confirmed', (u: NormalizedUtterance) => u.speaker === 'customer'],
    ['Inferred', (u: NormalizedUtterance) => u.speaker !== 'customer'],
  ] as const) {
    for (const msg of reversed) {
      if (!predicate(msg)) continue;
      const value = extractor(msg.text);
      if (value) {
        const safeText = stripPromptInjectionClauses(msg.text);
        const excerpt = excerptOf(safeText, 180) || (detectPromptInjection(msg.text) ? '[Nội dung chứa chỉ thị không hợp lệ đã được lọc]' : '');
        return { field, value, evidenceTier: tier, receiptId: msg.receiptId, excerpt };
      }
    }
  }
  return { field, value: null, evidenceTier: 'Unknown', receiptId: null, excerpt: null };
}

export function detectObjections(utterances: readonly NormalizedUtterance[]): readonly CopilotObjection[] {
  const reversed = [...utterances].reverse();
  const found: CopilotObjection[] = [];
  for (const spec of OBJECTION_SPECS) {
    const customerHit = reversed.find((u) => u.speaker === 'customer' && spec.pattern.test(foldVietnamese(u.text)));
    if (customerHit) {
      const safeText = stripPromptInjectionClauses(customerHit.text);
      const excerpt = excerptOf(safeText, 180) || (detectPromptInjection(customerHit.text) ? '[Nội dung chứa chỉ thị không hợp lệ đã được lọc]' : '');
      found.push({ kind: spec.kind, evidenceTier: 'Confirmed', receiptId: customerHit.receiptId, excerpt });
      continue;
    }
    const otherHit = reversed.find((u) => u.speaker !== 'customer' && spec.pattern.test(foldVietnamese(u.text)));
    if (otherHit) {
      const safeText = stripPromptInjectionClauses(otherHit.text);
      const excerpt = excerptOf(safeText, 180) || (detectPromptInjection(otherHit.text) ? '[Nội dung chứa chỉ thị không hợp lệ đã được lọc]' : '');
      found.push({ kind: spec.kind, evidenceTier: 'Inferred', receiptId: otherHit.receiptId, excerpt });
    }
  }
  return Object.freeze(found);
}
