import { createHash } from 'node:crypto';
import { IntegrationError, managedFixtureReadRule, type Enrollment, type Upload } from '../../ports/integration';
import type { ManagedFixtureCredential } from '../../ports/hybrid-fixture-reader';
import type { SyncObservationAdmission } from '../../ports/durable-sync';
import { PANCAKE_TECHNICAL_HISTORY, normalizePancakeOccurredAt, readPancakeMessageMetadata } from '../../ports/pancake-message-sighting';
import { SourceIntegrationError } from '../../ports/source-observation';
import { PgIntegrationStore } from '../integration/pg-integration.store';
import type { PostgresService } from '../postgres/postgres.service';
import { PgSyncCheckpointStore, type PgTechnicalSync } from './pg-sync-checkpoint.store';
import { createManagedPancakeTechnicalRequest, type ScheduledPancakeHistory } from './pancake-http-sync';

const fail = (code: string, status = 409): never => { throw new SourceIntegrationError(code, status); };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
interface FixturePorts {
  readonly admit: SyncObservationAdmission;
  readonly envelope: (enrollment: Enrollment, upload: Upload) => Upload['observation']['hybridEnvelope'];
}

export function configurePancakeTechnicalScheduledFixture(db: PostgresService, enrollment: Enrollment,
  actorId: string, managed: ManagedFixtureCredential, ports: FixturePorts, env: NodeJS.ProcessEnv = process.env) {
  if (env.DEPLOYMENT_MODE !== 'test' || env.NODE_ENV === 'production' ||
      /^(prod|production|pilot)$/iu.test((env.APP_MODE ?? '').trim()) ||
      env.PANCAKE_TECHNICAL_SCHEDULE_FIXTURE_ENABLED !== 'true') return fail('PANCAKE_TECHNICAL_SCHEDULE_DISABLED', 404);
  const scope = enrollment.scope;
  const rule = managedFixtureReadRule(scope);
  const conversationId = scope.target?.conversationId;
  if (!rule || rule.provider !== 'pancake' || !conversationId || !actorId ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(enrollment.id)) {
    return fail('SYNC_CONNECTION_BINDING_INVALID', 403);
  }
  const integration = new PgIntegrationStore(db);
  const technical: PgTechnicalSync<ScheduledPancakeHistory> = {
    binding:{event:'sync.pancake-technical.bound',provider:'pancake',connectionId:scope.connectionId,
      identity:{enrollmentId:enrollment.id,connectionId:scope.connectionId,pageId:scope.pageId,conversationId}},
    permission:rule.permission,
    async lockEnrollment(tx) {
      try {
        if ((await integration.requireHybridActive(tx,enrollment,true)).userId !== actorId) return fail('ENROLLMENT_INACTIVE',403);
      } catch (error) {
        if (error instanceof IntegrationError) return fail(error.code,error.status);
        throw error;
      }
    },
    async accept(tx, stream, page) {
      const observation = page.observations[0];
      if (page.observations.length !== 1 || !observation || !observation.facts ||
          !observation.facts.messages || typeof observation.facts.messages !== 'object' ||
          Array.isArray(observation.facts.messages)) return fail('SYNC_PAGE_INVALID',400);
      const { observedAt, facts } = observation;
      let messages: ScheduledPancakeHistory['facts']['messages'];
      try {
        if (typeof observedAt !== 'string' || !normalizePancakeOccurredAt(observedAt) ||
            facts.continuation !== (page.completed ? 'UNKNOWN' : 'PRESENT')) return fail('SYNC_PAGE_INVALID',400);
        const entries = Object.entries(facts.messages);
        if (entries.length > 100) return fail('SYNC_PAGE_INVALID',400);
        messages = Object.fromEntries(entries.map(([id,item]) => {
          if (!/^fixture-[\w-]{1,128}$/u.test(id) || !item || item.observedAt !== observedAt ||
              !['upsert-observed','deletion-labelled'].includes(item.lifecycle)) return fail('SYNC_PAGE_INVALID',400);
          const occurredAt = normalizePancakeOccurredAt(item.occurredAt);
          return [id,{observedAt,...(occurredAt ? {occurredAt} : {}),lifecycle:item.lifecycle,
            ...(item.lifecycle === 'upsert-observed' ? readPancakeMessageMetadata(item,id) : {})}];
        }));
      } catch { return fail('SYNC_PAGE_INVALID',400); }
      const ids = Object.keys(messages);
      const { rows:[counts] } = await tx.query<{checkpoint:string;seen:number}>(`SELECT e.checkpoint,
        (SELECT count(*)::int FROM unnest($2::text[]) AS message(id) WHERE EXISTS (
          SELECT 1 FROM integration_receipt r WHERE r.enrollment_id=e.id AND r.capture_id LIKE $4
          AND r.metadata #>> '{observation,operationKey}'=$3 AND r.metadata #> '{observation,facts,messages}' ? message.id
        )) AS seen FROM integration_enrollment e WHERE e.id=$1`,
      [enrollment.id,ids,PANCAKE_TECHNICAL_HISTORY,'fixture-pancake-sync-'+stream.id+'-%']);
      const sequence = Number(counts?.checkpoint)+1;
      if (!Number.isSafeInteger(sequence) || sequence < 1) return fail('SYNC_PAGE_INVALID',400);
      const upload: Upload = {captureId:'fixture-pancake-sync-'+stream.id+'-'+(stream.cursorVersion+1),sequence,
        pageId:scope.pageId,observation:{fixture:true,sourceAuthority:'synthetic_fixture',method:'official-api',
          operationKey:PANCAKE_TECHNICAL_HISTORY,acquisition:'MANAGED_RECURRING_HISTORY',
          observedAt,facts:{messages,continuation:facts.continuation}}};
      upload.observation.hybridEnvelope = ports.envelope(enrollment,upload);
      try {
        const ack = await integration.appendInTx(tx,enrollment,upload,hash([upload.captureId,upload.observation.facts]));
        if (ack.disposition !== 'stored') return fail('SYNC_PAGE_COLLISION');
        return {accepted:ids.length-counts.seen,duplicates:counts.seen};
      } catch (error) {
        if (error instanceof IntegrationError) return fail(error.code,error.status);
        throw error;
      }
    },
  };
  return { workspaceId:scope.workspaceId, connectionId:scope.connectionId, pageId:scope.pageId,
    store:new PgSyncCheckpointStore(db,ports.admit,{managedActorId:actorId,technical}),
    request:createManagedPancakeTechnicalRequest(scope,managed,async () => {
      const actor = await integration.assertPancakeSourceActive(enrollment);
      return actor.userId === actorId ? actor : undefined;
    },env),
  };
}
