import { createHash } from 'node:crypto';
import { IntegrationError, metaLeadFormPermission, type Enrollment, type Upload } from '../../ports/integration';
import type { ManagedFixtureCredential } from '../../ports/hybrid-fixture-reader';
import { MetaLeadAdsReadError, type MetaLeadAdsObservation, type MetaLeadAdsScope } from '../../ports/meta-lead-ads-fixture';
import { SourceIntegrationError } from '../../ports/source-observation';
import type { DurablePageRequest, SyncLease, SyncObservationAdmission, SyncStream } from '../../ports/durable-sync';
import { PgIntegrationStore } from '../integration/pg-integration.store';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import { PgSyncCheckpointStore, type PgTechnicalSync } from './pg-sync-checkpoint.store';

const DAY = 86_400_000;
const PAGE_LIMIT = 3;
type Window = { readonly since: number; readonly until: number; readonly openedVersion: number };
type Progress = Window & { readonly page: number; readonly after: string | null; readonly seen: readonly string[] };
type MetaPage = { readonly progress: Progress; readonly result: 'CONTINUATION' | 'EDGE_EXHAUSTED' | 'PAGE_LIMIT_REACHED';
  readonly next: string | null; readonly leads: readonly MetaLeadAdsObservation[] };
interface FixturePorts {
  readonly admit: SyncObservationAdmission;
  readonly envelope: (enrollment: Enrollment, upload: Upload) => NonNullable<Upload['observation']>['hybridEnvelope'];
  readonly readPage: (scope: MetaLeadAdsScope, since: number, until: number, after: string | undefined,
    signal: AbortSignal) => Promise<{ readonly leads: readonly MetaLeadAdsObservation[]; readonly next: string | null }>;
}

const fail = (code: string, status = 409): never => { throw new SourceIntegrationError(code, status); };
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const cursorPrefix = 'meta-lead-window:';
function decodeProgress(cursor: string): Progress {
  if (!cursor.startsWith(cursorPrefix)) return fail('SYNC_PAGE_INVALID', 400);
  let value: Progress;
  try { value = JSON.parse(Buffer.from(cursor.slice(cursorPrefix.length), 'base64url').toString('utf8')) as Progress; }
  catch { return fail('SYNC_PAGE_INVALID', 400); }
  if (!value || value.until - value.since !== DAY || ![value.since, value.until, value.openedVersion, value.page].every(Number.isSafeInteger) ||
      value.page < 1 || value.page >= PAGE_LIMIT || !Array.isArray(value.seen) || value.seen.length !== value.page ||
      !value.seen.every(cursor => typeof cursor === 'string' && /^[A-Za-z0-9_+=/-]{1,512}$/u.test(cursor)) ||
      new Set(value.seen).size !== value.page || value.after !== value.seen.at(-1)) {
    return fail('SYNC_PAGE_INVALID', 400);
  }
  return value;
}
function encodeProgress(progress: Progress) {
  return cursorPrefix + Buffer.from(JSON.stringify(progress)).toString('base64url');
}
function continueWith(progress: Progress, after: string) {
  return encodeProgress({ ...progress, page:progress.page+1, after, seen:[...progress.seen,after] });
}
function sourceError(error: unknown): never {
  if (error instanceof IntegrationError) {
    if (error.code === 'NATIVE_OBSERVATION_CONFLICT') return fail(error.code);
    if (error.status === 401 || error.status === 403) return fail('CREDENTIAL_REVOKED', 403);
    if (error.code === 'CREDENTIAL_VERSION_CONFLICT') return fail('SYNC_CREDENTIAL_CHANGED');
  }
  throw error;
}

