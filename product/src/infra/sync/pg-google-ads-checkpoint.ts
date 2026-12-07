import { canonicalizePayload } from '../../domain/envelope/envelope';
import { contentDigester } from '../../ports/content-digester-runtime';
import type {
  GoogleAdsRecurringSyncObservation, GoogleAdsRecurringSyncTarget,
} from '../../ports/google-ads-recurring-sync';
import type { ProviderReadCredentialFence } from '../../ports/provider-credentials';
import { SourceIntegrationError } from '../../ports/source-observation';
import { PgAdsReportingStore } from '../postgres/pg-ads-reporting.store';
import type { PostgresService, SqlExecutor } from '../postgres/postgres.service';
import { PgSyncCheckpointStore, type PgTechnicalSync } from './pg-sync-checkpoint.store';

type Scope = Pick<GoogleAdsRecurringSyncTarget, 'workspaceId' | 'connectionId' | 'advertiserScope'
  | 'periodStart' | 'periodEnd' | 'accountTimezone' | 'queryShape'> & { readonly campaignId?: string };

const reject = (code: string, status: number): never => { throw new SourceIntegrationError(code, status); };

export function createPgGoogleAdsCheckpointStore(db: PostgresService, actorId: string, scope: Scope) {
  const { workspaceId, connectionId, advertiserScope, periodStart, periodEnd, accountTimezone, queryShape, campaignId } = scope;
  const reports = new PgAdsReportingStore(db);

  // Stream creation checks the current canonical binding. The page transaction checks
  // it again under a lock after locking the source connection and credential.
  async function requireBinding(tx: SqlExecutor, fence?: ProviderReadCredentialFence) {
    const result = await tx.query(`SELECT b.credential_version FROM ads_provider_binding b
      JOIN source_connection c ON c.id=b.connection_id AND c.workspace_id=b.workspace_id
      WHERE b.workspace_id=$1 AND b.connection_id=$2 AND b.advertiser_scope=$3
        AND b.provider='google-ads' AND b.purpose='acquisition-reporting'
        AND c.provider=b.provider AND c.page_id=b.advertiser_scope AND c.route='google-ads-reporting'
        AND c.status='active' ${fence ? 'AND b.credential_version=$4 FOR SHARE OF b' : ''}`,
      fence ? [workspaceId, connectionId, advertiserScope, fence.version] : [workspaceId, connectionId, advertiserScope]);
    if (!result.rowCount) reject('SYNC_CONNECTION_BINDING_INVALID', 403);
  }

  const technical: PgTechnicalSync<GoogleAdsRecurringSyncObservation> = {
    binding: {
      event: 'sync.google-ads.bound', provider: 'google-ads', connectionId,
      identity: { workspaceId, accountId: advertiserScope, periodStart, periodEnd, accountTimezone, queryShape, ...(campaignId ? { campaignId } : {}) },
    },
    permission: 'ads.reporting.read',
    lockEnrollment: async tx => requireBinding(tx),
    lockCredentialBinding: (tx, fence) => requireBinding(tx, fence),
    async accept(tx, stream, page, fence) {
      if (!fence) return reject('CREDENTIAL_REVOKED', 403);
      if (stream.workspaceId !== workspaceId || stream.connectionId !== connectionId
          || stream.provider !== 'google-ads' || stream.capability !== 'ads-reporting'
          || stream.accountId !== advertiserScope) {
        return reject('SYNC_CONNECTION_BINDING_INVALID', 403);
      }
      let accepted = 0;
      let duplicates = 0;
      for (const row of page.observations) {
        const input = row?.observation;
        if (!input || input.workspaceId !== workspaceId || input.connectionId !== connectionId
            || input.provider !== 'google-ads' || input.advertiserScope !== advertiserScope
            || (campaignId && input.nativeResourceId !== `customers/${advertiserScope}/campaigns/${campaignId}`)
            || input.periodStart !== periodStart || input.periodEnd !== periodEnd
            || input.accountTimezone !== accountTimezone || input.queryShape !== queryShape
            || input.credentialVersion !== fence.version || input.contextDigest.credentialId !== fence.credentialId
            || input.contextDigest.credentialVersion !== fence.version || input.completeness !== 'unknown') {
          return reject('SYNC_PAGE_INVALID', 400);
        }
        try {
          const payloadDigest = contentDigester().digest(workspaceId, 'command', canonicalizePayload(input));
          const recorded = await reports.recordWithDeliveryInTx(tx, input,
            `${row.nativeDeliveryId}:${stream.id}:${page.expectedVersion + 1}`,
            { via: 'recurring-sync', streamId: stream.id, checkpointVersion: page.expectedVersion + 1, payloadDigest });
          if (recorded.duplicate) duplicates++;
          else accepted++;
        } catch (error) {
          if (error instanceof Error && error.message === 'DELIVERY_PAYLOAD_CONFLICT') {
            return reject('SYNC_PAGE_COLLISION', 409);
          }
          if (error instanceof Error && error.message === 'CREDENTIAL_FENCE_CONFLICT') {
            return reject('SYNC_CREDENTIAL_CHANGED', 409);
          }
          throw error;
        }
      }
      return { accepted, duplicates };
    },
  };

  return new PgSyncCheckpointStore(db, () => reject('SYNC_CONNECTION_BINDING_INVALID', 403),
    { managedActorId: actorId, technical });
}
