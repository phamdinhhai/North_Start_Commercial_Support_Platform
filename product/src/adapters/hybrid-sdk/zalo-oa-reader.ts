import { SdkReadError, validateSdkEndpoint } from './sdk-connectors';

// OAChannel::info and the OA success-envelope check are adapted from field-vn/zalo.
// See FIELD-VN-ZALO-LICENSE.txt for the upstream pin and notice.
const OA_INFO_PATH = '/v2.0/oa/getoa';
const MAX_RESPONSE_BYTES = 64 * 1024;
const OA_ID = /^[1-9]\d{0,31}$/u;
const FIXTURE_TOKEN = /^zalo-fixture(?:-[A-Za-z0-9_-]{1,128})?$/u;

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

function parseInfo(value: unknown, accountId: string): ZaloOaInfo {
  const envelope = record(value);
  if (!envelope || !Number.isSafeInteger(envelope.error)) throw new Error('ZALO_OA_SCHEMA_INVALID');
  if (envelope.error === -216) throw new SdkReadError('AUTH_EXPIRED', 401);
  if (envelope.error === -32) throw new SdkReadError('RATE_LIMITED', 429);
  if (envelope.error !== 0) throw new Error('ZALO_OA_PROVIDER_REJECTED');

  const data = record(envelope.data);
  if (!data || typeof data.oa_id !== 'string' || !OA_ID.test(data.oa_id)
    || typeof data.name !== 'string' || data.name.trim().length === 0
    || data.name.length > 200 || /[\x00-\x1f\x7f]/u.test(data.name)
    || (data.is_verified !== undefined && typeof data.is_verified !== 'boolean')) {
    throw new Error('ZALO_OA_SCHEMA_INVALID');
  }
  if (data.oa_id !== accountId) throw new Error('ZALO_OA_SCOPE_MISMATCH');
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

/** Reads non-member account metadata only over a fabricated, local transport. */
export class ZaloOaReadConnector {
  private readonly url: URL;
  private readonly accessToken: string;
  private readonly accountId: string;

  constructor(config: ZaloOaFixtureConfig) {
    if (typeof config.accountId !== 'string' || !OA_ID.test(config.accountId)) throw new Error('ZALO_OA_SCOPE_INVALID');
    if (typeof config.accessToken !== 'string' || !FIXTURE_TOKEN.test(config.accessToken)) {
      throw new Error('FABRICATED_FIXTURE_TOKEN_REQUIRED');
    }
    this.url = new URL(OA_INFO_PATH, validateSdkEndpoint(config.baseUrl));
    this.accessToken = config.accessToken;
    this.accountId = config.accountId;
  }

  async readInfo(): Promise<ZaloOaInfo> {
    let response: Response;
    try {
      response = await fetch(this.url, {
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
    return parseInfo(envelope, this.accountId);
  }
}
