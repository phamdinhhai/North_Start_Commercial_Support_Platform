import type {
  PancakeOutboundSendRequest,
  PancakeOutboundSendResponse,
  PancakeOutboundSenderPort,
} from '../../ports/human-outbound-reply';

export interface PancakeOutboundHttpResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text?(): Promise<string>;
}

export type PancakeOutboundHttpFetcher = (
  url: string,
  init: {
    readonly method: 'POST';
    readonly headers: Record<string, string>;
    readonly body: string;
    readonly redirect: 'error';
    readonly signal?: AbortSignal;
  },
) => Promise<PancakeOutboundHttpResponse>;

export interface PancakeOutboundSenderOptions {
  readonly fetcher?: PancakeOutboundHttpFetcher;
  readonly allowLoopbackForTest?: boolean;
  readonly defaultTimeoutMs?: number;
}

const ALLOWED_LIVE_HOSTS = new Set(['pages.fm', 'pancake.vn']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);
const DEFAULT_TIMEOUT_MS = 10_000;

function isAccountJwt(token: string): boolean {
  const parts = token.split('.');
  return parts.length === 3 && token.length >= 32 && parts.every((part) => /^[A-Za-z0-9_-]+$/u.test(part));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function redactToken(text: string, token: string): string {
  if (!text) return '';
  let clean = text.replace(/([?&](?:page_access_token|access_token)=)[^&\s]+/giu, '$1[REDACTED]');
  if (token && token.length >= 6) {
    clean = clean.split(token).join('[REDACTED]');
    clean = clean.split(encodeURIComponent(token)).join('[REDACTED]');
  }
  return clean.slice(0, 240);
}

function assertAllowedBaseUrl(rawBaseUrl: string, allowLoopbackForTest: boolean): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl);
  } catch {
    throw new Error('INVALID_PANCAKE_BASE_URL');
  }
  if (parsed.username || parsed.password) {
    throw new Error('INVALID_PANCAKE_BASE_URL');
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'https:' && ALLOWED_LIVE_HOSTS.has(host) && (parsed.port === '' || parsed.port === '443')) {
    return parsed;
  }
  if (allowLoopbackForTest && parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(host)) {
    return parsed;
  }
  throw new Error('DISALLOWED_PANCAKE_BASE_URL');
}

function extractProviderMessageId(body: unknown): string | null {
  if (!isRecord(body)) return null;
  const candidates: unknown[] = [
    isRecord(body.message) ? body.message.id : undefined,
    isRecord(body.data) ? body.data.id : undefined,
    isRecord(body.data) && isRecord(body.data.message) ? body.data.message.id : undefined,
    body.message_id,
    body.id,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0 && candidate.trim().length <= 256) {
      return candidate.trim();
    }
    if (typeof candidate === 'number' && Number.isSafeInteger(candidate)) {
      return String(candidate);
    }
  }
  return null;
}

function extractProviderErrorMessage(body: unknown, token: string, fallback: string): string {
  if (isRecord(body)) {
    const raw =
      typeof body.message === 'string'
        ? body.message
        : typeof body.error === 'string'
          ? body.error
          : isRecord(body.error) && typeof body.error.message === 'string'
            ? body.error.message
            : null;
    if (raw && raw.trim().length > 0) {
      return redactToken(raw.trim(), token);
    }
  }
  return redactToken(fallback, token);
}

const defaultFetcher: PancakeOutboundHttpFetcher = (url, init) => fetch(url, init);

/** True only when the provider refused the credential itself (pre-delivery), never for content/window errors. */
function isTokenRejection(res: PancakeOutboundSendResponse): boolean {
  if (res.outcome !== 'FAILED') return false;
  if (res.errorCode === 'PROVIDER_AUTH_REJECTED') return true;
  return /(invalid|renewed|expired).{0,40}(access_)?token|access_token/iu.test(res.errorMessage);
}

/**
 * Bounded HTTPS adapter for Pancake Human Outbound Reply (`reply_inbox`).
 *
 * Safety guarantees:
 * - Strict host allowlist (`https://pages.fm`, `https://pancake.vn`; loopback ONLY when `allowLoopbackForTest: true`).
 * - Disables HTTP redirects (`redirect: 'error'`) and bounds latency via AbortController.
 * - Never auto-retries any POST request; network/timeout/5xx/429 return `AMBIGUOUS` so callers
 *   record uncertain delivery state and never duplicate customer messages.
 * - Never exposes `page_access_token` or `access_token` in returned errors.
 */
export class PancakeOutboundSenderAdapter implements PancakeOutboundSenderPort {
  private readonly fetcher: PancakeOutboundHttpFetcher;
  private readonly allowLoopbackForTest: boolean;
  private readonly defaultTimeoutMs: number;

