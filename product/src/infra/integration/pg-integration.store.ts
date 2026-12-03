import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { PostgresService, type SqlExecutor } from '../postgres/postgres.service';
import { IntegrationError, managedFixtureReadRule, type Enrollment, type Upload, type ReceiptAck, type IntegrationStore, type IssuanceAudit, type RevocationRequest } from '../../ports/integration';
import type { AuthContext } from '../../ports/auth';
import type { ProviderReadCredentialFence } from '../../ports/provider-credentials';
import { listMetaLeadQualifications, readMetaLeadQualification, recordMetaLeadObservations } from './pg-meta-lead-observation';
import { readPancakeMessageSightings, readPancakeTechnicalReceipt, requireActivePancakeSource } from './pg-pancake-message-sightings';
import { PANCAKE_TECHNICAL_HISTORY, type PancakeTechnicalReceiptReference } from '../../ports/pancake-message-sighting';
import { MESSENGER_RECEIPT_LIMIT, MESSENGER_WEBHOOK_OBSERVATION, type MessengerReceipt } from '../../ports/messenger-observation';

/**
 * Actor-attributed audit uses the existing append-only `audit_record` table (migration 001)
 * under a dedicated entity type, so no new migration is required. Enrollment UUIDs never
 * match lead/handoff/outcome/work ids, so lead history projections do not include them.
 * Only actor id, role, workspace, scope, kid and expiry are recorded — never token material.
 */
const ENTITY = 'integration-enrollment';
const AUDIT_SQL = `INSERT INTO audit_record(entity_type,entity_id,workspace_id,actor,new_value,event_type,reason)
 VALUES($1,$2,$3,$4,$5::jsonb,$6,$7)`;

