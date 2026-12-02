import { createHash } from 'node:crypto';
import type { SyncCheckpointStore, SyncCommitAuthorization } from '../../ports/durable-sync';
import type { TransportResponse } from '../../ports/provider-transport';
import type { SourceFixtureDecoder } from '../../ports/source-fixture-decoder';
import { SourceIntegrationError, type SourceConnection, type SourceObservation } from '../../ports/source-observation';
import type { ProviderCredentialStore, ProviderServicePrincipal } from '../../ports/provider-credentials';
import { bindSyncCredential } from './credential-binding';
import { runDurableOfflineSync, type DurableSyncOptions } from './offline-sync';

const STREAM = 'pancake_conversation_messages';
const MAX_PAGE_BYTES = 1_048_576;

type FixtureRead =
  | { readonly status: 'frames'; readonly ndjson: string }
  | Exclude<TransportResponse, { status: 'page' }>;

export type ReadPancakeFixturePage = (cursor: string | null, signal: AbortSignal) => Promise<FixtureRead>;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function decodePage(
  ndjson: string, cursor: string | null, accountId: string, decoder: SourceFixtureDecoder,
): TransportResponse {
  const invalid = { status: 'page', page: null } as const;
  if (typeof ndjson !== 'string' || Buffer.byteLength(ndjson) > MAX_PAGE_BYTES) return invalid;
  const lines = ndjson.trimEnd().split(/\r?\n/u);
  if (lines.length > 101) return invalid;

  const observations: SourceObservation[] = [];
  for (const line of lines.slice(0, -1)) {
    let frame: unknown;
    try { frame = JSON.parse(line); } catch { return invalid; }
    if (!object(frame) || frame.type !== 'RECORD' || !object(frame.record) ||
        frame.record.stream !== STREAM || frame.record.namespace != null ||
        typeof frame.record.emitted_at !== 'number' || !Number.isSafeInteger(frame.record.emitted_at) ||
        frame.record.emitted_at < 0) return invalid;
    try {
      const observation = decoder.decode('pancake', frame.record.data);
      if (observation.provider !== 'pancake' || observation.route !== 'pancake-synthetic' ||
          observation.accountId !== accountId) return invalid;
      observations.push(observation);
    } catch { return invalid; }
  }

  let frame: unknown;
  try { frame = JSON.parse(lines.at(-1) ?? ''); } catch { return invalid; }
  if (!object(frame) || frame.type !== 'STATE' || !object(frame.state) || frame.state.type !== 'STREAM' ||
      !object(frame.state.stream) || !object(frame.state.stream.stream_descriptor) ||
      frame.state.stream.stream_descriptor.name !== STREAM || frame.state.stream.stream_descriptor.namespace != null ||
      !object(frame.state.stream.stream_state)) return invalid;
  const marker = frame.state.stream.stream_state;
  const nextCursor = marker.cursor;
  if (Object.keys(marker).sort().join() !== 'completed,cursor' ||
      typeof marker.completed !== 'boolean' || marker.completed !== (nextCursor === null) ||
      (nextCursor !== null && (typeof nextCursor !== 'string' || nextCursor.length < 1 ||
        nextCursor.length > 4096 || /[\x00-\x1f\x7f]/u.test(nextCursor)))) return invalid;
  const pageKey = 'pancake-fixture:' + createHash('sha256').update(JSON.stringify(cursor)).digest('hex');
  return { status: 'page', page: { pageKey, nextCursor, completed: marker.completed, observations } };
}

export interface PancakeSyncPorts {
  readonly checkpointStore: (authorize: SyncCommitAuthorization) => SyncCheckpointStore;
  readonly getConnection: (workspaceId: string, connectionId: string) => Promise<SourceConnection | null>;
  readonly credentials: ProviderCredentialStore;
}

interface PancakeFixtureSyncPorts extends PancakeSyncPorts {
  readonly decoder: SourceFixtureDecoder;
  readonly readPage: ReadPancakeFixturePage;
}

/** Server-side offline worker. The producer's STATE is merely a candidate for the fenced commit. */
export function runPancakeFixtureSync(
  principal: ProviderServicePrincipal, owner: string,
  options: Omit<DurableSyncOptions, 'authorizeFetch'>, ports: PancakeFixtureSyncPorts,
) {
  return runPancakeSyntheticSync(principal, owner, options, ports, async (cursor, signal) => {
    const response = await ports.readPage(cursor, signal);
    return response.status === 'frames' ? decodePage(response.ndjson, cursor, principal.accountId, ports.decoder) : response;
  });
}

/** Shared checkpoint composition for authorized Pancake fixture transports. */
export async function runPancakeSyntheticSync(
  principal: ProviderServicePrincipal, owner: string,
  options: Omit<DurableSyncOptions, 'authorizeFetch'>, ports: PancakeSyncPorts,
  request: (cursor: string | null, signal: AbortSignal) => Promise<TransportResponse>,
  existingStreamId?: string,
) {
  if (principal?.kind !== 'provider_service' || principal.provider !== 'pancake' || principal.capability !== 'read') {
    throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
  }

  const { workspaceId, connectionId, provider, accountId } = principal;
  const connection = { connectionId, provider, accountId, mode: 'offline-synthetic' as const };
  const authorize = bindSyncCredential(ports.credentials, principal);
  const authorizeFetch = async () => {
    await authorize({ workspaceId, connectionId, provider, accountId });
    const current = await ports.getConnection(workspaceId, connectionId);
    if (!current || current.workspaceId !== workspaceId || current.id !== connectionId) {
      throw new SourceIntegrationError('SYNC_CONNECTION_NOT_FOUND', 404);
    }
    if (current.status !== 'active') throw new SourceIntegrationError('CONNECTION_REVOKED', 403);
    if (current.provider !== provider || current.pageId !== accountId || current.route !== 'pancake-synthetic') {
      throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
    }
  };
  await authorizeFetch();
  const checkpoints = ports.checkpointStore(authorize);
  const stream = existingStreamId
    ? await checkpoints.getStream(workspaceId, existingStreamId)
    : await checkpoints.createStream(workspaceId, connectionId);
  if (!stream || stream.workspaceId !== workspaceId || stream.connectionId !== connectionId ||
      stream.provider !== provider || stream.accountId !== accountId) {
    throw new SourceIntegrationError('SYNC_CONNECTION_BINDING_INVALID', 403);
  }
  if (stream.completed && !options.rescanCompleted) return { status: 'complete' as const, cursor: null, pages: 0, items: 0 };

  return runDurableOfflineSync(connection, workspaceId, stream.id, owner, {
    ...options, authorizeFetch,
  }, request, checkpoints);
}
