import { SdkReadError, validateSdkEndpoint } from './sdk-connectors';

// OAChannel::info and the OA success-envelope check are adapted from field-vn/zalo.
// See FIELD-VN-ZALO-LICENSE.txt for the upstream pin and notice.
const OA_INFO_PATH = '/v2.0/oa/getoa';
// Request paths and JSON data shapes from field-vn/zalo UserResource::profile/followers.
const OA_PROFILE_PATH = '/v3.0/oa/user/detail';
const OA_FOLLOWERS_PATH = '/v3.0/oa/user/getlist';
const MAX_RESPONSE_BYTES = 64 * 1024;
const OA_ID = /^[1-9]\d{0,31}$/u;
const FIXTURE_TOKEN = /^zalo-fixture(?:-[A-Za-z0-9_-]{1,128})?$/u;

/** Constructs the donor's customer-service payload for a fabricated draft. */
export function zaloOaSyntheticReplyRequest(userId: string, text: string, env: NodeJS.ProcessEnv) {
  if (env.DEPLOYMENT_MODE !== 'test' || env.NODE_ENV !== 'test' || env.ZALO_OA_REPLY_FIXTURE_ENABLED !== 'true' ||
      /^(prod|production|pilot)$/iu.test((env.APP_MODE ?? '').trim()) ||
      typeof userId !== 'string' || !OA_ID.test(userId) || typeof text !== 'string' ||
      !/^fixture-[\w -]{1,200}$/u.test(text)) throw new Error('ZALO_OA_REPLY_FIXTURE_UNAVAILABLE');
  return { method: 'POST', path: '/v3.0/oa/message/cs',
    body: { recipient: { user_id: userId }, message: { text } } } as const;
}

export interface ZaloOaFixtureConfig {
  readonly baseUrl: string;
  readonly accessToken: string;
  readonly accountId: string;
}

export interface ZaloOaInfo {
  readonly accountId: string;
  readonly name: string;
  readonly isVerified: boolean | null;
  readonly completeness: 'UNKNOWN';
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function scopedData(value: unknown, accountId: string) {
  const envelope = record(value);
  if (!envelope || !Number.isSafeInteger(envelope.error)) throw new Error('ZALO_OA_SCHEMA_INVALID');
  if (envelope.error === -216) throw new SdkReadError('AUTH_EXPIRED', 401);
  if (envelope.error === -32) throw new SdkReadError('RATE_LIMITED', 429);
  if (envelope.error !== 0) throw new Error('ZALO_OA_PROVIDER_REJECTED');

  const data = record(envelope.data);
  if (!data || typeof data.oa_id !== 'string' || !OA_ID.test(data.oa_id)) throw new Error('ZALO_OA_SCHEMA_INVALID');
  if (data.oa_id !== accountId) throw new Error('ZALO_OA_SCOPE_MISMATCH');
  return data;
}

function parseInfo(data: Record<string, unknown>, accountId: string): ZaloOaInfo {
  if (typeof data.name !== 'string' || data.name.trim().length === 0
    || data.name.length > 200 || /[\x00-\x1f\x7f]/u.test(data.name)
    || (data.is_verified !== undefined && typeof data.is_verified !== 'boolean')) {
    throw new Error('ZALO_OA_SCHEMA_INVALID');
  }
  return { accountId, name: data.name, isVerified: typeof data.is_verified === 'boolean' ? data.is_verified : null, completeness: 'UNKNOWN' };
}

async function readBoundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error('ZALO_OA_SCHEMA_INVALID');
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_RESPONSE_BYTES) throw new Error('ZALO_OA_RESPONSE_TOO_LARGE');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('ZALO_OA_SCHEMA_INVALID');
  }
}

/** Narrow account and member observations over a fabricated, local transport. */
export class ZaloOaReadConnector {
  private readonly url: URL;
  private readonly accessToken: string;
  private readonly accountId: string;

  constructor(config: ZaloOaFixtureConfig) {
    if (typeof config.accountId !== 'string' || !OA_ID.test(config.accountId)) throw new Error('ZALO_OA_SCOPE_INVALID');
    if (typeof config.accessToken !== 'string' || !FIXTURE_TOKEN.test(config.accessToken)) {
      throw new Error('FABRICATED_FIXTURE_TOKEN_REQUIRED');
    }
    this.url = new URL(validateSdkEndpoint(config.baseUrl));
    this.accessToken = config.accessToken;
    this.accountId = config.accountId;
  }

  async readInfo(): Promise<ZaloOaInfo> {
    return parseInfo(await this.request(OA_INFO_PATH), this.accountId);
  }

  async readProfile(userId: string) {
    if (!OA_ID.test(userId)) throw new Error('ZALO_OA_SCOPE_INVALID');
    const data = await this.request(OA_PROFILE_PATH, { user_id: userId });
    if (data.user_id !== userId) throw new Error('ZALO_OA_SCOPE_MISMATCH');
    return { observed: true, completeness: 'UNKNOWN' } as const;
  }

  async readFollowerPage(offset: number, count: number) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10_000 ||
        !Number.isSafeInteger(count) || count < 1 || count > 50) throw new Error('ZALO_OA_SCOPE_INVALID');
    const data = await this.request(OA_FOLLOWERS_PATH, { offset, count });
    if (!Array.isArray(data.users) || data.users.length > count || data.users.some(user => {
      const id = record(user)?.user_id;
      return typeof id !== 'string' || !OA_ID.test(id);
    })) throw new Error('ZALO_OA_SCHEMA_INVALID');
    return { observedCount: data.users.length, completeness: 'UNKNOWN' } as const;
  }

  private async request(path: string, data?: Record<string, string | number>) {
    const url = new URL(path, this.url);
    if (data) url.searchParams.set('data', JSON.stringify(data));
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { access_token: this.accessToken, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(2500),
      });
    } catch {
      throw new SdkReadError('PROVIDER_UNAVAILABLE', null);
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const { status } = response;
      throw new SdkReadError(status === 401 ? 'AUTH_EXPIRED' : status === 403 ? 'FORBIDDEN'
        : status === 429 ? 'RATE_LIMITED' : 'PROVIDER_UNAVAILABLE', status);
    }
    let envelope: unknown;
    try {
      envelope = await readBoundedJson(response);
    } catch (error) {
      if (error instanceof Error && ['ZALO_OA_SCHEMA_INVALID', 'ZALO_OA_RESPONSE_TOO_LARGE'].includes(error.message)) throw error;
      throw new SdkReadError('PROVIDER_UNAVAILABLE', null);
    }
    return scopedData(envelope, this.accountId);
  }
}
