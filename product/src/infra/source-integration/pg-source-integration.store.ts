import { randomUUID } from 'node:crypto';
import { createEnvelope, canonicalizePayload } from '../../domain/envelope/envelope';
import { createLead } from '../../domain/lead/lead';
import { contentDigester } from '../../ports/content-digester-runtime';
import type { ContentDigest } from '../../ports/content-digester';
import type { AuthContext } from '../../ports/auth';
import {
  classifySourceConnection, isLiveConversationRoute, isSyntheticConversationRoute, SourceIntegrationError,
  type CreateSourceConnectionInput, type PancakeInboxConnector, type SourceConnection, type SourceConnectionMetadataUpdate,
  type SourceConversationPage, type SourceConversationQuery, type SourceEvidence, type SourceEvidencePageOptions,
  type SourceIntegrationStore, type SourceObservation, type SourceReceipt,
} from '../../ports/source-observation';
import {
  evaluateCommercialIntakePolicy,
  type CommercialInteractionCategory,
} from '../../ports/commercial-intake-policy';
import { encodeEvidenceCursor, evidencePageRequest } from './evidence-cursor';
import {
  buildConversationMessageFromRow, mergeConversationMetadataFromRow, resolveMessageTimeFields,
  upsertCanonicalConversationMessage, type GroupedConversationRow,
} from './pg-source-integration.helpers';
import { rebuildConversationHeads, type ConversationHeadRebuildResult } from './pg-conversation-head.helper';
import { PostgresService, type SqlExecutor } from '../postgres/postgres.service';
import { toEnvelope, type EnvelopeDbRow } from '../postgres/repositories/pilot-persistence.types';
import type { SourceReceiptIntakeObserver } from '../attention/attention-receipt-intake-observer';

type ConnectionRow = {
  id: string; workspace_id: string; provider: SourceConnection['provider']; route: SourceConnection['route'];
  page_id: string; page_name?: string | null; page_platform?: string | null; page_avatar_url?: string | null;
  status: SourceConnection['status'];
};
type ReceiptRow = {id:string;connection_id:string;receipt_id:string;lead_id:string|null;envelope_id:string|null;disposition:Exclude<SourceReceipt['disposition'],'receipt_duplicate'>;quarantine_reason:SourceReceipt['quarantineReason'];observation:Omit<SourceObservation,'rawPayload'>;receipt_digest:ContentDigest;event_id:string|null;revision:string|null};
function connection(r: ConnectionRow): SourceConnection {
  const health = classifySourceConnection(r.provider, r.route);
  if (!health) throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
  return {
    id: r.id, workspaceId: r.workspace_id, provider: r.provider, route: r.route, pageId: r.page_id,
    ...(r.page_name ? { pageName: r.page_name } : {}),
    ...(r.page_platform ? { pagePlatform: r.page_platform } : {}),
    ...(r.page_avatar_url ? { pageAvatarUrl: r.page_avatar_url } : {}),
    status: r.status, health,
  };
}
const receipt = (r:ReceiptRow, duplicate=false):SourceReceipt => ({receiptId:r.receipt_id,connectionId:r.connection_id,leadId:r.lead_id,envelopeId:r.envelope_id,disposition:duplicate?'receipt_duplicate':r.disposition,quarantineReason:r.quarantine_reason,verification:'UNVERIFIED',completeness:'UNKNOWN'});
const fail = (code:string,status=409):never=>{throw new SourceIntegrationError(code,status);};
const providerToNativeSystem = (provider?: SourceConnection['provider']) =>
  provider === 'pancake' ? 'pancake' : provider === 'meta-page' ? 'meta' : provider === 'zalo-personal' ? 'zalo-personal' : provider === 'zalo-oa' ? 'zalo-oa' : null;
const nativeSystemToProvider = (system: string | null | undefined): SourceConnection['provider'] | null =>
  system === 'pancake' ? 'pancake' : system === 'meta' ? 'meta-page' : system === 'zalo-personal' ? 'zalo-personal' : system === 'zalo-oa' ? 'zalo-oa' : null;
