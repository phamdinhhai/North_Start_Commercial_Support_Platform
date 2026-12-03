import { META_J02_EMAIL_FIXTURE, META_J02_FIXTURE_EMAIL, MetaLeadAdsReadError, type MetaLeadAdsObservation,
  type MetaLeadAdsScope, type MetaSubmittedContactFields } from '../../ports/meta-lead-ads-fixture';
import { withBoundedFixtureRelay } from '../hybrid-sdk/bounded-fixture-relay';
import { validateSdkEndpoint } from '../hybrid-sdk/sdk-connectors';
import { verifyMetaSignature } from '../provider-contracts/meta-signature';
import { getLead } from './vendor/activepieces-lead-request';
import { FacebookAdsApi } from 'facebook-nodejs-business-sdk';

const providerId = /^\d{1,24}$/u;
const fixtureToken = /^meta-fixture-[A-Za-z0-9_-]{1,96}$/u;
const managedToken = /^oauth-fixture-(?!refresh-)[A-Za-z0-9_-]{32,256}$/u;
const graphVersion = 'v27.0';
const maxWebhookBytes = 32 * 1024;
const maxWebhookChanges = 16;
const isoTimestamp = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/u;

function record(value: unknown, error: 'INVALID_WEBHOOK' | 'INVALID_RESPONSE'): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new MetaLeadAdsReadError(error);
  return value as Record<string, unknown>;
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && providerId.test(value);
}

function contactFields(value: unknown): Pick<MetaLeadAdsObservation, 'submittedContactFields' | 'syntheticEmailFixture'> {
  if (value === undefined) return { submittedContactFields: {} };
  if (!Array.isArray(value) || value.length > 32) throw new MetaLeadAdsReadError('INVALID_RESPONSE');
  const fields: Partial<Record<'email' | 'phone_number', 'PRESENT' | 'EMPTY'>> = {};
  let fixtureEmail = false;
  for (const item of value) {
    const row = record(item, 'INVALID_RESPONSE');
    if (row.name !== 'email' && row.name !== 'phone_number') continue;
    if (fields[row.name] !== undefined || !Array.isArray(row.values) || row.values.length > 8 ||
        row.values.some(entry => typeof entry !== 'string' || entry.length > 320)) {
      throw new MetaLeadAdsReadError('INVALID_RESPONSE');
    }
    fields[row.name] = row.values.some(entry => entry.trim().length > 0) ? 'PRESENT' : 'EMPTY';
    if (row.name === 'email') fixtureEmail = row.values.length === 1 && row.values[0] === META_J02_FIXTURE_EMAIL;
  }
  return { submittedContactFields: fields, ...(fixtureEmail ? { syntheticEmailFixture: META_J02_EMAIL_FIXTURE } : {}) };
}

function responseTimestamp(value: unknown): string {
  const day = typeof value === 'string' ? isoTimestamp.exec(value)?.[1] : undefined;
  if (!day || typeof value !== 'string') throw new MetaLeadAdsReadError('INVALID_RESPONSE');
  const timestamp = Date.parse(value);
  const dayTimestamp = Date.parse(day);
  if (!Number.isFinite(timestamp) || !Number.isFinite(dayTimestamp) ||
    new Date(dayTimestamp).toISOString().slice(0, 10) !== day) {
    throw new MetaLeadAdsReadError('INVALID_RESPONSE');
  }
  return new Date(timestamp).toISOString();
}

/** Accepts only synthetic credentials and signed, configured Page/form observations. */
export class MetaLeadAdsConnector {
  private readonly baseUrl: string;
  private readonly appSecret?: Uint8Array;
  private readonly accessToken: string;
  private readonly pageId: string;
  private readonly formId: string;
  private readonly syntheticContactFields?: true;
  private readonly api?: FacebookAdsApi;

  constructor(scope: MetaLeadAdsScope) {
    try {
      this.baseUrl = validateSdkEndpoint(scope.baseUrl);
    } catch {
      throw new MetaLeadAdsReadError('INVALID_CONFIG');
    }
    if (!validId(scope.pageId) || !validId(scope.formId) || typeof scope.accessToken !== 'string' ||
      !(scope.managedBearer ? managedToken : fixtureToken).test(scope.accessToken) ||
      (scope.syntheticContactFields === true && scope.managedBearer === true) ||
      ((!scope.managedBearer || scope.appSecret !== undefined) &&
        (!(scope.appSecret instanceof Uint8Array) || scope.appSecret.byteLength < 16 || scope.appSecret.byteLength > 128))) {
      throw new MetaLeadAdsReadError('INVALID_CONFIG');
    }
    this.appSecret = scope.appSecret && Uint8Array.from(scope.appSecret);
    this.accessToken = scope.accessToken;
    this.pageId = scope.pageId;
    this.formId = scope.formId;
    this.syntheticContactFields = scope.syntheticContactFields;
    if (!scope.managedBearer) this.api = new FacebookAdsApi(this.accessToken, 'en_US', false);
  }