export function configureMetaLeadScheduledFixture(db: PostgresService, enrollment: Enrollment, actorId: string,
  managed: ManagedFixtureCredential, ports: FixturePorts, env: NodeJS.ProcessEnv, now: () => number = Date.now) {
  if (env.DEPLOYMENT_MODE !== 'test' || env.NODE_ENV === 'production' ||
      /^(prod|production|pilot)$/iu.test((env.APP_MODE ?? '').trim()) || env.META_LEAD_SCHEDULE_FIXTURE_ENABLED !== 'true') {
    return fail('META_LEAD_SCHEDULE_FIXTURE_DISABLED', 404);
  }
  const scope = enrollment.scope;
  const permission = metaLeadFormPermission(scope);
  const baseUrl = managed.endpoint(scope);
  if (!permission || !baseUrl || !actorId || !/^[0-9a-f-]{36}$/u.test(enrollment.id)) return fail('SYNC_CONNECTION_BINDING_INVALID', 403);
  const formId = scope.target!.formId.slice('fixture-'.length);
  const integration = new PgIntegrationStore(db);
  const lockEnrollment = async (tx: SqlExecutor) => {
    try {
      const actor = await integration.requireHybridActive(tx, enrollment, true);
      if (actor.userId !== actorId) return fail('CREDENTIAL_REVOKED', 403);
    } catch (error) { return sourceError(error); }
  };
  const binding = JSON.stringify({ enrollmentId: enrollment.id, connectionId: scope.connectionId, pageId: scope.pageId, formId });
  async function bindingRows(tx: SqlExecutor, stream: SyncStream) {
    if (stream.workspaceId !== scope.workspaceId || stream.connectionId !== scope.connectionId ||
        stream.provider !== 'meta-page' || stream.accountId !== scope.pageId) return fail('SYNC_CONNECTION_BINDING_INVALID', 403);
    return tx.query<{ matches: boolean }>(`SELECT new_value=$3::jsonb AS matches FROM audit_record
      WHERE workspace_id=$1 AND entity_id=$2 AND entity_type='sync-stream' AND event_type='sync.meta-lead.bound'`,
    [stream.workspaceId, stream.id, binding]);
  }
  async function requireBinding(tx: SqlExecutor, stream: SyncStream) {
    const result = await bindingRows(tx, stream);
    if (result.rowCount !== 1 || !result.rows[0].matches) return fail('SYNC_CONNECTION_BINDING_INVALID', 403);
  }
  const technical: PgTechnicalSync<MetaPage> = {
    permission, connectionId: scope.connectionId, lockEnrollment, requireBinding,
    async bind(tx, stream) {
      const result = await bindingRows(tx, stream);
      if (result.rowCount) return requireBinding(tx, stream);
      if (stream.cursorVersion !== 0 || stream.lastAttemptedAt !== null || stream.status !== 'active') {
        return fail('SYNC_CONNECTION_BINDING_INVALID', 403);
      }
      await tx.query(`INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value)
        VALUES('sync-stream',$1,$2,$3,'sync.meta-lead.bound',$4::jsonb)`, [stream.id,stream.workspaceId,actorId,binding]);
    },
    async accept(tx, stream, page) {
      const observation = page.observations[0];
      if (page.observations.length !== 1 || !observation || !Array.isArray(observation.leads) || observation.leads.length > 25) {
        return fail('SYNC_PAGE_INVALID', 400);
      }
      const expected = await openedProgress(tx, stream);
      const { progress, result, next, leads } = observation;
      if (!expected || JSON.stringify(progress) !== JSON.stringify(expected) ||
          !['CONTINUATION','EDGE_EXHAUSTED','PAGE_LIMIT_REACHED'].includes(result) ||
          (result === 'CONTINUATION' ? next === null || progress.page + 1 >= PAGE_LIMIT : result === 'EDGE_EXHAUSTED' ? next !== null : next === null || progress.page + 1 !== PAGE_LIMIT) ||
          (next !== null && (typeof next !== 'string' || !/^[A-Za-z0-9_+=/-]{1,512}$/u.test(next) || progress.seen.includes(next))) ||
          page.completed !== (result !== 'CONTINUATION') ||
          page.nextCursor !== (next && result === 'CONTINUATION' ? continueWith(progress,next) : null)) {
        return fail('SYNC_PAGE_INVALID', 400);
      }
      const unique = new Set<string>();
      for (const lead of leads) {
        if (lead.pageId !== scope.pageId || lead.formId !== formId || !/^[1-9]\d{0,19}$/u.test(lead.leadId) ||
            unique.has(lead.leadId) || !Number.isFinite(Date.parse(lead.createdAt)) ||
            Date.parse(lead.createdAt) < progress.since || Date.parse(lead.createdAt) >= progress.until) return fail('SYNC_PAGE_INVALID', 400);
        unique.add(lead.leadId);
      }
      const { rows: [checkpoint] } = await tx.query<{ checkpoint: string }>(
        'SELECT checkpoint FROM integration_enrollment WHERE id=$1', [enrollment.id]);
      const sequence = Number(checkpoint?.checkpoint) + 1;
      if (!Number.isSafeInteger(sequence) || sequence <= 0) return fail('SYNC_PAGE_INVALID', 400);
      const upload: Upload = { captureId: 'fixture-meta-' + stream.id + '-' + (stream.cursorVersion + 1),
        sequence, pageId: scope.pageId, observation: { fixture: true, sourceAuthority: 'synthetic_fixture',
          method: 'official-api', operationKey: 'meta-lead-discovery:scheduled:' + progress.openedVersion + ':' + progress.page,
          observedAt: new Date(now()).toISOString(), facts: { formId, since: new Date(progress.since).toISOString(),
            until: new Date(progress.until).toISOString(), pageScan: result,
            leads: Object.fromEntries(leads.map(lead => [lead.leadId, lead.createdAt])) } } };
      upload.observation.hybridEnvelope = ports.envelope(enrollment, upload);
      try {
        const ack = await integration.appendInTx(tx, enrollment, upload, sha([upload.captureId, observation]));
        if (!ack.nativeObservationSummary || ack.disposition !== 'stored') return fail('SYNC_PAGE_COLLISION');
        return { accepted: ack.nativeObservationSummary.firstSeen, duplicates: ack.nativeObservationSummary.seenBefore };
      } catch (error) { return sourceError(error); }
    },
  };
  const store = new PgSyncCheckpointStore(db, ports.admit, { managedActorId:actorId, technical });
  const request: DurablePageRequest = async (_cursor, signal, lease) => {
    try {
      const progress = await openWindow(db, lease, now, requireBinding);
      const credential = await managed.resolve(scope, async () => {
        const actor = await integration.assertHybridActive(enrollment);
        return actor.userId === actorId ? actor : undefined;
      });
      signal.throwIfAborted();
      const { leads, next } = await ports.readPage({ baseUrl, pageId:scope.pageId, formId,
        accessToken:credential.secret, managedBearer:true }, progress.since, progress.until, progress.after ?? undefined, signal);
      if (next !== null && progress.seen.includes(next)) return {status:'page',page:null};
      const result = next === null ? 'EDGE_EXHAUSTED' : progress.page + 1 >= PAGE_LIMIT ? 'PAGE_LIMIT_REACHED' : 'CONTINUATION';
      const nextCursor = next && result === 'CONTINUATION' ? continueWith(progress,next) : null;
      return { status:'page', credentialFence:{ credentialId:credential.credentialId,version:credential.version },
        page:{ pageKey:'meta-lead-' + sha(progress), nextCursor, completed:nextCursor===null,
          observations:[{progress,result,next,leads} satisfies MetaPage] } };
    } catch (error) {
      if (error instanceof MetaLeadAdsReadError) {
        if (error.code === 'RATE_LIMITED') return {status:'rate-limited'};
        if (['AUTH_EXPIRED','FORBIDDEN','SCOPE_MISMATCH'].includes(error.code)) return fail('CREDENTIAL_REVOKED',403);
        if (error.code === 'INVALID_RESPONSE') return {status:'page',page:null};
      }
      return sourceError(error);
    }
  };
  return { workspaceId:scope.workspaceId, connectionId:scope.connectionId, pageId:scope.pageId, request, store };
}