const uuid = (value:string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const pancakeInboxBinding = (connectorParam: number) => `
  JOIN connector_credential cc ON cc.workspace_id=c.workspace_id AND cc.connection_id=c.id
    AND cc.resource_id=c.page_id AND cc.connector_id=ANY($${connectorParam}::text[])
    AND ((cc.connector_id='pancake-page-token-api' AND cc.auth_strategy='page-access-token')
      OR (cc.connector_id='pancake-remote-mcp' AND cc.auth_strategy IN ('api-key', 'mcp-token')))
    AND cc.state='active' AND cc.revoked_at IS NULL AND cc.ciphertext IS NOT NULL
    AND (cc.expires_at IS NULL OR cc.expires_at > statement_timestamp())
    AND 'read'=ANY(cc.allowed_capabilities) AND 'live'=ANY(cc.allowed_execution_modes)
`;
// Retained Inbox observations remain visible after token expiry or local pause.
// Acquisition eligibility is enforced by pancakeInboxBinding above. Historical
// reads use the durable connection/resource/connector relationship only.
const retainedPancakeInboxBinding = (connectorParam: number) => `
  JOIN connector_credential cc ON cc.workspace_id=c.workspace_id AND cc.connection_id=c.id
    AND cc.resource_id=c.page_id AND cc.connector_id=ANY($${connectorParam}::text[])
    AND ((cc.connector_id='pancake-page-token-api' AND cc.auth_strategy='page-access-token')
      OR (cc.connector_id='pancake-remote-mcp' AND cc.auth_strategy IN ('api-key', 'mcp-token')))
`;
const activePancakeInboxConnection = "c.provider='pancake' AND c.route='pancake-page-api' AND c.status='active'";
const retainedPancakeInboxConnection = "c.provider='pancake' AND c.route='pancake-page-api'";
const scopedPancakeReceipts = (connectorParam: number) => `scoped_receipts AS NOT MATERIALIZED (
  SELECT r.* FROM source_connection c ${retainedPancakeInboxBinding(connectorParam)}
  JOIN source_receipt r ON r.workspace_id=c.workspace_id AND r.connection_id=c.id
    AND r.native_system='pancake' AND r.page_id=c.page_id AND r.conversation_id IS NOT NULL
  JOIN commercial_envelope bound ON bound.workspace_id=r.workspace_id AND bound.id=r.envelope_id
    AND bound.connection=c.id::text AND bound.is_synthetic=false
    AND bound.raw_payload #>> '{original,connector}' = ANY($${connectorParam}::text[])
  WHERE c.workspace_id=$1 AND ${retainedPancakeInboxConnection}
    AND r.observation->>'provider'=c.provider AND r.observation->>'route'=c.route
    AND r.observation->>'accountId'=c.page_id
    AND r.observation->>'sourceAuthority'='authorized_live_api'
    AND r.observation->'synthetic'='false'::jsonb
), `;
async function audit(tx:SqlExecutor,ctx:AuthContext,id:string,event:string,value:unknown) {
  await tx.query(`INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,event_type,new_value) VALUES('source-integration',$1,$2,$3,$4,$5::jsonb)`,[id,ctx.workspaceId,ctx.userId,event,JSON.stringify(value)]);
}
/** One existing PostgreSQL transaction boundary for accepted raw evidence, lead seed and receipts. */
export class PgSourceIntegrationStore implements SourceIntegrationStore {
  constructor(
    private readonly db:PostgresService,
    private readonly receiptObserver?: SourceReceiptIntakeObserver,
  ) {}
  async getConnection(workspaceId:string,id:string):Promise<SourceConnection|null> {
    if(!uuid(id))return null;
    const row=(await this.db.query<ConnectionRow>('SELECT * FROM source_connection WHERE workspace_id=$1 AND id=$2::uuid',[workspaceId,id])).rows[0];
    return row?connection(row):null;
  }
  async createConnection(ctx: AuthContext, input: CreateSourceConnectionInput) {
    const health = classifySourceConnection(input.provider, input.route);
    if (!health) return fail('INPUT_INVALID', 400);
    const meta = [
      typeof input.pageName === 'string' && input.pageName.trim() ? input.pageName.trim().slice(0, 256) : null,
      typeof input.pagePlatform === 'string' && input.pagePlatform.trim() ? input.pagePlatform.trim().slice(0, 64) : null,
      typeof input.pageAvatarUrl === 'string' && input.pageAvatarUrl.trim() ? input.pageAvatarUrl.trim().slice(0, 1024) : null,
    ];
    const isSyntheticRoute = input.route.endsWith('-synthetic');
    return this.db.withTransaction(async (tx) => {
      if (!isSyntheticRoute) {
        const existing = await tx.query<ConnectionRow>(
          `SELECT * FROM source_connection
            WHERE workspace_id=$1 AND provider=$2 AND route=$3 AND page_id=$4 AND status='active'
            ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`,
          [ctx.workspaceId, input.provider, input.route, input.pageId],
        );
        if (existing.rows[0]) {
          const reusedId = existing.rows[0].id;
          const hasMeta = meta.some((v) => v !== null);
          const updated = hasMeta
            ? await tx.query<ConnectionRow>(
              `UPDATE source_connection
                  SET page_name=COALESCE($3,page_name),
                      page_platform=COALESCE($4,page_platform),
                      page_avatar_url=COALESCE($5,page_avatar_url)
                WHERE workspace_id=$1 AND id=$2::uuid RETURNING *`,
              [ctx.workspaceId, reusedId, ...meta],
            )
            : existing;
          await audit(tx, ctx, reusedId, 'source.connection.reused', { provider: input.provider, route: input.route, health });
          return connection(updated.rows[0]);
        }
      }
      const id = randomUUID();
      const hasMeta = meta.some((v) => v !== null);
      const rows = hasMeta
        ? await tx.query<ConnectionRow>(
          `INSERT INTO source_connection(id,workspace_id,provider,route,page_id,page_name,page_platform,page_avatar_url,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'active') RETURNING *`,
          [id, ctx.workspaceId, input.provider, input.route, input.pageId, ...meta],
        )
        : await tx.query<ConnectionRow>(
          `INSERT INTO source_connection(id,workspace_id,provider,route,page_id,status) VALUES($1,$2,$3,$4,$5,'active') RETURNING *`,
          [id, ctx.workspaceId, input.provider, input.route, input.pageId],
        );
      await audit(tx, ctx, id, 'source.connection.created', { provider: input.provider, route: input.route, health });
      return connection(rows.rows[0]);
    });
  }
  async updateConnectionMetadata(ctx: AuthContext, id: string, meta: SourceConnectionMetadataUpdate): Promise<SourceConnection | null> {
    if (!uuid(id)) return null;
    const rows = await this.db.query<ConnectionRow>(
      `UPDATE source_connection SET page_name=COALESCE($3,page_name), page_platform=COALESCE($4,page_platform), page_avatar_url=COALESCE($5,page_avatar_url) WHERE workspace_id=$1 AND id=$2::uuid RETURNING *`,
      [
        ctx.workspaceId, id,
        typeof meta.pageName === 'string' && meta.pageName.trim() ? meta.pageName.trim().slice(0, 256) : null,
        typeof meta.pagePlatform === 'string' && meta.pagePlatform.trim() ? meta.pagePlatform.trim().slice(0, 64) : null,
        typeof meta.pageAvatarUrl === 'string' && meta.pageAvatarUrl.trim() ? meta.pageAvatarUrl.trim().slice(0, 1024) : null,
      ],
    );
    return rows.rows[0] ? connection(rows.rows[0]) : null;
  }
  async revokeConnection(ctx:AuthContext,id:string) {
    return this.db.withTransaction(async tx=>{
      const rows=await tx.query<ConnectionRow>(`UPDATE source_connection SET status='revoked',revoked_at=COALESCE(revoked_at,now()) WHERE workspace_id=$1 AND id::text=$2 RETURNING *`,[ctx.workspaceId,id]);
      if(!rows.rows[0])return fail('CONNECTION_NOT_FOUND',404);
      await audit(tx,ctx,id,'source.connection.revoked',{status:'revoked'});
      return connection(rows.rows[0]);
    });
  }
  async listConnections(workspaceId:string, options?: { readonly limit?: number; readonly offset?: number }) {
    const safeLimit = Math.min(Math.max(Math.trunc(options?.limit ?? 100), 1), 1000);
    const safeOffset = Math.max(Math.trunc(options?.offset ?? 0), 0);
    const rows=await this.db.query<ConnectionRow & {receipt_count:number;quarantine_count:number;last_receipt_at:Date|string|null;resolved_page_name:string|null;resolved_page_platform:string|null;resolved_page_avatar_url:string|null}>(`
      WITH page AS MATERIALIZED (SELECT * FROM source_connection WHERE workspace_id=$1 ORDER BY created_at,id LIMIT $2 OFFSET $3)
      SELECT c.*, r.*,
        COALESCE(
          NULLIF(BTRIM(c.page_name), ''),
          meta.display_name,
          aem.entity_name
        ) AS resolved_page_name,
        COALESCE(
          NULLIF(BTRIM(c.page_platform), ''),
          meta.platform
        ) AS resolved_page_platform,
        COALESCE(
          NULLIF(BTRIM(c.page_avatar_url), ''),
          meta.avatar_url
        ) AS resolved_page_avatar_url
      FROM page c
      CROSS JOIN LATERAL (
        SELECT count(*) FILTER(WHERE COALESCE(message_id,'') NOT LIKE 'conv-meta:%')::int AS receipt_count,
               count(*) FILTER(WHERE quarantine_reason IS NOT NULL)::int AS quarantine_count,
               max(created_at) AS last_receipt_at
          FROM source_receipt WHERE workspace_id=c.workspace_id AND connection_id=c.id
      ) r
      LEFT JOIN LATERAL (
        SELECT NULLIF(BTRIM(COALESCE(idr.display_name, irb.display_name, '')), '') AS display_name,
               NULLIF(BTRIM(COALESCE(idr.metadata_json->>'platform', idr.metadata_json->>'channel', '')), '') AS platform,
               NULLIF(BTRIM(COALESCE(idr.metadata_json->>'avatarUrl', '')), '') AS avatar_url
          FROM integration_resource_binding irb
          LEFT JOIN integration_discovered_resource idr
            ON idr.workspace_id=irb.workspace_id AND idr.parent_account_id=irb.parent_account_id AND idr.resource_id=irb.resource_id
         WHERE irb.workspace_id=c.workspace_id AND irb.source_connection_id=c.id
         ORDER BY irb.created_at DESC LIMIT 1
      ) meta ON TRUE
      LEFT JOIN LATERAL (
        SELECT NULLIF(BTRIM(entity_name), '') AS entity_name
          FROM ads_entity_metadata
         WHERE workspace_id=c.workspace_id AND entity_level='account'
           AND (entity_id=c.page_id OR entity_id=regexp_replace(c.page_id, '^act_', ''))
         ORDER BY updated_at DESC LIMIT 1
      ) aem ON TRUE
      ORDER BY c.created_at,c.id`,[workspaceId, safeLimit, safeOffset]);
    return rows.rows.map(r=>({
      ...connection({
        ...r,
        page_name: r.resolved_page_name ?? r.page_name,
        page_platform: r.resolved_page_platform ?? r.page_platform,
        page_avatar_url: r.resolved_page_avatar_url ?? r.page_avatar_url,
      }),
      delivery:{receiptCount:r.receipt_count,quarantineCount:r.quarantine_count,
        lastReceiptAt:r.last_receipt_at===null?null:new Date(r.last_receipt_at).toISOString()},
    }));
  }
  async rebuildConversationHeads(
    workspaceId?: string,
    options?: { readonly batchSize?: number; readonly onBatchCommitted?: (batchIndex: number, batchKeysCount: number) => Promise<void> | void },
  ): Promise<ConversationHeadRebuildResult> {
    return rebuildConversationHeads(this.db, workspaceId, options);
  }
  async intake(ctx:AuthContext,connectionId:string,o:SourceObservation,options:{claimResponsibility:boolean;retainWithoutLead?:boolean}={claimResponsibility:false}):Promise<SourceReceipt> {
    return this.db.withTransaction(async tx=>{
      const c=(await tx.query<ConnectionRow>('SELECT * FROM source_connection WHERE workspace_id=$1 AND id::text=$2 FOR UPDATE',[ctx.workspaceId,connectionId])).rows[0];
      if(!c)return fail('CONNECTION_NOT_FOUND',404);
      if(c.status!=='active')return fail('CONNECTION_REVOKED',403);
      if(c.provider!==o.provider || c.route!==o.route || c.page_id!==o.accountId)return fail('SOURCE_SCOPE_MISMATCH',403);
      const health = classifySourceConnection(c.provider, c.route);
      const synthetic = health === 'SYNTHETIC_ONLY' && isSyntheticConversationRoute(c.route)
        && o.synthetic === true && o.sourceAuthority === 'synthetic_fixture';
      const live = health === 'LIVE_READ_ONLY' && isLiveConversationRoute(c.route)
        && o.synthetic === false && o.sourceAuthority === 'authorized_live_api';
      if (!synthetic && !live) return fail('SOURCE_SCOPE_MISMATCH',403);
      const { observedAt: _observedAt, ...stableForDigest } = o;
      const serialized=canonicalizePayload(stableForDigest);
      const prior=(await tx.query<ReceiptRow>('SELECT * FROM source_receipt WHERE workspace_id=$1 AND connection_id=$2 AND receipt_id=$3',[ctx.workspaceId,c.id,o.receiptId])).rows[0];
      if(prior) {
        if(contentDigester().matches(ctx.workspaceId,'receipt',serialized,prior.receipt_digest)!==true) {
          // Allow idempotent re-sync of Pancake receipts when immutable message facts are identical
          // and only mutable conversation-level enrichment inside rawPayload.original/displayName evolved.
          let immutableMatch = false;
          if (o.provider === 'pancake' && prior.envelope_id) {
            const priorEnvRow = (await tx.query<EnvelopeDbRow>('SELECT * FROM commercial_envelope WHERE id=$1 AND workspace_id=$2', [prior.envelope_id, ctx.workspaceId])).rows[0];
            if (priorEnvRow) {
              const priorRaw = toEnvelope(priorEnvRow).rawPayload as Record<string, unknown>;
              const priorObs = prior.observation as Record<string, unknown>;
              const coreOf = (obs: Record<string, unknown>, raw: Record<string, unknown>) =>
                canonicalizePayload([
                  obs.provider ?? null,
                  obs.route ?? null,
                  obs.accountId ?? null,
                  obs.native ?? null,
                  obs.lifecycle ?? null,
                  obs.occurredAt ?? null,
                  raw.utterance ?? null,
                  raw.speaker ?? null,
                ]);
              immutableMatch = coreOf(priorObs, priorRaw) === coreOf(o as unknown as Record<string, unknown>, o.rawPayload as unknown as Record<string, unknown>);
            }
          }
          if (!immutableMatch) return fail('RECEIPT_COLLISION');
          // GR-D03: Persist evolved mutable conversation context monotonically without mutating immutable receipt core
          if (o.native.conversationId) {
            const rawObj = (o.rawPayload && typeof o.rawPayload === 'object' ? o.rawPayload : {}) as Record<string, unknown>;
            const origObj = (rawObj.original && typeof rawObj.original === 'object' ? rawObj.original : {}) as Record<string, unknown>;
            const effAt = o.occurredAt && /^\d{4}-\d{2}-\d{2}T/.test(o.occurredAt) ? o.occurredAt : new Date().toISOString();
            const tagsArr = Array.isArray(origObj.tags)
              ? origObj.tags.map((t) => (typeof t === 'string' ? t.trim() : typeof (t as Record<string, unknown>)?.text === 'string' ? String((t as Record<string, unknown>).text).trim() : '')).filter(Boolean)
              : [];
            const assigneesJson = Array.isArray(origObj.currentAssignUsers) ? JSON.stringify(origObj.currentAssignUsers) : '[]';
            const seenVal = typeof origObj.seen === 'boolean' ? origObj.seen : null;
            const dispVal = typeof o.displayName === 'string' && o.displayName.trim() ? o.displayName.trim() : null;
            const removedVal = origObj.isRemoved === true || o.lifecycle === 'deletion-labelled';
            await tx.query(
              `INSERT INTO conversation_mutable_context (
                 workspace_id, native_system, page_id, conversation_id, last_occurred_at,
                 display_name, seen, tags, assignees, observed_connection_ids, is_removed, updated_at
               ) VALUES ($1,$2,$3,$4,$5::timestamptz,$6,$7,$8::text[],$9::jsonb,ARRAY[$10::uuid],$11,now())
               ON CONFLICT (workspace_id, native_system, page_id, conversation_id) DO UPDATE SET
                 last_occurred_at = GREATEST(conversation_mutable_context.last_occurred_at, EXCLUDED.last_occurred_at),
                 display_name = CASE WHEN EXCLUDED.last_occurred_at >= conversation_mutable_context.last_occurred_at AND EXCLUDED.display_name IS NOT NULL THEN EXCLUDED.display_name ELSE conversation_mutable_context.display_name END,
                 seen = CASE WHEN EXCLUDED.last_occurred_at >= conversation_mutable_context.last_occurred_at AND EXCLUDED.seen IS NOT NULL THEN EXCLUDED.seen ELSE conversation_mutable_context.seen END,
                 tags = CASE WHEN EXCLUDED.last_occurred_at >= conversation_mutable_context.last_occurred_at THEN EXCLUDED.tags ELSE conversation_mutable_context.tags END,
                 assignees = CASE WHEN EXCLUDED.last_occurred_at >= conversation_mutable_context.last_occurred_at THEN EXCLUDED.assignees ELSE conversation_mutable_context.assignees END,
                 observed_connection_ids = ARRAY(SELECT DISTINCT x FROM unnest(conversation_mutable_context.observed_connection_ids || EXCLUDED.observed_connection_ids) AS x),
                 is_removed = CASE WHEN EXCLUDED.last_occurred_at >= conversation_mutable_context.last_occurred_at THEN EXCLUDED.is_removed ELSE conversation_mutable_context.is_removed END,
                 updated_at = now()`,
              [ctx.workspaceId, o.native.system ?? '', o.native.pageId ?? '', o.native.conversationId, effAt, dispVal, seenVal, tagsArr, assigneesJson, c.id, removedVal],
            );
          }
          await audit(tx, ctx, prior.id, 'source.conversation_context.evolved', {
            receiptId: prior.receipt_id, route: o.route, conversationId: o.native.conversationId,
          });
        }
        return receipt(prior,true);
      }
      const n=o.native;
      const known=!!(n.system && n.pageId && n.messageId);
      let leadId:string|null=null,envelopeId:string|null=null;
      let disposition:ReceiptRow['disposition']='unknown';
      let quarantineReason: 'UNKNOWN_NATIVE_ID' | 'MISSING_CONVERSATION_ID' | null = known ? null : 'UNKNOWN_NATIVE_ID';
      let sameEventRedelivery=false;
      if(known) {
        const args=[ctx.workspaceId,n.system,n.pageId,n.messageId];
        if(n.eventId!==null) {
          await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['source-event',ctx.workspaceId,n.system,n.pageId,n.eventId,n.revision])]);
          const events=await tx.query(`SELECT 1 FROM source_receipt WHERE workspace_id=$1 AND native_system=$2 AND page_id=$3 AND event_id=$4
            AND revision IS NOT DISTINCT FROM $5 AND message_id IS DISTINCT FROM $6 LIMIT 1`,[ctx.workspaceId,n.system,n.pageId,n.eventId,n.revision,n.messageId]);
          if(events.rows.length)return fail('NATIVE_EVENT_COLLISION');
        }
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['source-message',...args])]);
        if(n.conversationId!==null) {
          const conflict=await tx.query(`SELECT 1 FROM source_receipt WHERE workspace_id=$1 AND native_system=$2 AND page_id=$3 AND message_id=$4
            AND conversation_id IS NOT NULL AND conversation_id<>$5 LIMIT 1`,[...args,n.conversationId]);
          if(conflict.rows.length)return fail('NATIVE_OBJECT_COLLISION');
        }
        // Same explicit event/revision means immutable observation identity, never a text identity merge.
        const sameEvent=n.eventId===null?undefined:(await tx.query<ReceiptRow>(`SELECT * FROM source_receipt WHERE workspace_id=$1 AND native_system=$2 AND page_id=$3 AND message_id=$4
          AND event_id=$5 AND revision IS NOT DISTINCT FROM $6 ORDER BY created_at,id LIMIT 1`,[...args,n.eventId,n.revision])).rows[0];
        if(sameEvent) {
          sameEventRedelivery=true;
          const existing=(await tx.query<EnvelopeDbRow>('SELECT * FROM commercial_envelope WHERE id=$1',[sameEvent.envelope_id])).rows[0];
          const a=toEnvelope(existing).rawPayload as Record<string,unknown>;
          // Original route-specific fabricated payloads may differ. Compare normalized source content + label/time.
          const stable=(value:SourceObservation)=>canonicalizePayload([value.rawPayload.utterance,value.rawPayload.speaker,value.lifecycle,value.occurredAt]);
          const previous={...sameEvent.observation,rawPayload:a} as unknown as SourceObservation;
          if(stable(previous)!==stable(o))return fail('NATIVE_EVENT_COLLISION');
        }
        const mapped=(await tx.query<{lead_id:string}>(`SELECT lead_id FROM source_native_message WHERE workspace_id=$1 AND native_system=$2 AND page_id=$3 AND message_id=$4`,args)).rows[0];
        const acquisitionMode=o.synthetic?'imported_record':'automatic_observation';
        const acquisitionSource=o.synthetic?'manual':'system';
        const env=createEnvelope({workspaceId:ctx.workspaceId,connection:c.id,externalRecordId:o.receiptId,externalEventType:o.lifecycle,sourceCapturedAt:o.observedAt,rawPayload:o.rawPayload,isSynthetic:o.synthetic,acquisitionMode,acquisitionSource});
        envelopeId=env.envelopeId;
        await tx.query(`INSERT INTO commercial_envelope(id,schema_version,workspace_id,connection,external_record_id,external_event_type,source_captured_at,ingested_at,raw_payload,raw_payload_hash,raw_payload_digest,mapping_status,is_synthetic,acquisition_mode,acquisition_source)
          VALUES($1,1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,'mapped',$11,$12,$13)`,[env.envelopeId,ctx.workspaceId,c.id,o.receiptId,o.lifecycle,env.sourceCapturedAt,env.ingestedAt,JSON.stringify(env.rawPayload),env.rawPayloadHash,JSON.stringify(env.rawPayloadDigest),o.synthetic,acquisitionMode,acquisitionSource]);
        if(mapped) {leadId=mapped.lead_id;disposition=n.eventId!==null && !sameEvent?'distinct_event':'object_aligned';}
        else {
          // P03 ID01: Central Commercial Intake Policy inside the ingestion transaction on ALL live & pipeline routes!
          const orig = o.rawPayload.original && typeof o.rawPayload.original === 'object' && !Array.isArray(o.rawPayload.original)
            ? (o.rawPayload.original as Record<string, unknown>)
            : null;
          const connectorName = typeof orig?.connector === 'string' ? orig.connector : null;
          const rawCategory = typeof orig?.interactionCategory === 'string' ? orig.interactionCategory : null;
          const interactionCategory: CommercialInteractionCategory =
            rawCategory === 'sales_inquiry' || rawCategory === 'customer_service' || rawCategory === 'support_ticket' || rawCategory === 'order_follow_up'
              ? rawCategory
              : 'unknown';
          const isAutomatedPipelineActor =
            ctx.userId.startsWith('sync-worker:') || ctx.userId.startsWith('fabricated-service:');
          const isExplicitStrictSynthetic =
            orig?.commercialIntakePolicy === 'strict' ||
            rawCategory !== null ||
            orig?.hasExplicitCommercialTrigger === false ||
            orig?.noCommercialLeadSeed === true ||
            options.retainWithoutLead === true;
          const isLegacyDirectSyntheticFixture =
            o.synthetic === true && !isAutomatedPipelineActor && !isExplicitStrictSynthetic;

          if (isLegacyDirectSyntheticFixture) {
            // Preserve legacy R4.11-R4.16 direct synthetic test fixtures without relaxing live, worker, webhook, or strict intake policy.
            const reuseLegacyPancakeLead =
              n.conversationId !== null && n.system === 'pancake' &&
              (connectorName === 'pancake-page-token-api' || connectorName === 'pancake-remote-mcp');
            let legacyExistingLeadId: string | null = null;
            if (reuseLegacyPancakeLead) {
              await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['source-conversation',ctx.workspaceId,n.system,n.pageId,n.conversationId])]);
              const existingConv = (await tx.query<{lead_id:string}>(`SELECT lead_id FROM source_receipt WHERE workspace_id=$1 AND native_system=$2 AND page_id=$3 AND conversation_id=$4 AND lead_id IS NOT NULL ORDER BY created_at,id LIMIT 1`,[ctx.workspaceId,n.system,n.pageId,n.conversationId])).rows[0];
              legacyExistingLeadId = existingConv?.lead_id ?? null;
            }
            if (legacyExistingLeadId) {
              leadId = legacyExistingLeadId;
              disposition = 'object_aligned';
              await tx.query(`INSERT INTO source_native_message(workspace_id,native_system,page_id,message_id,lead_id) VALUES($1,$2,$3,$4,$5)`,[...args,leadId]);
            } else {
              const lead=createLead({workspaceId:ctx.workspaceId,displayName:o.displayName,conversationSource:n.system==='zalo-personal'?'zalo-personal:account':`${n.system}:page`});leadId=lead.id;disposition='stored';
              await tx.query(`INSERT INTO lead(id,workspace_id,display_name,conversation_source,attribution,status,created_at,owner_user_id,source_envelope_id) VALUES($1,$2,$3,$4,'unknown','New',$5,$6,$7)`,[lead.id,ctx.workspaceId,lead.displayName,lead.conversationSource,lead.createdAt,options.claimResponsibility?ctx.userId:null,envelopeId]);
              await tx.query(`INSERT INTO source_native_message(workspace_id,native_system,page_id,message_id,lead_id) VALUES($1,$2,$3,$4,$5)`,[...args,leadId]);
              await audit(tx,ctx,lead.id,'source.lead.seeded',{leadId,envelopeId,owner:options.claimResponsibility?ctx.userId:null,explicitAdminClaim:options.claimResponsibility,attribution:'unknown',synthetic:true,intakePolicyAction:'legacy_synthetic_fixture'});
            }
          } else {
            const existingClosedLeadIds: string[] = [];
            let existingOpenLeadId: string | null = null;
            if (n.conversationId !== null) {
              await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['source-conversation',ctx.workspaceId,n.system,n.pageId,n.conversationId])]);
              const priorLeads = await tx.query<{ lead_id: string; status: string }>(
                `SELECT DISTINCT ON (l.id) l.id::text AS lead_id, l.status
                   FROM source_receipt r
                   JOIN lead l ON l.workspace_id=r.workspace_id AND l.id=r.lead_id
                  WHERE r.workspace_id=$1 AND r.native_system=$2 AND r.page_id=$3 AND r.conversation_id=$4 AND r.lead_id IS NOT NULL
                  ORDER BY l.id, r.created_at ASC`,
                [ctx.workspaceId, n.system, n.pageId, n.conversationId],
              );
              for (const row of priorLeads.rows) {
                if (row.status === 'Won' || row.status === 'Lost') existingClosedLeadIds.push(row.lead_id);
                else if (!existingOpenLeadId) existingOpenLeadId = row.lead_id;
              }
            }
            // Live ingress NEVER trusts caller-supplied sales_inquiry/strict markers or auto-seeds without server-verified trigger.
            const hasVerifiedTrigger = o.synthetic
              ? (orig?.hasExplicitCommercialTrigger === true || (orig?.commercialIntakePolicy === 'strict' && interactionCategory === 'sales_inquiry'))
              : orig?.commercialTriggerVerified === true;
            const existingCustomerId = typeof orig?.existingCustomerId === 'string'
              ? orig.existingCustomerId
              : typeof orig?.customerId === 'string'
                ? orig.customerId
                : null;
            const decision = evaluateCommercialIntakePolicy({
              workspaceId: ctx.workspaceId,
              nativeSystem: n.system,
              pageId: n.pageId,
              conversationId: n.conversationId,
              messageId: n.messageId,
              interactionCategory,
              hasExplicitCommercialTrigger: hasVerifiedTrigger,
              existingOpenLeadId,
              existingClosedLeadIds,
              existingCustomerId,
              hasAmbiguousDuplicateCandidates: orig?.hasAmbiguousDuplicateCandidates === true,
              allowAutoSeedWithoutCommercialTrigger: false,
            });
            if (decision.action === 'align_existing_lead' && decision.targetLeadId) {
              leadId = decision.targetLeadId;
              disposition = 'object_aligned';
              await tx.query(`INSERT INTO source_native_message(workspace_id,native_system,page_id,message_id,lead_id) VALUES($1,$2,$3,$4,$5)`,[...args,leadId]);
            } else if (decision.createsNewLead) {
              const lead=createLead({workspaceId:ctx.workspaceId,displayName:o.displayName,conversationSource:n.system==='zalo-personal'?'zalo-personal:account':`${n.system}:page`});leadId=lead.id;disposition='stored';
              await tx.query(`INSERT INTO lead(id,workspace_id,display_name,conversation_source,attribution,status,created_at,owner_user_id,source_envelope_id) VALUES($1,$2,$3,$4,'unknown','New',$5,$6,$7)`,[lead.id,ctx.workspaceId,lead.displayName,lead.conversationSource,lead.createdAt,options.claimResponsibility?ctx.userId:null,envelopeId]);
              await tx.query(`INSERT INTO source_native_message(workspace_id,native_system,page_id,message_id,lead_id) VALUES($1,$2,$3,$4,$5)`,[...args,leadId]);
              await audit(tx,ctx,lead.id,'source.lead.seeded',{leadId,envelopeId,owner:options.claimResponsibility?ctx.userId:null,explicitAdminClaim:options.claimResponsibility,attribution:'unknown',synthetic:o.synthetic,intakePolicyAction:decision.action});
            } else if (decision.action === 'quarantine_missing_identity') {
              // GR-D03: Enforce quarantine contract when conversationId is missing; remove transient unlinked envelope
              leadId = null;
              disposition = 'unknown';
              quarantineReason = 'MISSING_CONVERSATION_ID';
              if (envelopeId) {
                await tx.query('DELETE FROM commercial_envelope WHERE workspace_id=$1 AND id=$2', [ctx.workspaceId, envelopeId]);
                envelopeId = null;
              }
              await audit(tx, ctx, c.id, 'source.receipt.quarantined_missing_identity', { receiptId: o.receiptId, reason: decision.reason });
            } else {
              // Retain conversation & evidence WITHOUT fabricating a commercial Lead!
              leadId = null;
              disposition = 'conversation_only';
              await audit(tx,ctx,envelopeId,'source.conversation.retained_without_lead',{envelopeId,conversationId:n.conversationId,intakePolicyAction:decision.action,reason:decision.reason});
            }
          }
        }
      }
      const {rawPayload:_raw,...metadata}=o;
      const id=randomUUID();
      const result=await tx.query<ReceiptRow>(`INSERT INTO source_receipt(id,workspace_id,connection_id,receipt_id,native_system,page_id,conversation_id,message_id,event_id,revision,lead_id,envelope_id,observation,receipt_digest,disposition,quarantine_reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15,$16) RETURNING *`,[id,ctx.workspaceId,c.id,o.receiptId,n.system,n.pageId,n.conversationId,n.messageId,n.eventId,n.revision,leadId,envelopeId,JSON.stringify(metadata),JSON.stringify(contentDigester().digest(ctx.workspaceId,'receipt',serialized)),disposition,quarantineReason]);
      await audit(tx,ctx,id,'source.receipt.appended',{leadId,envelopeId,disposition,verification:'UNVERIFIED'});
      const appended=receipt(result.rows[0]);
      if(this.receiptObserver) {
        await this.receiptObserver.onReceiptAppendedInTx(tx,{
          ctx,
          connectionId:c.id,
          observation:o,
          receipt:appended,
          sameEventRedelivery,
        });
      }
      return appended;
    });
  }
  async evidence(workspaceId:string,leadId:string,actorId:string):Promise<readonly SourceEvidence[]> {
    return this.db.withTransaction(async tx=>{
      const rows=await tx.query<ReceiptRow & {envelope:EnvelopeDbRow}>(`SELECT r.*,to_jsonb(e) AS envelope FROM source_receipt r JOIN commercial_envelope e ON e.id=r.envelope_id AND e.workspace_id=r.workspace_id WHERE r.workspace_id=$1 AND r.lead_id::text=$2 ORDER BY r.created_at,r.id LIMIT 100`,[workspaceId,leadId]);
      await audit(tx,{workspaceId,userId:actorId,role:'viewer',isDemo:false},leadId,'source.evidence.accessed',{count:rows.rows.length});
      return rows.rows.map(r=>({receipt:receipt(r),observation:r.observation,envelope:toEnvelope(r.envelope)}));
    });
  }
  async evidencePage(workspaceId:string,leadId:string,actorId:string,options:SourceEvidencePageOptions={}) {
    const {limit,position}=evidencePageRequest(workspaceId,leadId,options);
    if(!uuid(leadId))return fail('INPUT_INVALID',400);
    return this.db.withTransaction(async tx=>{
      const rows=await tx.query<ReceiptRow & {envelope:EnvelopeDbRow;cursor_time:string}>(`SELECT r.*,to_jsonb(e) AS envelope,
        to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time
        FROM source_receipt r JOIN commercial_envelope e ON e.id=r.envelope_id AND e.workspace_id=r.workspace_id
        WHERE r.workspace_id=$1 AND r.lead_id=$2::uuid
        ${position?'AND (r.created_at,r.id)>($3::timestamptz,$4::uuid)':''}
        ORDER BY r.created_at,r.id LIMIT $${position?5:3}`,
        position?[workspaceId,leadId,position.time,position.id,limit+1]:[workspaceId,leadId,limit+1]);
      const selected=rows.rows.slice(0,limit),last=selected.at(-1);
      await audit(tx,{workspaceId,userId:actorId,role:'viewer',isDemo:false},leadId,'source.evidence.accessed',{count:selected.length});
      return {items:selected.map(r=>({receipt:receipt(r),observation:r.observation,envelope:toEnvelope(r.envelope)})),
        nextCursor:rows.rows.length>limit && last?encodeEvidenceCursor(workspaceId,leadId,{time:last.cursor_time,id:last.id}):null};
    });
  }
  async recordConversationContextAccess(ctx: AuthContext, scope: { conversationId: string; connectionId: string; pageId: string | null; provider: string | null }, count: number): Promise<void> {
    await this.db.withTransaction(async tx => {
      const connection = await tx.query(
        "SELECT id FROM source_connection WHERE workspace_id=$1 AND id=$2 FOR SHARE",
        [ctx.workspaceId, scope.connectionId],
      );
      if (!connection.rowCount) return fail('CONVERSATION_NOT_FOUND',404);
      await audit(tx,ctx,scope.connectionId,'source.conversation_context.accessed',{
        conversationId:scope.conversationId,pageId:scope.pageId,provider:scope.provider,count,
      });
    });
  }
  async hasScopedPancakeInbox(workspaceId: string, connectors: readonly PancakeInboxConnector[]): Promise<boolean> {
    const result = await this.db.query<{ available: boolean }>(`
      SELECT EXISTS (SELECT 1 FROM source_connection c ${pancakeInboxBinding(2)}
        WHERE c.workspace_id=$1 AND ${activePancakeInboxConnection}) AS available
    `, [workspaceId, connectors]);
    return result.rows[0]?.available === true;
  }
  async hasRetainedPancakeInbox(workspaceId: string, connectors: readonly PancakeInboxConnector[]): Promise<boolean> {
    const result = await this.db.query<{ available: boolean }>(`SELECT EXISTS (
      SELECT 1 FROM source_connection c ${retainedPancakeInboxBinding(2)}
      JOIN source_receipt r ON r.workspace_id=c.workspace_id AND r.connection_id=c.id
        AND r.native_system='pancake' AND r.page_id=c.page_id AND r.conversation_id IS NOT NULL
      JOIN commercial_envelope e ON e.workspace_id=r.workspace_id AND e.id=r.envelope_id
        AND e.connection=c.id::text AND e.is_synthetic=false
        AND e.raw_payload #>> '{original,connector}' = ANY($2::text[])
      WHERE c.workspace_id=$1 AND ${retainedPancakeInboxConnection}
        AND r.observation->>'provider'=c.provider AND r.observation->>'route'=c.route
        AND r.observation->>'accountId'=c.page_id
        AND r.observation->>'sourceAuthority'='authorized_live_api'
        AND r.observation->'synthetic'='false'::jsonb
    ) AS available`, [workspaceId, connectors]);
    return result.rows[0]?.available === true;
  }

  async conversationPage(workspaceId:string,actorId:string,options:SourceConversationQuery={}):Promise<SourceConversationPage> {
    const limit=Math.min(Math.max(options.limit??20,1),100);
    const actorRole=options.actorRole;
    if(!actorRole || !['admin','manager','sales','viewer'].includes(actorRole)) return fail('FORBIDDEN',403);
    if(options.connectionId!==undefined&&!uuid(options.connectionId)) return fail('INPUT_INVALID',400);
    const nativeSystem=options.provider===undefined?undefined:providerToNativeSystem(options.provider);
    if(options.provider!==undefined&&nativeSystem===null) return fail('INPUT_INVALID',400);
    const scopedConnectors = options.scopedPancakeConnectors;
    const cursorScope=JSON.stringify([workspaceId,actorId,actorRole,options.conversationId??null,options.pageId??null,options.connectionId??null,options.provider??null,
      ...(scopedConnectors ? [scopedConnectors] : [])]);
    let position:null|{time:string;id:string}=null;
    if(options.cursor){try{const parsed=JSON.parse(Buffer.from(options.cursor,'base64url').toString('utf8'));if(parsed.scope!==cursorScope||typeof parsed.time!=='string'||typeof parsed.id!=='string')return fail('INPUT_INVALID',400);position=parsed;}catch{return fail('INPUT_INVALID',400);}}
    const isPrivilegedRole = actorRole === 'admin' || actorRole === 'manager';
    // P03 ID02 + GR-D06 + QA P1-3 (I-09): Latest append-only conversation_assignment row (never stale historical 'active' rows).
    const latestConvAssignClause = `EXISTS (SELECT 1 FROM (SELECT ca.assignee_user_id, ca.status FROM conversation_assignment ca WHERE ca.workspace_id=r.workspace_id AND ca.native_system=r.native_system AND ca.page_id=r.page_id AND ca.conversation_id=r.conversation_id ORDER BY ca.recorded_at DESC, ca.id DESC LIMIT 1) ca_lat WHERE ca_lat.assignee_user_id=$3 AND ca_lat.status='active')`;
    const staffLeadlessClause = `($2 = 'sales' AND r.quarantine_reason IS NULL AND r.lead_id IS NULL AND r.envelope_id IS NOT NULL AND COALESCE(sl.action,'') <> 'link' AND (e_auth.raw_payload #>> '{original,assigneeUserId}' = $3 OR EXISTS (SELECT 1 FROM workspace_resource_assignment wra WHERE wra.workspace_id=r.workspace_id AND wra.user_id=$3 AND wra.resource_kind='page' AND wra.resource_id=r.page_id AND wra.active=TRUE) OR ${latestConvAssignClause}))`;
    const staffLeadlessClauseRanked = `($2 = 'sales' AND r.quarantine_reason IS NULL AND r.lead_id IS NULL AND r.envelope_id IS NOT NULL AND COALESCE(sl1.action,'') <> 'link' AND (e.raw_payload #>> '{original,assigneeUserId}' = $3 OR EXISTS (SELECT 1 FROM workspace_resource_assignment wra WHERE wra.workspace_id=r.workspace_id AND wra.user_id=$3 AND wra.resource_kind='page' AND wra.resource_id=r.page_id AND wra.active=TRUE) OR ${latestConvAssignClause}))`;
    const rbacPredicateKeys = isPrivilegedRole
      ? `($2::text IN ('admin','manager') AND $3::text IS NOT NULL)`
      : `(${staffLeadlessClause} OR ((l.owner_user_id=$3 OR EXISTS (SELECT 1 FROM pilot_work_item aw WHERE aw.workspace_id=r.workspace_id AND aw.lead_id=l.id AND aw.actor=$3 AND aw.status IN ('proposed','accepted','open','awaiting-external'))) AND (COALESCE(sl.action,'') <> 'link' OR origin_l.owner_user_id=$3 OR EXISTS (SELECT 1 FROM pilot_work_item ow WHERE ow.workspace_id=r.workspace_id AND ow.lead_id=origin_l.id AND ow.actor=$3 AND ow.status IN ('proposed','accepted','open','awaiting-external')))))`;
    const rbacJoinsKeys = isPrivilegedRole
      ? ''
      : `LEFT JOIN commercial_envelope e_auth ON e_auth.id=r.envelope_id AND e_auth.workspace_id=r.workspace_id LEFT JOIN LATERAL (SELECT effective_lead_id,action FROM source_episode_link sl0 WHERE sl0.workspace_id=r.workspace_id AND sl0.connection_id=r.connection_id AND sl0.receipt_id=r.receipt_id ORDER BY sl0.version DESC LIMIT 1) sl ON TRUE LEFT JOIN lead l ON l.workspace_id=r.workspace_id AND l.id=CASE WHEN sl.action='link' THEN sl.effective_lead_id ELSE r.lead_id END LEFT JOIN lead origin_l ON origin_l.workspace_id=r.workspace_id AND origin_l.id=r.lead_id`;
    const rbacPredicateRanked = isPrivilegedRole
      ? 'TRUE'
      : `(${staffLeadlessClauseRanked} OR ((l.owner_user_id=$3 OR EXISTS (SELECT 1 FROM pilot_work_item aw WHERE aw.workspace_id=r.workspace_id AND aw.lead_id=l.id AND aw.actor=$3 AND aw.status IN ('proposed','accepted','open','awaiting-external'))) AND (COALESCE(sl1.action,'') <> 'link' OR origin_l.owner_user_id=$3 OR EXISTS (SELECT 1 FROM pilot_work_item ow WHERE ow.workspace_id=r.workspace_id AND ow.lead_id=origin_l.id AND ow.actor=$3 AND ow.status IN ('proposed','accepted','open','awaiting-external')))))`;
    const args:any[]=[workspaceId,actorRole,actorId],where=['r.workspace_id=$1','r.conversation_id IS NOT NULL',rbacPredicateKeys];
    const headWhere:string[]=['h.workspace_id=$1'];
    const receiptTable = scopedConnectors ? 'scoped_receipts' : 'source_receipt';
    let connectorParamIdx = 0;
    if (scopedConnectors) { args.push(scopedConnectors); connectorParamIdx = args.length; }
    const receiptScope = scopedConnectors ? scopedPancakeReceipts(connectorParamIdx) : '';
    if(options.conversationId){args.push(options.conversationId);where.push(`r.conversation_id=$${args.length}`);headWhere.push(`h.conversation_id=$${args.length}`);}
    if(options.pageId){args.push(options.pageId);where.push(`r.page_id=$${args.length}`);headWhere.push(`h.page_id=$${args.length}`);}
    if(options.connectionId){args.push(options.connectionId);where.push(`r.connection_id=$${args.length}::uuid`);headWhere.push(`h.connection_id=$${args.length}::uuid`);}
    if(nativeSystem){args.push(nativeSystem);where.push(`r.native_system=$${args.length}`);headWhere.push(`h.native_system=$${args.length}`);}
    const baseWhere=where.join(' AND ');
    // AG-07 / B.3 / W10-03: O(log C + limit) read-model head scan for privileged roles; exact receipt RBAC for sales/viewer.
    const cursorWhere=position?`AND (k.sort_time,k.sort_id)<($${args.length+1}::timestamptz,$${args.length+2}::uuid)`:'';
    const headSortTimeCol = scopedConnectors ? 'h.live_last_activity_at' : 'h.last_activity_at';
    const headSortIdCol = scopedConnectors ? 'h.live_last_receipt_id' : 'h.last_receipt_id';
    const headCursorWhere=position?`AND (${headSortTimeCol},${headSortIdCol})<($${args.length+1}::timestamptz,$${args.length+2}::uuid)`:'';
    if(position)args.push(position.time,position.id);
    const conversationLimitParam=args.length+1;args.push(limit+1);
    const messageHistoryLimit=100;
    const messageLimitParam=args.length+1;args.push(messageHistoryLimit+1);
    const historicalLifecycleScope = scopedConnectors ? '' : " AND c.status='active'";
    const effectiveTimeSql = `COALESCE(CASE WHEN r.observation->>'occurredAt' ~ '^\\d{4}-\\d{2}-\\d{2}T' THEN (r.observation->>'occurredAt')::timestamptz END, r.created_at)`;
    const selectedCte = isPrivilegedRole
      ? scopedConnectors
        ? `selected AS (SELECT DISTINCT ON (${headSortTimeCol},${headSortIdCol},h.connection_id,h.page_id,h.conversation_id) h.workspace_id,h.connection_id,NULLIF(h.native_system,'') AS native_system,NULLIF(h.page_id,'') AS page_id,h.conversation_id,${headSortTimeCol} AS sort_time,${headSortIdCol} AS sort_id FROM conversation_head_projection h JOIN source_connection c ON c.workspace_id=h.workspace_id AND c.id=h.connection_id ${retainedPancakeInboxBinding(connectorParamIdx)} WHERE ${headWhere.join(' AND ')} AND ($2::text IN ('admin','manager') AND $3::text IS NOT NULL) AND ${retainedPancakeInboxConnection} AND h.native_system='pancake' AND h.page_id=c.page_id AND h.live_last_activity_at IS NOT NULL AND h.live_connectors && $${connectorParamIdx}::text[] ${headCursorWhere} ORDER BY ${headSortTimeCol} DESC,${headSortIdCol} DESC,h.connection_id,h.page_id,h.conversation_id LIMIT $${conversationLimitParam})`
        : `selected AS (SELECT h.workspace_id,h.connection_id,NULLIF(h.native_system,'') AS native_system,NULLIF(h.page_id,'') AS page_id,h.conversation_id,${headSortTimeCol} AS sort_time,${headSortIdCol} AS sort_id FROM conversation_head_projection h JOIN source_connection c ON c.workspace_id=h.workspace_id AND c.id=h.connection_id AND c.status='active' WHERE ${headWhere.join(' AND ')} AND ($2::text IN ('admin','manager') AND $3::text IS NOT NULL) ${headCursorWhere} ORDER BY ${headSortTimeCol} DESC,${headSortIdCol} DESC LIMIT $${conversationLimitParam})`
      : `keys AS (SELECT r.workspace_id,r.connection_id,r.native_system,r.page_id,r.conversation_id,max(${effectiveTimeSql}) sort_time,max(r.id::text)::uuid sort_id FROM ${receiptTable} r JOIN source_connection c ON c.workspace_id=r.workspace_id AND c.id=r.connection_id${historicalLifecycleScope} ${rbacJoinsKeys} WHERE ${baseWhere} GROUP BY r.workspace_id,r.connection_id,r.native_system,r.page_id,r.conversation_id), selected AS (SELECT * FROM keys k WHERE TRUE ${cursorWhere} ORDER BY k.sort_time DESC,k.sort_id DESC LIMIT $${conversationLimitParam})`;
    const rankedJoin = isPrivilegedRole
      ? `CROSS JOIN LATERAL (SELECT r.*, ${effectiveTimeSql} AS effective_time, ROW_NUMBER() OVER (ORDER BY ${effectiveTimeSql} DESC, r.created_at DESC, r.id DESC) AS message_rank FROM ${receiptTable} r WHERE r.workspace_id=k.workspace_id AND r.connection_id=k.connection_id AND r.conversation_id=k.conversation_id AND r.native_system IS NOT DISTINCT FROM k.native_system AND r.page_id IS NOT DISTINCT FROM k.page_id ORDER BY ${effectiveTimeSql} DESC, r.created_at DESC, r.id DESC LIMIT $${messageLimitParam}) r`
      : `JOIN ${receiptTable} r ON r.workspace_id=k.workspace_id AND r.connection_id=k.connection_id AND r.native_system IS NOT DISTINCT FROM k.native_system AND r.page_id IS NOT DISTINCT FROM k.page_id AND r.conversation_id=k.conversation_id`;
    const rankedSelectRank = isPrivilegedRole
      ? `r.effective_time, r.message_rank`
      : `${effectiveTimeSql} AS effective_time, ROW_NUMBER() OVER (PARTITION BY r.workspace_id,r.connection_id,r.native_system,r.page_id,r.conversation_id ORDER BY ${effectiveTimeSql} DESC,r.created_at DESC,r.id DESC) AS message_rank`;
    const rows=await this.db.query<any>(`WITH ${receiptScope}${selectedCte}, ranked AS (SELECT k.sort_time,k.sort_id,to_char(k.sort_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_time_cursor,r.id,r.receipt_id,r.connection_id,r.native_system,r.page_id,r.conversation_id,r.message_id,r.created_at,${rankedSelectRank},(r.observation->>'occurredAt' ~ '^\\d{4}-\\d{2}-\\d{2}T') AS has_occurred_at,r.observation->>'displayName' AS obs_display_name,COALESCE(c.page_name,rb.display_name) AS resolved_page_name,COALESCE(c.page_platform,rb.metadata_json->>'platform') AS resolved_page_platform,COALESCE(c.page_avatar_url,rb.metadata_json->>'avatarUrl') AS resolved_page_avatar_url,crm_l.customer_id AS resolved_crm_customer_id,e.raw_payload->'original' AS raw_original,COALESCE(e.raw_payload->>'utterance',NULL) utterance,COALESCE(e.raw_payload->>'speaker','unknown') speaker FROM selected k ${rankedJoin} JOIN source_connection c ON c.workspace_id=k.workspace_id AND c.id=k.connection_id LEFT JOIN LATERAL (SELECT irb.display_name,idr.metadata_json FROM integration_resource_binding irb LEFT JOIN integration_discovered_resource idr ON idr.workspace_id=irb.workspace_id AND idr.parent_account_id=irb.parent_account_id AND idr.resource_id=irb.resource_id WHERE irb.workspace_id=c.workspace_id AND irb.source_connection_id=c.id ORDER BY irb.created_at DESC LIMIT 1) rb ON TRUE LEFT JOIN LATERAL (SELECT effective_lead_id,action FROM source_episode_link sl1 WHERE sl1.workspace_id=r.workspace_id AND sl1.connection_id=r.connection_id AND sl1.receipt_id=r.receipt_id ORDER BY sl1.version DESC LIMIT 1) sl1 ON TRUE LEFT JOIN lead l ON l.workspace_id=r.workspace_id AND l.id=CASE WHEN sl1.action='link' THEN sl1.effective_lead_id ELSE r.lead_id END LEFT JOIN lead origin_l ON origin_l.workspace_id=r.workspace_id AND origin_l.id=r.lead_id LEFT JOIN LATERAL (SELECT CASE WHEN cll.action='link' THEN cll.customer_id::text ELSE NULL END AS customer_id FROM crm_customer_lead_link cll WHERE cll.workspace_id=r.workspace_id AND cll.lead_id=COALESCE(sl1.effective_lead_id,r.lead_id) ORDER BY cll.recorded_at DESC,cll.id DESC LIMIT 1) crm_l ON TRUE LEFT JOIN commercial_envelope e ON e.id=r.envelope_id AND e.workspace_id=r.workspace_id WHERE ${rbacPredicateRanked} ) SELECT * FROM ranked WHERE message_rank <= $${messageLimitParam} ORDER BY sort_time DESC,sort_id DESC,effective_time ASC,created_at ASC,id ASC`,args);
    const grouped = new Map<string, GroupedConversationRow>();
    for (const row of rows.rows) {
      const id = String(row.conversation_id);
      const connectionId = String(row.connection_id);
      const canonicalId = JSON.stringify([workspaceId, connectionId, row.native_system ?? null, row.page_id ?? null, id]);
      let group = grouped.get(canonicalId);
      if (!group) {
        group = {
          _sortTime: String(row.sort_time_cursor), _sortId: String(row.sort_id), canonicalId, conversationId: id, connectionId,
          pageId: row.page_id ?? null, pageName: null, pagePlatform: null, pageAvatarUrl: null, threadType: null,
          provider: nativeSystemToProvider(row.native_system), displayName: null, channel: null, seen: null, messageCount: null,
          hasPhone: null, tags: [], tagsDetailed: [], currentAssignUsers: [], customerAvatarUrl: null, customerProfile: null,
          crmCustomerId: null, referral: null, lastActivityAt: null, lastActivityTimeSource: 'ingested_at', messages: [], _messageHistoryTruncated: false,
        };
        grouped.set(canonicalId, group);
      }
      const orig = row.raw_original && typeof row.raw_original === 'object' && !Array.isArray(row.raw_original) ? (row.raw_original as Record<string, unknown>) : null;
      mergeConversationMetadataFromRow(group, row, orig);
      if (Number(row.message_rank) > messageHistoryLimit) {
        group._messageHistoryTruncated = true;
      } else {
        const time = resolveMessageTimeFields(row, orig);
        if (!group.lastActivityAt || time.effectiveIso > group.lastActivityAt) {
          group.lastActivityAt = time.effectiveIso;
          group.lastActivityTimeSource = time.timeSource;
        }
        if (orig?.zeroMessageConversation !== true) {
          upsertCanonicalConversationMessage(group.messages, buildConversationMessageFromRow(row, id, orig, time));
        }
      }
    }
    const groups=[...grouped.values()],visible=groups.slice(0,limit),cursorGroup=visible.at(-1);
    // Resolve authorized associations for the visible page, including Leads outside the bounded message history.
    if (visible.length > 0) {
      const associationScope = scopedConnectors ? scopedPancakeReceipts(8) : '';
      const associations = await this.db.query<{group_index:number;lead_id:string;display_name:string;status:string}>(`WITH ${associationScope}visible AS (
        SELECT * FROM unnest($2::uuid[], $3::text[], $4::text[], $5::text[])
          WITH ORDINALITY AS v(connection_id, conversation_id, native_system, page_id, ordinal)
      )
      SELECT DISTINCT ON (v.ordinal,l.id) (v.ordinal - 1)::int AS group_index,l.id::text AS lead_id,l.display_name,l.status
      FROM visible v
      JOIN ${receiptTable} r ON r.workspace_id=$1 AND r.connection_id=v.connection_id AND r.conversation_id=v.conversation_id
        AND r.native_system IS NOT DISTINCT FROM v.native_system AND r.page_id IS NOT DISTINCT FROM v.page_id
      JOIN source_connection c ON c.workspace_id=r.workspace_id AND c.id=r.connection_id${historicalLifecycleScope}
      LEFT JOIN LATERAL (
        SELECT effective_lead_id,action FROM source_episode_link sl0
        WHERE sl0.workspace_id=r.workspace_id AND sl0.connection_id=r.connection_id AND sl0.receipt_id=r.receipt_id
        ORDER BY sl0.version DESC LIMIT 1
      ) sl ON TRUE
      JOIN lead l ON l.workspace_id=r.workspace_id AND l.id=COALESCE(sl.effective_lead_id,r.lead_id)
      JOIN lead origin_l ON origin_l.workspace_id=r.workspace_id AND origin_l.id=r.lead_id
      WHERE COALESCE(sl.action,'link')<>'reject'
        AND ($6 IN ('admin','manager') OR ((l.owner_user_id=$7 OR EXISTS (
          SELECT 1 FROM pilot_work_item aw WHERE aw.workspace_id=r.workspace_id AND aw.lead_id=l.id AND aw.actor=$7
            AND aw.status IN ('proposed','accepted','open','awaiting-external'))) AND (COALESCE(sl.action,'') <> 'link' OR origin_l.owner_user_id=$7 OR EXISTS (
          SELECT 1 FROM pilot_work_item ow WHERE ow.workspace_id=r.workspace_id AND ow.lead_id=origin_l.id AND ow.actor=$7
            AND ow.status IN ('proposed','accepted','open','awaiting-external')))))
      ORDER BY v.ordinal,l.id,l.display_name`,[
        workspaceId,visible.map(group=>group.connectionId),visible.map(group=>group.conversationId),
        visible.map(group=>providerToNativeSystem(group.provider ?? undefined)),visible.map(group=>group.pageId),
        actorRole,actorId,...(scopedConnectors ? [scopedConnectors] : []),
      ]);
      for (const group of visible) { group.associatedLeads = []; group.associationState = 'none'; group.historicalLeadAmplificationCount = 0; }
      for (const row of associations.rows) { const group = visible[row.group_index]; group.associatedLeads!.push({ leadId: row.lead_id, displayName: row.display_name, status: row.status }); group.associationState = 'known'; }
      for (const group of visible) { if ((group.associatedLeads?.length ?? 0) > 1) group.historicalLeadAmplificationCount = (group.associatedLeads?.length ?? 0) - 1; }

      // Batch-resolve projected Pancake crm_customer profiles once per visible conversation (O(1) query vs per-message lateral)
      const allNativeKeys = new Set<string>();
      const allPsidPairs = new Set<string>();
      for (const group of visible) {
        if (group.provider !== 'pancake' || !group.pageId) continue;
        for (const k of group._pancakeNativeKeys ?? []) {
          allNativeKeys.add(k);
          const psidPrefix = `pancake:${group.pageId}:psid:`;
          if (k.startsWith(psidPrefix)) allPsidPairs.add(`${group.pageId}::${k.slice(psidPrefix.length)}`);
        }
      }
      if (allNativeKeys.size > 0 || allPsidPairs.size > 0) {
        const crmRows = await this.db.query<{
          id: string;
          native_key: string | null;
          page_id: string | null;
          psid: string | null;
          custom_fields: Record<string, unknown>;
          masked_contacts: Array<{ kind: string; maskedValue: string }>;
        }>(
          `SELECT cc.id::text AS id,
                  cc.custom_fields->>'pancakeNativeKey' AS native_key,
                  cc.custom_fields->>'pancakePageId' AS page_id,
                  cc.custom_fields->>'pancakePsid' AS psid,
                  cc.custom_fields,
                  COALESCE((SELECT jsonb_agg(jsonb_build_object('kind', cp.kind, 'maskedValue', cp.masked_value) ORDER BY cp.is_primary DESC, cp.created_at ASC)
                              FROM crm_contact_point cp WHERE cp.workspace_id=cc.workspace_id AND cp.customer_id=cc.id), '[]'::jsonb) AS masked_contacts
             FROM crm_customer cc
            WHERE cc.workspace_id = $1
              AND (cc.custom_fields->>'pancakeNativeKey' = ANY($2::text[])
                OR ((cc.custom_fields->>'pancakePageId') || '::' || COALESCE(cc.custom_fields->>'pancakePsid','')) = ANY($3::text[]))`,
          [workspaceId, [...allNativeKeys], [...allPsidPairs]],
        );
        const byNativeKey = new Map<string, (typeof crmRows.rows)[number]>();
        const byPagePsid = new Map<string, (typeof crmRows.rows)[number]>();
        for (const cr of crmRows.rows) {
          if (cr.native_key) byNativeKey.set(cr.native_key, cr);
          if (cr.page_id && cr.psid) byPagePsid.set(`${cr.page_id}::${cr.psid}`, cr);
        }
        for (const group of visible) {
          if (group.provider !== 'pancake' || !group.pageId) continue;
          let matched: (typeof crmRows.rows)[number] | undefined;
          for (const k of group._pancakeNativeKeys ?? []) {
            matched = byNativeKey.get(k);
            if (!matched && k.startsWith(`pancake:${group.pageId}:psid:`)) {
              matched = byPagePsid.get(`${group.pageId}::${k.slice(`pancake:${group.pageId}:psid:`.length)}`);
            }
            if (matched) break;
          }
          if (!matched) continue;
          if (!group.crmCustomerId) group.crmCustomerId = matched.id;
          const cf = matched.custom_fields ?? {};
          const phones = (matched.masked_contacts ?? []).filter((c) => c.kind === 'phone').map((c) => c.maskedValue);
          const emails = (matched.masked_contacts ?? []).filter((c) => c.kind === 'email').map((c) => c.maskedValue);
          const fromCrm: Record<string, unknown> = {
            ...(typeof cf.pancakePsid === 'string' && cf.pancakePsid ? { psid: cf.pancakePsid } : {}),
            ...(typeof cf.pancakeGlobalCustomerId === 'string' && cf.pancakeGlobalCustomerId ? { globalCustomerId: cf.pancakeGlobalCustomerId } : {}),
            ...(typeof cf.gender === 'string' && cf.gender ? { gender: cf.gender } : {}),
            ...(typeof cf.birthday === 'string' && cf.birthday ? { birthday: cf.birthday } : {}),
            ...(typeof cf.livesIn === 'string' && cf.livesIn ? { livesIn: cf.livesIn } : {}),
            ...(typeof cf.canInbox === 'boolean' ? { canInbox: cf.canInbox } : {}),
            ...(typeof cf.isBanned === 'boolean' ? { isBanned: cf.isBanned } : {}),
            ...(typeof cf.levelName === 'string' && cf.levelName ? { levelName: cf.levelName } : {}),
            ...(typeof cf.orderCount === 'number' ? { orderCount: cf.orderCount } : {}),
            ...(typeof cf.purchasedAmount === 'number' ? { purchasedAmount: cf.purchasedAmount } : {}),
            ...(Array.isArray(cf.recentOrdersSummary) && cf.recentOrdersSummary.length > 0 ? { recentOrders: cf.recentOrdersSummary } : {}),
            ...(Array.isArray(cf.adClicks) && cf.adClicks.length > 0 ? { adClicks: cf.adClicks } : {}),
            ...(Array.isArray(cf.notes) && cf.notes.length > 0 ? { notes: cf.notes } : {}),
            ...(phones.length > 0 ? { phoneNumbers: phones } : {}),
            ...(emails.length > 0 ? { emails } : {}),
          };
          if (Object.keys(fromCrm).length > 0) {
            group.customerProfile = group.customerProfile ? { ...fromCrm, ...group.customerProfile } : fromCrm;
          }
          if (!group.customerAvatarUrl && typeof cf.avatarUrl === 'string' && cf.avatarUrl) {
            group.customerAvatarUrl = cf.avatarUrl;
          }
          if (Array.isArray(cf.tags)) {
            for (const t of cf.tags) {
              if (typeof t === 'string' && t.trim() && !group.tags.includes(t.trim())) group.tags.push(t.trim());
            }
          }
        }
      }

      // Batch-resolve same-origin /v1/media/:assetId/stream URLs for visible Pancake avatars & attachments
      const avatarRefs = new Set<string>();
      const avatarUrls = new Set<string>();
      const attRefs = new Set<string>();
      for (const group of visible) {
        if (group.provider !== 'pancake') continue;
        if (group.pageId) {
          for (const k of group._pancakeNativeKeys ?? []) {
            const parts = k.split(':');
            const idPart = parts.length >= 4 ? parts.slice(3).join(':') : '';
            if (idPart) avatarRefs.add(`pancake:avatar:${group.pageId}:${idPart}`);
          }
          avatarRefs.add(`pancake:avatar:${group.pageId}:${group.conversationId}`);
        }
        if (group.customerAvatarUrl && !group.customerAvatarUrl.startsWith('/v1/media/')) {
          avatarUrls.add(group.customerAvatarUrl);
        }
        for (const m of group.messages) {
          if (!m.messageId || !Array.isArray(m.attachments)) continue;
          for (let idx = 0; idx < m.attachments.length; idx += 1) {
            attRefs.add(`${m.messageId}:att:${idx}`);
          }
        }
      }
      if (avatarRefs.size > 0 || avatarUrls.size > 0 || attRefs.size > 0) {
        const allowLazyFetch = process.env.NORTH_START_ALLOW_LIVE_MEDIA_LAZY_FETCH === 'true';
        const allRefs = [...avatarRefs, ...attRefs];
        const mediaRows = await this.db.query<{
          asset_id: string;
          domain: string;
          has_cached_bytes: boolean;
          source_object_ref: string;
          source_url: string | null;
        }>(
          `SELECT asset_id::text, domain,
                  (cached_content_b64 IS NOT NULL AND state = 'available' AND (retention_expires_at IS NULL OR retention_expires_at > now())) AS has_cached_bytes,
                  source_object_ref, source_url
             FROM media_asset_record
            WHERE workspace_id = $1
              AND provider = 'pancake'
              AND revoked_at IS NULL
              AND state <> 'revoked'
              AND (source_object_ref = ANY($2::text[]) OR (domain = 'avatar' AND source_url = ANY($3::text[])))`,
          [workspaceId, allRefs, [...avatarUrls]],
        );
        const avatarByRef = new Map<string, string>();
        const avatarByUrl = new Map<string, string>();
        const attByRef = new Map<string, string>();
        for (const mr of mediaRows.rows) {
          // UX-QA-01 & O-MEDIA HOLD: only expose /v1/media/:id/stream when bytes are cached or lazy-fetch is explicitly enabled,
          // preventing unintended 404 console errors for reference_only assets while preserving cached 200 streaming.
          if (!mr.has_cached_bytes && !allowLazyFetch) continue;
          const streamUrl = `/v1/media/${mr.asset_id}/stream`;
          if (mr.domain === 'avatar') {
            avatarByRef.set(mr.source_object_ref, streamUrl);
            if (mr.source_url) avatarByUrl.set(mr.source_url, streamUrl);
          } else if (mr.domain === 'conversation_attachment') {
            attByRef.set(mr.source_object_ref, streamUrl);
          }
        }
        for (const group of visible) {
          if (group.provider !== 'pancake') continue;
          let resolvedAvatarStream: string | undefined;
          if (group.pageId) {
            for (const k of group._pancakeNativeKeys ?? []) {
              const parts = k.split(':');
              const idPart = parts.length >= 4 ? parts.slice(3).join(':') : '';
              if (idPart) resolvedAvatarStream = avatarByRef.get(`pancake:avatar:${group.pageId}:${idPart}`);
              if (resolvedAvatarStream) break;
            }
            if (!resolvedAvatarStream) {
              resolvedAvatarStream = avatarByRef.get(`pancake:avatar:${group.pageId}:${group.conversationId}`);
            }
          }
          if (!resolvedAvatarStream && group.customerAvatarUrl) {
            resolvedAvatarStream = avatarByUrl.get(group.customerAvatarUrl);
          }
          if (resolvedAvatarStream) {
            group.customerAvatarUrl = resolvedAvatarStream;
          }
          for (let mi = 0; mi < group.messages.length; mi += 1) {
            const m = group.messages[mi]!;
            if (!m.messageId || !Array.isArray(m.attachments) || m.attachments.length === 0) continue;
            let touched = false;
            const nextAtts = m.attachments.map((att, idx) => {
              const sUrl = attByRef.get(`${m.messageId}:att:${idx}`);
              if (!sUrl) return att;
              touched = true;
              return { ...att, streamUrl: sUrl };
            });
            if (touched) {
              group.messages[mi] = { ...m, attachments: nextAtts };
            }
          }
        }
      }
    }
    return {
      items: visible.map((group) => {
        const { _sortTime, _sortId, _messageHistoryTruncated, _pancakeNativeKeys, ...publicGroup } = group;
        return { ...publicGroup, referral: publicGroup.referral as SourceConversationPage['items'][number]['referral'], messageHistoryLimit, messageHistoryTruncated: Boolean(_messageHistoryTruncated), completeness: 'UNKNOWN', verification: 'UNVERIFIED' };
      }),
      nextCursor: groups.length > limit && cursorGroup ? Buffer.from(JSON.stringify({ scope: cursorScope, time: cursorGroup._sortTime, id: cursorGroup._sortId })).toString('base64url') : null,
    };
  }
}