  async readSignedWebhook(rawBody: Uint8Array, signature: unknown): Promise<readonly MetaLeadAdsObservation[]> {
    this.verifySignature(rawBody, signature);
    return this.readScopedLeads(this.scopedLeadIds(rawBody));
  }

  /** Validate the one-event fixture before replay lookup, without provider I/O. */
  prepareSingleLead(
    rawBody: Uint8Array,
    signature: unknown,
    expectedLeadId: string,
  ): () => Promise<MetaLeadAdsObservation> {
    this.verifySignature(rawBody, signature);
    const leadIds = this.scopedLeadIds(rawBody, true);
    if (leadIds[0] !== expectedLeadId) throw new MetaLeadAdsReadError('SCOPE_MISMATCH');
    return async () => (await this.readScopedLeads(leadIds))[0];
  }

  private verifySignature(rawBody: Uint8Array, signature: unknown): void {
    if (!this.appSecret || !verifyMetaSignature(rawBody, signature, this.appSecret, maxWebhookBytes)) {
      throw new MetaLeadAdsReadError('INVALID_SIGNATURE');
    }
  }

  /** Read the LeadgenForm leads edge through the SDK without following upstream next URLs. */
  async recoverSingleLead(leadId: string, since: number, until: number, beforePage: () => Promise<void>) {
    const result = await this.scanFormLeads(since, until, beforePage, leadId);
    return result.leads.find(lead => lead.leadId === leadId);
  }

  async discoverFormLeads(since: number, until: number, beforePage: () => Promise<void>) {
    return this.scanFormLeads(since, until, beforePage);
  }

  private async scanFormLeads(since: number, until: number, beforePage: () => Promise<void>, stopAt?: string) {
    const leads = new Map<string, MetaLeadAdsObservation>();
    const cursors = new Set<string>();
    let after: string | undefined;
    for (let page = 0; page < 3; page++) {
      await beforePage();
      const result = await this.readFormPage(since, until, after);
      for (const lead of result.leads) {
        if (stopAt && lead.leadId !== stopAt) continue;
        const previous = leads.get(lead.leadId);
        if (previous && previous.createdAt !== lead.createdAt) throw new MetaLeadAdsReadError('INVALID_RESPONSE');
        leads.set(lead.leadId, lead);
      }
      if (stopAt && leads.has(stopAt)) return { leads: [...leads.values()], exhausted: false };
      const cursor = result.next;
      if (cursor === null) return { leads: [...leads.values()], exhausted: true };
      if (cursors.has(cursor)) throw new MetaLeadAdsReadError('INVALID_RESPONSE');
      cursors.add(cursor);
      after = cursor;
    }
    return { leads: [...leads.values()], exhausted: false };
  }

  async readFormPage(since: number, until: number, after?: string, signal?: AbortSignal) {
    if (after !== undefined && !/^[A-Za-z0-9_+=/-]{1,512}$/u.test(after)) throw new MetaLeadAdsReadError('INVALID_RESPONSE');
    const query = { fields: 'id,form_id,created_time', limit: 25, ...(after ? { after } : {}) };
    let data: Record<string, unknown>;
    try {
      const value = await withBoundedFixtureRelay(this.baseUrl, async base => {
        if (this.api) return this.api.call('GET', [this.formId, 'leads'], query, {}, false, base);
        const url = new URL(graphVersion + '/' + this.formId + '/leads', base + '/');
        for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
        const response = await fetch(url, { headers: { authorization: 'Bearer ' + this.accessToken },
          redirect: 'error', signal: signal ?? AbortSignal.timeout(2500) });
        if (!response.ok) {
          await response.body?.cancel();
          throw { status: response.status };
        }
        return response.json();
      });
      data = record(value, 'INVALID_RESPONSE');
    } catch (error) {
      if (error instanceof MetaLeadAdsReadError) throw error;
      const info = error as { status?: number; response?: { status?: number } } | undefined;
      const status = info?.status ?? info?.response?.status;
      throw new MetaLeadAdsReadError(status === 401 ? 'AUTH_EXPIRED' : status === 403 ? 'FORBIDDEN'
        : status === 429 ? 'RATE_LIMITED' : 'PROVIDER_UNAVAILABLE');
    }
    if (!Array.isArray(data.data) || data.data.length > 25) throw new MetaLeadAdsReadError('INVALID_RESPONSE');
    const leads = new Map<string, MetaLeadAdsObservation>();
    for (const item of data.data) {
      const lead = record(item, 'INVALID_RESPONSE');
      if (!validId(lead.id)) throw new MetaLeadAdsReadError('INVALID_RESPONSE');
      if (lead.form_id !== this.formId || (lead.page_id !== undefined && lead.page_id !== this.pageId)) throw new MetaLeadAdsReadError('SCOPE_MISMATCH');
      const createdAt = responseTimestamp(lead.created_time);
      if (Date.parse(createdAt) < since || Date.parse(createdAt) >= until) continue;
      const prior = leads.get(lead.id);
      if (prior && prior.createdAt !== createdAt) throw new MetaLeadAdsReadError('INVALID_RESPONSE');
      leads.set(lead.id, { pageId: this.pageId, formId: this.formId, leadId: lead.id, createdAt });
    }
    const paging = data.paging === undefined ? undefined : record(data.paging, 'INVALID_RESPONSE');
    if (paging?.next === undefined) return { leads: [...leads.values()], next: null };
    const next = record(paging.cursors, 'INVALID_RESPONSE').after;
    if (typeof next !== 'string' || !/^[A-Za-z0-9_+=/-]{1,512}$/u.test(next)) throw new MetaLeadAdsReadError('INVALID_RESPONSE');
    return { leads: [...leads.values()], next };
  }

