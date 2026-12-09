import { createHash } from 'node:crypto';
import type { ProviderCredentialStore, ProviderServicePrincipal, ResolvedProviderCredential } from '../../ports/provider-credentials';
import type { CheckHybridEnrollment, ManagedFixtureCredential } from '../../ports/hybrid-fixture-reader';
import { IntegrationError, type IntegrationScope } from '../../ports/integration';
import type { TransportResponse } from '../../ports/provider-transport';
import { pancakeHistoryFacts, type PancakeHistoryFacts } from '../../ports/pancake-message-sighting';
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
type ParsePage = (value: unknown, cursor: string | null, pageId: string, conversationId: string, cursorPrefix: string) => TransportResponse;
export type ScheduledPancakeHistory = { readonly facts: PancakeHistoryFacts; readonly observedAt: string };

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
  if (principal.kind !== 'provider_service' || principal.provider !== 'pancake' || principal.capability !== 'read' ||
      principal.workspaceId !== target.workspaceId || principal.connectionId !== target.connectionId || principal.accountId !== target.pageId) {
    throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
  }
  return createRequest(target, async () => {
    const credential = await credentials.resolve(principal);
    if (credential.version !== principal.credentialVersion || !/^pancake-fixture-[\w-]{1,256}$/u.test(credential.secret)) {
      throw new SourceIntegrationError('CREDENTIAL_REVOKED', 403);
    }
    return credential;
  }, (value,cursor,page,conversation,prefix) => parsePage(value,cursor,page,conversation,prefix,decode), false, env);
}

/** Uses the existing managed OAuth reader after the worker has claimed its due lease. */
export function createManagedPancakeHttpSyncRequest(target: Omit<PancakeSimulatorTarget, 'baseUrl'>,
  credentials: ManagedFixtureCredential, check: CheckHybridEnrollment, decode: (fixture: unknown) => SourceObservation,
  env: NodeJS.ProcessEnv = process.env) {
  const scope: IntegrationScope = { workspaceId: target.workspaceId, connectionId: target.connectionId, accountId: target.pageId,
    providerSurface: 'pancake-conversations', pageId: target.pageId, target: { pageId: target.pageId, conversationId: target.conversationId } };
  return managedRequest(scope,credentials,check,(value,cursor,page,conversation,prefix) =>
    parsePage(value,cursor,page,conversation,prefix,decode),env);
}

export function createManagedPancakeTechnicalRequest(scope: IntegrationScope, credentials: ManagedFixtureCredential,
  check: CheckHybridEnrollment, env: NodeJS.ProcessEnv) {
  return managedRequest(scope,credentials,check,(value,cursor,pageId,conversationId,cursorPrefix) => {
    const page = object(value);
    if (page.success!==true || page.page_id!==pageId || page.conversation_id!==conversationId || page.next_cursor===undefined) return invalidPage;
    const observedAt = new Date().toISOString();
    const facts = pancakeHistoryFacts(page,{pageId,conversationId},observedAt);
    const nextCursor = page.next_cursor===null ? null : cursorPrefix+String(page.next_cursor);
    return {status:'page',page:{pageKey:cursorPrefix+digest(cursor),nextCursor,completed:nextCursor===null,
      observations:[{facts,observedAt} satisfies ScheduledPancakeHistory]}};
  },env);
}

function managedRequest(scope: IntegrationScope, credentials: ManagedFixtureCredential, check: CheckHybridEnrollment,
  parse: ParsePage, env: NodeJS.ProcessEnv) {
  const baseUrl = credentials.endpoint(scope);
  if (!baseUrl || !scope.target?.conversationId) throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
  return createRequest({ workspaceId:scope.workspaceId,connectionId:scope.connectionId,pageId:scope.pageId,
    conversationId:scope.target.conversationId,baseUrl }, async () => {
    try {
      return await credentials.resolve(scope, check);
    } catch (error) {
      if (error instanceof IntegrationError && error.status === 409) throw new SourceIntegrationError('SYNC_CREDENTIAL_CHANGED', 409);
      if (error instanceof IntegrationError && [401, 403, 404].includes(error.status)) throw new SourceIntegrationError('CREDENTIAL_REVOKED', 403);
      throw error;
    }
  }, parse, true, env);
}

function createRequest(target: PancakeSimulatorTarget, resolve: () => Promise<ResolvedProviderCredential>,
  parse: ParsePage, managed: boolean, env: NodeJS.ProcessEnv):
  (cursor: string | null, signal: AbortSignal) => Promise<TransportResponse> {
  if (env.PANCAKE_HTTP_SYNC_FIXTURE_ENABLED !== 'true' || env.DEPLOYMENT_MODE !== 'test' || env.NODE_ENV === 'production') {
    throw new SourceIntegrationError('PANCAKE_HTTP_SYNC_FIXTURE_DISABLED', 404);
  }
  let base: URL;
  try { base = new URL(target.baseUrl); } catch {
    throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
  }
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || !base.port ||
      base.pathname !== '/' || base.search || base.hash || base.username || base.password ||
      !fixtureId.test(target.pageId) || !fixtureId.test(target.conversationId)) {
    throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
  }
  const { pageId, conversationId } = target;
  const cursorPrefix = CURSOR_PREFIX + digest([pageId, conversationId]) + ':';
  return async (cursor, signal) => {
    if (cursor !== null && (!cursor.startsWith(cursorPrefix) || !cursorToken.test(cursor.slice(cursorPrefix.length)))) {
      return invalidPage;
    }
    const credential = await resolve();
    signal.throwIfAborted();
    if (credential.workspaceId !== target.workspaceId || credential.connectionId !== target.connectionId ||
        credential.provider !== 'pancake' || credential.accountId !== pageId ||
        !credential.scopes.includes('messages.read') ||
        (managed && !/^oauth-fixture-(?!refresh-)[\w-]{32,256}$/u.test(credential.secret))) {
      throw new SourceIntegrationError('CREDENTIAL_REVOKED', 403);
    }
    const url = new URL(`/api/public_api/v1/pages/${pageId}/conversations/${conversationId}/messages`, base);
    if (!managed) url.searchParams.set('page_access_token', credential.secret);
    if (cursor !== null) url.searchParams.set('next_cursor', cursor.slice(cursorPrefix.length));
    const response = await fetch(url, { signal, redirect: 'error',
      ...(managed ? { headers: { authorization: `Bearer ${credential.secret}` } } : {}) });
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
      const parsed = parse(page, cursor, pageId, conversationId, cursorPrefix);
      return managed && parsed.status === 'page'
        ? { ...parsed, credentialFence: { credentialId: credential.credentialId, version: credential.version } } : parsed;
    } catch {
      return invalidPage;
    }
  };
}
