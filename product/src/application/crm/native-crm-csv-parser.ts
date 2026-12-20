import { createHash } from 'node:crypto';
import type { CrmSourceChannel } from '../../domain/crm/crm.types';

export type CrmCsvIntakeKind = 'contact_only' | 'customer_update' | 'prospect' | 'lead';

export const CSV_SOURCE_CHANNEL_ALIASES: Readonly<Record<string, CrmSourceChannel>> = {
  pancake: 'pancake',
  meta: 'meta',
  meta_lead_ads: 'meta',
  facebook: 'meta',
  tiktok: 'tiktok',
  tiktok_lead_ads: 'tiktok',
  zalo: 'zalo',
  hotline: 'hotline',
  walk_in: 'walk_in',
  event_offline: 'walk_in',
  referral: 'walk_in',
  website: 'website',
  website_form: 'website',
  csv_import: 'csv_import',
};

const HEADER_ALIASES: Readonly<Record<string, string>> = {
  displayname: 'displayName',
  display_name: 'displayName',
  name: 'displayName',
  full_name: 'displayName',
  fullname: 'displayName',
  ho_ten: 'displayName',
  phone: 'phone',
  phone_number: 'phone',
  sdt: 'phone',
  email: 'email',
  sourcechannel: 'sourceChannel',
  source_channel: 'sourceChannel',
  channel: 'sourceChannel',
  utterance: 'utterance',
  note: 'utterance',
  notes: 'utterance',
  inquiry: 'utterance',
  targetcourse: 'targetCourse',
  target_course: 'targetCourse',
  currentlevel: 'currentLevel',
  current_level: 'currentLevel',
  learning_goal: 'learning_goal',
  preferred_schedule: 'preferred_schedule',
  expected_start_date: 'expected_start_date',
};

const KNOWN_STANDARD_KEYS = new Set([
  'displayName', 'phone', 'email', 'sourceChannel', 'utterance', 'targetCourse', 'currentLevel',
]);

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function normalizeCsvSourceChannel(raw: unknown): CrmSourceChannel | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  return CSV_SOURCE_CHANNEL_ALIASES[key] ?? null;
}

export function normalizeCsvIntakeKind(raw: unknown): CrmCsvIntakeKind {
  if (raw === 'contact_only' || raw === 'customer_update' || raw === 'prospect' || raw === 'lead') {
    return raw;
  }
  return 'lead';
}

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, escaped quotes (`""`),
 * embedded commas, and UTF-8 BOM without external dependencies (BG-03, BD-J17).
 */
export function parseCsvTextToRowObjects(
  csvText: string,
  defaultSourceChannel: CrmSourceChannel = 'csv_import',
): readonly Record<string, unknown>[] {
  const cleaned = csvText.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];

  const matrix: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      matrix.push(row);
      row = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      matrix.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) matrix.push(row);
  if (matrix.length < 2) return [];

  const rawHeaders = matrix[0];
  const headers = rawHeaders.map((h) => {
    const norm = h.trim().toLowerCase().replace(/[\s-]+/g, '_');
    return HEADER_ALIASES[norm] ?? h.trim();
  });

  const out: Record<string, unknown>[] = [];
  for (let r = 1; r < matrix.length; r += 1) {
    const cells = matrix[r];
    if (cells.every((c) => !c)) continue;
    const obj: Record<string, unknown> = {};
    const extraCustom: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c];
      const val = cells[c] ?? '';
      if (!key || val === '') continue;
      if (KNOWN_STANDARD_KEYS.has(key)) {
        obj[key] = val;
      } else {
        extraCustom[key] = val;
      }
    }
    if (!obj.sourceChannel) obj.sourceChannel = defaultSourceChannel;
    if (Object.keys(extraCustom).length > 0) obj.customFields = extraCustom;
    out.push(obj);
  }
  return out;
}