  private async readScopedLeads(leadIds: readonly string[]): Promise<readonly MetaLeadAdsObservation[]> {
    if (leadIds.length === 0) return [];
    try {
      return await withBoundedFixtureRelay(this.baseUrl, async base => {
        const observations = [];
        for (const leadId of leadIds) {
          observations.push(await this.readLead(base, leadId));
        }
        return observations;
      });
    } catch (error) {
      if (error instanceof MetaLeadAdsReadError) throw error;
      throw new MetaLeadAdsReadError('PROVIDER_UNAVAILABLE');
    }
  }

  private scopedLeadIds(rawBody: Uint8Array, single = false): string[] {
    let decoded: unknown;
    try {
      decoded = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody)) as unknown;
    } catch {
      throw new MetaLeadAdsReadError('INVALID_WEBHOOK');
    }
    const payload = record(decoded, 'INVALID_WEBHOOK');
    if (payload.object !== 'page' || !Array.isArray(payload.entry) || (single && payload.entry.length !== 1) ||
      payload.entry.length > maxWebhookChanges) {
      throw new MetaLeadAdsReadError('INVALID_WEBHOOK');
    }
    const ids = new Set<string>();
    let changeCount = 0;
    for (const rawEntry of payload.entry) {
      const entry = record(rawEntry, 'INVALID_WEBHOOK');
      if (!validId(entry.id) || !Array.isArray(entry.changes) || (single && entry.changes.length !== 1)) {
        throw new MetaLeadAdsReadError('INVALID_WEBHOOK');
      }
      changeCount += entry.changes.length;
      if (changeCount > maxWebhookChanges) throw new MetaLeadAdsReadError('INVALID_WEBHOOK');
      for (const rawChange of entry.changes) {
        const change = record(rawChange, 'INVALID_WEBHOOK');
        if (typeof change.field !== 'string') throw new MetaLeadAdsReadError('INVALID_WEBHOOK');
        if (change.field !== 'leadgen') continue;
        const value = record(change.value, 'INVALID_WEBHOOK');
        if (!validId(value.leadgen_id) || !validId(value.page_id) || !validId(value.form_id)) {
          throw new MetaLeadAdsReadError('INVALID_WEBHOOK');
        }
        if (entry.id !== this.pageId || value.page_id !== this.pageId || value.form_id !== this.formId) {
          throw new MetaLeadAdsReadError('SCOPE_MISMATCH');
        }
        ids.add(value.leadgen_id);
      }
    }
    if (single && ids.size !== 1) throw new MetaLeadAdsReadError('INVALID_WEBHOOK');
    return [...ids];
  }

  private async readLead(base: string, leadId: string): Promise<MetaLeadAdsObservation> {
    const request = getLead({ leadId, accessToken: this.accessToken, syntheticContactFields: this.syntheticContactFields });
    const url = new URL(`/${graphVersion}${request.path}`, base);
    url.search = new URLSearchParams(request.query).toString();
    const response = await fetch(url, {
      method: request.method,
      headers: request.headers,
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401) throw new MetaLeadAdsReadError('AUTH_EXPIRED');
      if (response.status === 403) throw new MetaLeadAdsReadError('FORBIDDEN');
      if (response.status === 429) throw new MetaLeadAdsReadError('RATE_LIMITED');
      throw new MetaLeadAdsReadError(response.status >= 500 ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_REJECTED');
    }
    let decoded: unknown;
    try {
      decoded = await response.json() as unknown;
    } catch {
      throw new MetaLeadAdsReadError('INVALID_RESPONSE');
    }
    const lead = record(decoded, 'INVALID_RESPONSE');
    if (lead.id !== leadId || lead.form_id !== this.formId ||
      (lead.page_id !== undefined && lead.page_id !== this.pageId)) {
      throw new MetaLeadAdsReadError('SCOPE_MISMATCH');
    }
    return { pageId: this.pageId, formId: this.formId, leadId, createdAt: responseTimestamp(lead.created_time),
      ...(this.syntheticContactFields ? contactFields(lead.field_data) : {}) };
  }
}
