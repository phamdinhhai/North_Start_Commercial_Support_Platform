/**
 * Meta Lead Ads (`leadgen_forms` / `leads`) normalization helpers (§13 / W8-E).
 * Keeps Leadgen scope (`leads_retrieval`) strictly separated from Messenger (`pages_messaging`).
 */

import { createHash } from 'node:crypto';
import type { ProviderExecutionMode } from '../../ports/runtime-policy';
import type { SourceObservation } from '../../ports/source-observation';

export const META_LEAD_ADS_CONNECTOR_ID = 'meta-lead-ads-oauth';
export const META_LEAD_ADS_REQUIRED_SCOPES: readonly string[] = Object.freeze([
  'leads_retrieval',
  'pages_read_engagement',
]);
export const META_MESSENGER_EXCLUDED_SCOPE = 'pages_messaging' as const;

const MAX_UTTERANCE_LENGTH = 4096;

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export function extractSafeId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return !trimmed || trimmed.length > 200 || /[\x00-\x1f\x7f]/.test(trimmed) ? null : trimmed;
}

export function extractSafeText(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 128);
  return cleaned || fallback;
}

export function normalizeTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function deterministicMetaLeadReceiptId(pageId: string, formId: string, leadId: string): string {
  return `meta-ld-${createHash('sha256').update(`${pageId}\0${formId}\0${leadId}`, 'utf8').digest('hex').slice(0, 32)}`;
}

function extractLeadFieldData(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(raw)) return out;
  for (const item of raw.slice(0, 40)) {
    if (!isRecord(item) || typeof item.name !== 'string') continue;
    const key = item.name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 64);
    if (!key) continue;
    const vals = Array.isArray(item.values) ? item.values.filter((v): v is string => typeof v === 'string') : [];
    const joined = vals.join(', ').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 256);
    if (joined) out[key] = joined;
  }
  return out;
}

function extractLeadDisplayName(fields: Record<string, string>, leadId: string): string {
  const full = fields.full_name ?? fields.name ?? [fields.first_name, fields.last_name].filter(Boolean).join(' ').trim();
  return (full ? full.slice(0, 128) : '') || `Meta Lead ${leadId}`;
}

function formatLeadSubmissionUtterance(formName: string, fields: Record<string, string>): string {
  const summary = Object.entries(fields)
    .slice(0, 8)
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ');
  const text = summary ? `Leadgen form "${formName}": ${summary}` : `Leadgen form "${formName}" submission`;
  return text.slice(0, MAX_UTTERANCE_LENGTH);
}

export function buildMetaLeadgenObservation(params: {
  readonly pageId: string;
  readonly route: 'meta-page-api' | 'meta-page-synthetic';
  readonly executionMode: Exclude<ProviderExecutionMode, 'disabled'>;
  readonly formId: string;
  readonly formName: string;
  readonly rawLead: Record<string, unknown>;
  readonly observedAt: string;
}): { readonly observation: SourceObservation; readonly createdTime: string | null } | null {
  const leadId = extractSafeId(params.rawLead.id);
  if (!leadId) return null;
  const createdTime = normalizeTimestamp(params.rawLead.created_time);
  const fields = extractLeadFieldData(params.rawLead.field_data);
  const displayName = extractLeadDisplayName(fields, leadId);

  const observation: SourceObservation = {
    schemaVersion: 1,
    provider: 'meta-page',
    route: params.route,
    accountId: params.pageId,
    synthetic: params.executionMode !== 'live',
    sourceAuthority: params.executionMode === 'live' ? 'authorized_live_api' : 'synthetic_fixture',
    completeness: 'UNKNOWN',
    verification: 'UNVERIFIED',
    receiptId: deterministicMetaLeadReceiptId(params.pageId, params.formId, leadId),
    native: {
      system: 'meta',
      pageId: params.pageId,
      conversationId: `leadgen_form:${params.formId}`,
      messageId: `leadgen:${leadId}`,
      eventId: createdTime,
      revision: null,
    },
    observedAt: params.observedAt,
    occurredAt: createdTime,
    lifecycle: 'upsert-observed',
    displayName,
    rawPayload: {
      utterance: formatLeadSubmissionUtterance(params.formName, fields),
      speaker: 'customer',
      original: {
        connector: META_LEAD_ADS_CONNECTOR_ID,
        authStrategy: 'page-access-token',
        scopeBoundary: 'leads_retrieval',
        excludedScopes: [META_MESSENGER_EXCLUDED_SCOPE],
        objectType: 'meta_leadgen_submission',
        executionMode: params.executionMode,
        formId: params.formId,
        formName: params.formName,
        leadId,
        adId: extractSafeId(params.rawLead.ad_id),
        campaignId: extractSafeId(params.rawLead.campaign_id),
        isOrganic: params.rawLead.is_organic === true,
        fieldData: fields,
      },
    },
  };
  return { observation, createdTime };
}