  constructor(options: PancakeOutboundSenderOptions = {}) {
    this.fetcher = options.fetcher ?? defaultFetcher;
    this.allowLoopbackForTest = options.allowLoopbackForTest === true;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /**
   * Pancake's public API accepts both Page tokens and the account token (JWT) as `page_access_token`,
   * while the internal `/api/v1` + `access_token` route rejects a renewed/foreign JWT. So the documented public
   * route is always tried first; the account-JWT route is only tried when the provider explicitly rejected the
   * token itself (nothing was delivered), so fallback can never duplicate a customer message.
   */
  async sendReply(request: PancakeOutboundSendRequest): Promise<PancakeOutboundSendResponse> {
    const baseUrl = assertAllowedBaseUrl(request.baseUrl, this.allowLoopbackForTest);
    const first = await this.attempt(request, baseUrl, 'page-token-v1');
    if (!isAccountJwt(request.accessToken) || !isTokenRejection(first)) return first;
    const second = await this.attempt(request, baseUrl, 'account-jwt');
    return isTokenRejection(second) ? first : second;
  }

  private async attempt(
    request: PancakeOutboundSendRequest,
    baseUrl: URL,
    strategy: 'page-token-v1' | 'account-jwt',
  ): Promise<PancakeOutboundSendResponse> {

    const encodedPageId = encodeURIComponent(request.pageId);
    const encodedConversationId = encodeURIComponent(request.conversationId);
    const endpointPath =
      strategy === 'account-jwt'
        ? `/api/v1/pages/${encodedPageId}/conversations/${encodedConversationId}/messages`
        : `/api/public_api/v1/pages/${encodedPageId}/conversations/${encodedConversationId}/messages`;

    const url = new URL(endpointPath, baseUrl);
    url.searchParams.set(strategy === 'account-jwt' ? 'access_token' : 'page_access_token', request.accessToken);

    const payload: Record<string, string> = {
      action: 'reply_inbox',
      message: request.messageText,
    };
    if (request.replyToMessageId && request.replyToMessageId.trim().length > 0) {
      payload.replied_message_id = request.replyToMessageId.trim();
    }

    const controller = new AbortController();
    const timeoutMs = Math.max(500, Math.min(30_000, Math.trunc(request.timeoutMs ?? this.defaultTimeoutMs)));
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: PancakeOutboundHttpResponse;
    try {
      response = await this.fetcher(url.toString(), {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: controller.signal,
      });
    } catch (error: unknown) {
      const isAbort = error instanceof Error && error.name === 'AbortError';
      return {
        outcome: 'AMBIGUOUS',
        httpStatus: null,
        errorCode: isAbort ? 'PROVIDER_TIMEOUT' : 'PROVIDER_NETWORK_ERROR',
        errorMessage: isAbort
          ? 'Pancake request timed out; delivery state is unknown — do not auto-retry'
          : 'Network error communicating with Pancake; delivery state is unknown — do not auto-retry',
        endpointStrategy: strategy,
      };
    } finally {
      clearTimeout(timer);
    }

    let body: unknown = null;
    let parseFailed = false;
    try {
      body = await response.json();
    } catch {
      parseFailed = true;
    }

    if (response.ok) {
      if (parseFailed) {
        return {
          outcome: 'AMBIGUOUS',
          httpStatus: response.status,
          errorCode: 'PROVIDER_RESPONSE_UNPARSEABLE',
          errorMessage: 'Pancake returned 2xx with non-JSON response; verify thread before retrying',
          endpointStrategy: strategy,
        };
      }
      if (isRecord(body) && body.success === false) {
        return {
          outcome: 'FAILED',
          httpStatus: response.status,
          errorCode: 'PROVIDER_REJECTED',
          errorMessage: extractProviderErrorMessage(body, request.accessToken, 'Pancake rejected outbound message'),
          endpointStrategy: strategy,
        };
      }
      return {
        outcome: 'CONFIRMED',
        httpStatus: response.status,
        providerMessageId: extractProviderMessageId(body),
        endpointStrategy: strategy,
      };
    }

    // 429 is a pre-delivery rate-limit rejection; allow safe retry without locking idempotencyKey as AMBIGUOUS.
    if (response.status === 429) {
      return {
        outcome: 'FAILED',
        httpStatus: 429,
        errorCode: 'PROVIDER_RATE_LIMITED',
        errorMessage: extractProviderErrorMessage(
          body,
          request.accessToken,
          'Pancake tạm giới hạn tốc độ gửi tin (HTTP 429); vui lòng thử lại sau vài giây',
        ),
        endpointStrategy: strategy,
      };
    }

    // 408 / 5xx: server-side or timeout failure where downstream delivery cannot be ruled out.
    if (response.status === 408 || response.status >= 500) {
      return {
        outcome: 'AMBIGUOUS',
        httpStatus: response.status,
        errorCode: `PROVIDER_HTTP_${response.status}`,
        errorMessage: extractProviderErrorMessage(
          body,
          request.accessToken,
          `Pancake returned HTTP ${response.status}; verify thread before retrying`,
        ),
        endpointStrategy: strategy,
      };
    }

    // Deterministic 4xx client/auth/scope rejection before delivery.
    const errorCode =
      response.status === 401 || response.status === 403
        ? 'PROVIDER_AUTH_REJECTED'
        : response.status === 404
          ? 'PROVIDER_TARGET_NOT_FOUND'
          : `PROVIDER_HTTP_${response.status}`;
    return {
      outcome: 'FAILED',
      httpStatus: response.status,
      errorCode,
      errorMessage: extractProviderErrorMessage(
        body,
        request.accessToken,
        `Pancake rejected outbound message (HTTP ${response.status})`,
      ),
      endpointStrategy: strategy,
    };
  }
}
