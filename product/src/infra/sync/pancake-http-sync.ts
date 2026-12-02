import { createHash } from 'node:crypto';
import type { ProviderCredentialStore, ProviderServicePrincipal } from '../../ports/provider-credentials';
import type { TransportResponse } from '../../ports/provider-transport';
import { SourceIntegrationError, type SourceObservation } from '../../ports/source-observation';
import { boundedResponseText } from '../auth/bounded-response';

interface PancakeSimulatorTarget {
  readonly baseUrl: string;
  readonly workspaceId: string;
  readonly connectionId: string;
  readonly pageId: string;
  readonly conversationId: string;
}

const MAX_RESPONSE_BYTES = 512 * 1024;
const CURSOR_PREFIX = 'pancake-http:';
const fixtureId = /^fixture-[\w-]{1,128}$/u;
const cursorToken = /^[\w.=-]{1,1024}$/u;
const invalidPage = { status: 'page', page: null } as const;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('PANCAKE_PAGE_INVALID');
  return value as Record<string, unknown>;
}

function parsePage(value: unknown, cursor: string | null, pageId: string, conversationId: string, cursorPrefix: string,
  decode: (fixture: unknown) => SourceObservation): TransportResponse {
  const page = object(value);
  if (page.success !== true || page.page_id !== pageId || page.conversation_id !== conversationId ||
      !Array.isArray(page.messages) || page.messages.length > 100 ||
      (page.next_cursor !== null && (typeof page.next_cursor !== 'string' || !cursorToken.test(page.next_cursor)))) {
    return invalidPage;
  }
  const observations = page.messages.map(raw => {
    const message = object(raw);
    if (typeof message.id !== 'string' || !fixtureId.test(message.id) ||
        message.page_id !== pageId || message.conversation_id !== conversationId) throw new Error('PANCAKE_MESSAGE_SCOPE_INVALID');
    return decode({
      synthetic: true,
      receiptId: 'pancake-http:' + digest([pageId, conversationId, message.id]),
      displayName: 'Pancake simulator message',
      observedAt: message.observed_at,
      payload: {
        page_id: pageId,
        event_type: 'messaging',
        data: {
          conversation: { id: conversationId },
          message: {
            id: message.id, page_id: pageId, conversation_id: conversationId,
            message: message.message, type: message.type, inserted_at: message.inserted_at,
            is_removed: message.is_removed,
          },
        },
      },
    });
  });
  return {
    status: 'page',
    page: {
      pageKey: cursorPrefix + digest(cursor), observations,
      nextCursor: page.next_cursor === null ? null : cursorPrefix + page.next_cursor,
      completed: page.next_cursor === null,
    },
  };
}

/** One authorized synthetic message history batch over the public API-shaped loopback endpoint. */
export function createPancakeHttpSyncRequest(
  principal: ProviderServicePrincipal, target: PancakeSimulatorTarget,
  credentials: ProviderCredentialStore, decode: (fixture: unknown) => SourceObservation,
  env: NodeJS.ProcessEnv = process.env,
): (cursor: string | null, signal: AbortSignal) => Promise<TransportResponse> {
  if (env.PANCAKE_HTTP_SYNC_FIXTURE_ENABLED !== 'true' || env.DEPLOYMENT_MODE !== 'test' || env.NODE_ENV === 'production') {
    throw new SourceIntegrationError('PANCAKE_HTTP_SYNC_FIXTURE_DISABLED', 404);
  }
  let base: URL;
  try { base = new URL(target.baseUrl); } catch {
    throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
  }
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || !base.port ||
      base.pathname !== '/' || base.search || base.hash || base.username || base.password ||
      principal.kind !== 'provider_service' || principal.provider !== 'pancake' || principal.capability !== 'read' ||
      principal.workspaceId !== target.workspaceId || principal.connectionId !== target.connectionId ||
      principal.accountId !== target.pageId || !fixtureId.test(target.pageId) || !fixtureId.test(target.conversationId)) {
    throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
  }
  const { pageId, conversationId } = target;
  const cursorPrefix = CURSOR_PREFIX + digest([pageId, conversationId]) + ':';
  return async (cursor, signal) => {
    if (cursor !== null && (!cursor.startsWith(cursorPrefix) || !cursorToken.test(cursor.slice(cursorPrefix.length)))) {
      return invalidPage;
    }
    const credential = await credentials.resolve(principal);
    if (credential.workspaceId !== target.workspaceId || credential.connectionId !== target.connectionId ||
        credential.provider !== 'pancake' || credential.accountId !== pageId ||
        !credential.scopes.includes('messages.read') || credential.version !== principal.credentialVersion ||
        !/^pancake-fixture-[\w-]{1,256}$/u.test(credential.secret)) return { status: 'provider-error' };
    const url = new URL(`/api/public_api/v1/pages/${pageId}/conversations/${conversationId}/messages`, base);
    url.searchParams.set('page_access_token', credential.secret);
    if (cursor !== null) url.searchParams.set('next_cursor', cursor.slice(cursorPrefix.length));
    const response = await fetch(url, { signal, redirect: 'error' });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 429) {
        const retryAfter = response.headers.get('retry-after');
        return { status: 'rate-limited', ...(retryAfter ? { retryAfter } : {}) };
      }
      return { status: 'provider-error' };
    }
    try {
      const page: unknown = JSON.parse(await boundedResponseText(response, MAX_RESPONSE_BYTES));
      if (JSON.stringify(page).includes(credential.secret)) return invalidPage;
      return parsePage(page, cursor, pageId, conversationId, cursorPrefix, decode);
    } catch {
      return invalidPage;
    }
  };
}