async function openedProgress(tx: SqlExecutor, stream: SyncStream): Promise<Progress | undefined> {
  if (stream.cursor !== null) return decodeProgress(stream.cursor);
  const { rows: [row] } = await tx.query<{ window: Window }>(`SELECT new_value AS window FROM audit_record
    WHERE workspace_id=$1 AND entity_id=$2 AND entity_type='sync-stream' AND event_type='sync.meta-lead.window.opened'
      AND new_value->>'openedVersion'=$3`,[stream.workspaceId,stream.id,String(stream.cursorVersion)]);
  return row && { since:row.window.since, until:row.window.until, openedVersion:row.window.openedVersion, page:0,after:null,seen:[] };
}

async function openWindow(db: PostgresService, lease: SyncLease, now: () => number,
  requireBinding: (tx: SqlExecutor, stream: SyncStream) => Promise<void>): Promise<Progress> {
  return db.withTransaction(async tx => {
    const stream = lease.stream;
    const valid = await tx.query(`SELECT id FROM sync_stream WHERE workspace_id=$1 AND id=$2
      AND lease_token=$3 AND lease_until>clock_timestamp() AND cursor_version=$4 FOR UPDATE`,
    [stream.workspaceId,stream.id,lease.token,stream.cursorVersion]);
    if (!valid.rowCount) return fail('SYNC_LEASE_LOST');
    await requireBinding(tx, stream);
    const existing = await openedProgress(tx,stream);
    if (existing) return existing;
    const until = now();
    if (!Number.isSafeInteger(until) || until < DAY) return fail('SYNC_PAGE_INVALID',400);
    const window: Window = { since:until-DAY,until,openedVersion:stream.cursorVersion };
    await tx.query(`INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value)
      VALUES('sync-stream',$1,$2,$3,'sync.meta-lead.window.opened',$4::jsonb)`,
    [stream.id,stream.workspaceId,'sync-worker:'+stream.id,JSON.stringify(window)]);
    return {...window,page:0,after:null,seen:[]};
  });
}