export class PgIntegrationStore implements IntegrationStore {
    constructor(private readonly db: PostgresService) { }
    async requireHybridActive(tx: SqlExecutor, e: Enrollment, writeLock = false): Promise<AuthContext> {
            const active=await tx.query(`SELECT e.id FROM integration_enrollment e WHERE e.id=$1 AND e.scope=$2::jsonb
              AND e.expires_at=$3::timestamptz AND e.revoked_at IS NULL AND e.expires_at>clock_timestamp() ` +
              (writeLock ? 'FOR UPDATE' : 'FOR SHARE'),[e.id,JSON.stringify(e.scope),e.expiresAt]);
            if(!active.rows.length)throw new IntegrationError('ENROLLMENT_INACTIVE',401);
            const principal=await tx.query<{ user_id: string }>(`SELECT m.user_id::text AS user_id FROM memberships m JOIN platform_user u ON u.id=m.user_id
              WHERE m.workspace_id=$1 AND m.status='active' AND m.revoked_at IS NULL AND m.base_role='admin' AND u.status='active'
              AND m.user_id::text=(SELECT actor FROM audit_record WHERE entity_type='integration-enrollment' AND entity_id=$2
                AND event_type='integration.enrollment.issued' ORDER BY timestamp LIMIT 1) FOR SHARE OF m,u`,[e.scope.workspaceId,e.id]);
            if(!principal.rows.length)throw new IntegrationError('ENROLLMENT_PRINCIPAL_INACTIVE',401);
            return { workspaceId: e.scope.workspaceId, userId: principal.rows[0].user_id, role: 'admin', isDemo: false };
    }
    async assertHybridActive(e: Enrollment): Promise<AuthContext> {
        return this.db.withTransaction(tx => this.requireHybridActive(tx, e));
    }
    async readHybrid(e:Enrollment,acrossConnection=false):Promise<readonly (Upload & {receiptId?:string;fingerprint?:string})[]> {
        return this.db.withTransaction(async tx=>{
            await this.requireHybridActive(tx, e);
            const rows=await tx.query<{metadata:Upload;id:string;fingerprint:string}>(acrossConnection?'SELECT r.metadata,r.id,r.fingerprint FROM integration_receipt r JOIN integration_enrollment e ON e.id=r.enrollment_id WHERE e.scope=$1::jsonb ORDER BY r.received_at,r.id LIMIT 101':'SELECT metadata,id,fingerprint FROM integration_receipt WHERE enrollment_id=$1 ORDER BY sequence LIMIT 101',[acrossConnection?JSON.stringify(e.scope):e.id]);
            if(rows.rows.length>100)throw new IntegrationError('RECONCILIATION_CAPACITY_REACHED',409);
            return rows.rows.map(r=>({...r.metadata,receiptId:r.id,fingerprint:r.fingerprint}));
        });
    }
    async findHybridCapture(e: Enrollment, captureId: string) {
        return this.db.withTransaction(async tx => {
            await this.requireHybridActive(tx, e);
            const { rows: [row] } = await tx.query<{ metadata: Upload; id: string; fingerprint: string }>(
                'SELECT metadata,id,fingerprint FROM integration_receipt WHERE enrollment_id=$1 AND capture_id=$2', [e.id, captureId]);
            return row && { ...row.metadata, receiptId: row.id, fingerprint: row.fingerprint };
        });
    }
    async assertPancakeSourceActive(e: Enrollment): Promise<AuthContext> {
        return this.db.withTransaction(async tx => {
            const actor = await this.requireHybridActive(tx, e);
            await requireActivePancakeSource(tx, e.scope);
            return actor;
        });
    }
    async readPancakeMessageSightings(e: Enrollment, technicalOnly = false) {
        return this.db.withTransaction(async tx => {
            await this.requireHybridActive(tx, e);
            return readPancakeMessageSightings(tx, e.scope, technicalOnly);
        });
    }
    async readPancakeTechnicalReceipt(e: Enrollment, ref: PancakeTechnicalReceiptReference) {
        return this.db.withTransaction(async tx => {
            await this.requireHybridActive(tx, e);
            return readPancakeTechnicalReceipt(tx, e.scope, ref);
        });
    }
    async readMetaLeadQualification(e: Enrollment, formId: string, leadId: string) {
        return this.db.withTransaction(async tx => {
            await this.requireHybridActive(tx, e);
            return readMetaLeadQualification(tx, e.scope, formId, leadId);
        });
    }
    async listMetaLeadQualifications(e: Enrollment, formId: string) {
        return this.db.withTransaction(async tx => {
            await this.requireHybridActive(tx, e);
            return listMetaLeadQualifications(tx, e.scope, formId);
        });
    }
    async readMessengerReceipts(e: Enrollment, messageId?: string): Promise<readonly MessengerReceipt[]> {
        return this.db.withTransaction(async tx => {
            await this.requireHybridActive(tx, e);
            const { rows } = await tx.query<Omit<MessengerReceipt, 'recordedAt'> & { recordedAt: Date }>(`SELECT
                r.id AS "receiptId", r.capture_id AS "captureId", r.received_at AS "recordedAt",
                r.metadata #>> '{observation,observedAt}' AS "observedAt", r.metadata #> '{observation,facts}' AS facts,
                CASE WHEN r.metadata #>> '{observation,method}'='official-api' THEN 'history' ELSE 'webhook' END AS delivery
              FROM integration_receipt r JOIN integration_enrollment e ON e.id=r.enrollment_id
              WHERE e.scope=$1::jsonb AND r.metadata #>> '{observation,sourceAuthority}'='synthetic_fixture'
                AND r.metadata #>> '{observation,hybridEnvelope,native,system}'='meta_page_messaging'
                AND ((r.metadata #>> '{observation,method}'='official-api' AND r.metadata #>> '{observation,operationKey}' IS NULL)
                  OR (r.metadata #>> '{observation,method}'='official-webhook' AND r.metadata #>> '{observation,operationKey}'=$2))
                AND ($4::text IS NULL
                  OR (r.metadata #>> '{observation,method}'='official-api'
                    AND r.metadata #>> ARRAY['observation','facts','messages',$4]='observed')
                  OR (r.metadata #>> '{observation,method}'='official-webhook'
                    AND r.metadata #>> '{observation,facts,messageId}'=$4
                    AND r.metadata #>> '{observation,facts,kind}' IN ('INBOUND_MESSAGE','MESSAGE_ECHO')))
              ORDER BY r.received_at,r.id LIMIT $3`,
            [JSON.stringify(e.scope), MESSENGER_WEBHOOK_OBSERVATION, MESSENGER_RECEIPT_LIMIT + 1, messageId ?? null]);
            return rows.map(row => ({ ...row, recordedAt: row.recordedAt.toISOString() }));
        });
    }
    async enroll(e: Enrollment, audit: IssuanceAudit): Promise<void> {
        await this.db.withTransaction(async (tx) => {
            await tx.query('INSERT INTO integration_enrollment(id,scope,expires_at) VALUES($1,$2::jsonb,$3)', [e.id, JSON.stringify(e.scope), e.expiresAt]);
            await tx.query("INSERT INTO integration_audit(enrollment_id,operation) VALUES($1,'enroll')", [e.id]);
            const detail = { issuance: audit.issuance, role: audit.role, scope: e.scope, kid: audit.kid, capability: 'observation:append', expiresAt: e.expiresAt };
            await tx.query(AUDIT_SQL, [ENTITY, e.id, e.scope.workspaceId, audit.actorId, JSON.stringify(detail), 'integration.enrollment.issued', audit.issuance === 'issuer-secret' ? 'deprecated issuer-secret path' : null]);
        });
    }
    async revoke(id: string, request: RevocationRequest): Promise<void> {
        await this.db.withTransaction(async (tx) => {
            const row = await tx.query<{ workspace_id: string }>("SELECT scope->>'workspaceId' AS workspace_id FROM integration_enrollment WHERE id=$1 FOR UPDATE", [id]);
            // A principal of another workspace receives the same answer as a missing id.
            if (!row.rows.length || (request.workspaceId !== null && row.rows[0].workspace_id !== request.workspaceId))
                throw new IntegrationError('ENROLLMENT_NOT_FOUND', 404);
            await tx.query('UPDATE integration_enrollment SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE id=$1', [id]);
            await tx.query("INSERT INTO integration_audit(enrollment_id,operation) VALUES($1,'revoke')", [id]);
            const detail = { issuance: request.issuance, role: request.role };
            await tx.query(AUDIT_SQL, [ENTITY, id, row.rows[0].workspace_id, request.actorId, JSON.stringify(detail), 'integration.enrollment.revoked', null]);
        });
    }
    async append(e: Enrollment, u: Upload, fingerprint: string, credentialFence?: ProviderReadCredentialFence,
        legacyPancakeWebhookFingerprint?: string): Promise<ReceiptAck> {
        return this.db.withTransaction(tx => this.appendInTx(tx, e, u, fingerprint, credentialFence, legacyPancakeWebhookFingerprint));
    }
    async appendInTx(tx: SqlExecutor, e: Enrollment, u: Upload, fingerprint: string, credentialFence?: ProviderReadCredentialFence,
        legacyPancakeWebhookFingerprint?: string): Promise<ReceiptAck> {
            // Row lock serializes checkpoint, receipt and revocation; clock_timestamp observes lock wait.
            const r = await tx.query<{
                scope: Enrollment['scope'];
                checkpoint: string;
            }>('SELECT scope,checkpoint FROM integration_enrollment WHERE id=$1 FOR UPDATE', [e.id]);
            const row = r.rows[0];
            const valid = await tx.query('SELECT id FROM integration_enrollment WHERE id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp() AND scope=$2::jsonb AND expires_at=$3::timestamptz', [e.id, JSON.stringify(e.scope), e.expiresAt]);
            if (!row || !valid.rows.length)
                throw new IntegrationError('ENROLLMENT_INACTIVE', 401);
            if(e.scope.target) {
                const active=await tx.query(`SELECT m.id FROM memberships m JOIN platform_user u ON u.id=m.user_id
                  WHERE m.workspace_id=$1 AND m.status='active' AND m.revoked_at IS NULL AND m.base_role='admin' AND u.status='active'
                  AND m.user_id::text=(SELECT actor FROM audit_record WHERE entity_type='integration-enrollment' AND entity_id=$2
                    AND event_type='integration.enrollment.issued' ORDER BY timestamp LIMIT 1) FOR SHARE OF m,u`,[e.scope.workspaceId,e.id]);
                if(!active.rows.length)throw new IntegrationError('ENROLLMENT_PRINCIPAL_INACTIVE',401);
            }
            if (e.scope.providerSurface === 'pancake-conversations' &&
                (u.observation.operationKey === PANCAKE_TECHNICAL_HISTORY || u.observation.method === 'official-webhook')) {
                await requireActivePancakeSource(tx, e.scope);
            }
            const existing = await tx.query<{
                id: string;
                fingerprint: string;
                native_summary: ReceiptAck['nativeObservationSummary'] | null;
                legacy_pancake_webhook: boolean | null;
                facts: unknown;
            }>(`SELECT id,fingerprint,metadata->'observation'->'nativeObservationSummary' AS native_summary,
              metadata->'observation'->'facts' AS facts,
              metadata #>> '{observation,method}'='official-webhook'
              AND (metadata->'observation'->>'pancakeMessageFactsVersion') IS NULL AS legacy_pancake_webhook
              FROM integration_receipt WHERE enrollment_id=$1 AND capture_id=$2`, [e.id, u.captureId]);
            if (existing.rows[0]) {
                const prior = existing.rows[0];
                const priorFacts = prior.facts !== null && typeof prior.facts === 'object' && !Array.isArray(prior.facts)
                    ? prior.facts as Record<string, unknown> : {};
                const incomingFacts = u.observation.facts !== null && typeof u.observation.facts === 'object' &&
                    !Array.isArray(u.observation.facts) ? u.observation.facts as Record<string, unknown> : {};
                const legacyFactsMatch = Object.entries(priorFacts).every(([key, value]) =>
                    isDeepStrictEqual(incomingFacts[key], value));
                const matchesLegacy = e.scope.providerSurface === 'pancake-conversations' &&
                    u.observation.method === 'official-webhook' && prior.legacy_pancake_webhook &&
                    prior.fingerprint === legacyPancakeWebhookFingerprint && legacyFactsMatch;
                if (prior.fingerprint !== fingerprint && !matchesLegacy)
                    throw new IntegrationError('RECEIPT_CONFLICT', 409);
                const summary = existing.rows[0].native_summary;
                return { captureId: u.captureId, sequence: u.sequence, enrollmentId: e.id, receiptId: existing.rows[0].id, disposition: 'duplicate', checkpoint: Number(row.checkpoint), continuity: 'UNKNOWN',
                    ...(summary ? { nativeObservationSummary: summary } : {}) };
            }
            if (u.sequence <= Number(row.checkpoint))
                throw new IntegrationError('CHECKPOINT_REGRESSION', 409);
            // Do not acknowledge past a missing local delivery. The sender retains
            // this request and can deliver the earlier sequence before retrying.
            if (u.sequence !== Number(row.checkpoint) + 1)
                throw new IntegrationError('SEQUENCE_GAP', 409);
            if (credentialFence) await this.requireCurrentCredential(tx, e, credentialFence);
            const receiptId = randomUUID();
            const summary = await recordMetaLeadObservations(tx, e.scope, u, receiptId);
            const metadata = summary ? { ...u, observation: { ...u.observation, nativeObservationSummary: summary } } : u;
            await tx.query('INSERT INTO integration_receipt(id,enrollment_id,capture_id,sequence,fingerprint,metadata) VALUES($1,$2,$3,$4,$5,$6::jsonb)', [receiptId, e.id, u.captureId, u.sequence, fingerprint, JSON.stringify(metadata)]);
            await tx.query('UPDATE integration_enrollment SET checkpoint=$2 WHERE id=$1', [e.id, u.sequence]);
            await tx.query("INSERT INTO integration_audit(enrollment_id,operation) VALUES($1,'receipt')", [e.id]);
            return { captureId: u.captureId, sequence: u.sequence, enrollmentId: e.id, receiptId, disposition: 'stored', checkpoint: u.sequence, continuity: 'UNKNOWN',
                ...(summary ? { nativeObservationSummary: summary } : {}) };
    }
    private async requireCurrentCredential(tx: SqlExecutor, e: Enrollment, fence: ProviderReadCredentialFence){
        const { scope } = e;
        const rule = managedFixtureReadRule(scope);
        if (!rule) throw new IntegrationError('CREDENTIAL_SCOPE_MISMATCH', 403);
        const source = await tx.query(`SELECT id FROM source_connection WHERE workspace_id=$1 AND id=$2
          AND provider=$4 AND page_id=$3 AND status='active' FOR SHARE`, [scope.workspaceId, scope.connectionId, scope.accountId, rule.provider]);
        if (!source.rowCount) throw new IntegrationError('CREDENTIAL_UNAVAILABLE', 403);
        const active = await tx.query(`SELECT credential_id FROM synthetic_provider_credential WHERE workspace_id=$1
          AND connection_id=$2 AND account_id=$3 AND provider=$6 AND credential_id=$4 AND version=$5
          AND revoked_at IS NULL AND expires_at>clock_timestamp() AND $7=ANY(scopes) FOR SHARE`,
        [scope.workspaceId, scope.connectionId, scope.accountId, fence.credentialId, fence.version, rule.provider, rule.permission]);
        if (!active.rowCount) throw new IntegrationError('CREDENTIAL_UNAVAILABLE', 403);
    }
}
