import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../ports/auth';
import { zaloOaFixtureOperation, type Enrollment, type EnrollmentActor, type IntegrationScope, type IntegrationStore } from '../../ports/integration';
import { allowsSyntheticMetaContact, fail, isId, isObject, loadConfig, type IntakeConfig } from './config';
import { CAPABILITY, sign, verify } from './token';
import { validateUpload } from './upload-validation';
import { validateHybridUpload } from './hybrid-upload';
import {receiptEnvelope} from './hybrid-envelope';
import {reconcileHybridSources, type HybridNativeIdentity, type HybridObservationEnvelope} from '../../ports/hybrid-observation';
import type {HybridFixtureReader} from '../../ports/hybrid-fixture-reader';
import type {SourceObservation} from '../../ports/source-observation';
import { reconcilePancakeMessages } from './pancake-message-reconciliation';
import { PANCAKE_MESSAGE_DELIVERY_LIMIT, PANCAKE_TECHNICAL_HISTORY, type PancakeMessageReconciliation,
    readPancakeMessageMetadata, pancakeQualificationFacts, PANCAKE_J01_CONTACT_MESSAGE, PANCAKE_J01_CONVERSATION_FIXTURE,
    type PancakeMessageMetadata, type PancakeTechnicalReceiptReference } from '../../ports/pancake-message-sighting';
import { MESSENGER_WEBHOOK_OBSERVATION, messengerMessageId, type MessengerEvent } from '../../ports/messenger-observation';
import { reconcileMessengerReceipts } from './messenger-reconciliation';
import { META_J02_EMAIL_FIXTURE, META_J02_FIXTURE_EMAIL, META_QUALIFICATION_LIMIT } from '../../ports/meta-lead-ads-fixture';
export { validateUpload } from './upload-validation';

const TTL_MS = 900000;
const SELECTORS = ['connectionId', 'accountId', 'pageId'] as const;
const equal = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
// Actor ids may be IdP subjects or emails; only bound length and refuse control characters.
const actorId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 256 && !/[\x00-\x1f\x7f]/.test(v);
const ISSUER_ACTOR: EnrollmentActor = { issuance: 'issuer-secret', actorId: 'issuer-secret', role: null };

function allowsPancakeConversationFixture(env: NodeJS.ProcessEnv): boolean {
    const mode = (env.APP_MODE ?? '').trim().toLowerCase();
    return env.PANCAKE_J01_CONTACT_FIXTURE_ENABLED === 'true' && env.DEPLOYMENT_MODE === 'test' &&
        env.NODE_ENV === 'test' && (mode === '' || mode === 'test');
}

export class IntegrationIntake {
    constructor(private readonly store: IntegrationStore, private readonly env: NodeJS.ProcessEnv = process.env) { }

    /**
     * DEPRECATED shared issuer secret. Disabled unless `AIL_ISSUER_SECRET_ENABLED=true` (explicit
     * opt-in, A-m6); a disabled path is indistinguishable from a missing route (404).
     */
    private issuer(secret: unknown): IntakeConfig {
        const c = loadConfig(this.env);
        if (c.issuer === null)
            return fail('ISSUER_PATH_DISABLED', 404);
        if (typeof secret !== 'string' || secret.length > 4096 || !equal(secret, c.issuer))
            return fail('UNAUTHORIZED', 401);
        return c;
    }

    /**
     * ADR-006 capability matrix: "Enrollment connector issue/revoke" = admin of the
     * server-resolved workspace ONLY (manager → 403). Demo principals are never privileged.
     */
    private principal(ctx: AuthContext | null): AuthContext & { role: 'admin' } {
        if (!ctx || !actorId(ctx.userId) || !isId(ctx.workspaceId))
            return fail('UNAUTHORIZED', 401);
        if (ctx.isDemo || ctx.role !== 'admin')
            return fail('FORBIDDEN', 403);
        return ctx as AuthContext & { role: 'admin' };
    }

    private async issue(c: IntakeConfig, scope: IntegrationScope, actor: EnrollmentActor) {
        const value: Enrollment = { id: randomUUID(), scope, expiresAt: new Date(Date.now() + TTL_MS).toISOString() };
        await this.store.enroll(value, { ...actor, kid: c.active.kid });
        const token = sign(value, c.active);
        return { token, enrollmentId: value.id, expiresAt: value.expiresAt, scope: value.scope, capability: CAPABILITY };
    }

    async enroll(secret: unknown, body: unknown) {
        const c = this.issuer(secret);
        if (!isObject(body) || Object.keys(body).length)
            fail('EMPTY_BODY_REQUIRED');
        if (c.scopes.length !== 1)
            fail('SCOPE_AMBIGUOUS');
        return this.issue(c, c.scopes[0], ISSUER_ACTOR);
    }

    /**
     * Workspace comes only from the resolved AuthContext. The body may narrow among
     * server-allowlisted scopes for that workspace by connection/account/page; it can never
     * name a workspace or introduce a scope that is not configured server-side.
     */
    async enrollAsPrincipal(ctx: AuthContext | null, body: unknown) {
        const c = loadConfig(this.env);
        const p = this.principal(ctx);
        if (!isObject(body))
            return fail('INPUT_INVALID');
        if ('workspaceId' in body)
            return fail('WORKSPACE_FROM_CONTEXT');
        const keys = Object.keys(body);
        if (keys.some((k) => !(SELECTORS as readonly string[]).includes(k)) || !keys.every((k) => isId(body[k])))
            return fail('INPUT_INVALID');
        const matches = c.scopes.filter((s) => s.workspaceId === p.workspaceId && SELECTORS.every((k) => body[k] === undefined || body[k] === s[k]));
        if (!matches.length)
            return fail('SCOPE_NOT_ALLOWED', 403);
        if (matches.length > 1)
            return fail('SCOPE_AMBIGUOUS');
        return this.issue(c, matches[0], { issuance: 'principal', actorId: p.userId, role: p.role });
    }

    async listProviderReadTargets(ctx: AuthContext | null, reader?: HybridFixtureReader) {
        if (this.env.HYBRID_FIXTURE_ENABLED !== 'true') return fail('HYBRID_DISABLED', 404);
        const config = loadConfig(this.env);
        const principal = this.principal(ctx);
        const scopes = config.scopes.filter(scope => scope.workspaceId === principal.workspaceId);
        const unique = new Map<string, IntegrationScope | null>();
        for (const scope of scopes) {
            unique.set(scope.connectionId, unique.has(scope.connectionId) ? null : scope);
        }
        const enabled = [...unique.values()].filter((scope): scope is IntegrationScope => Boolean(scope && reader?.supports?.(scope)));
        const items = await Promise.all(enabled.map(async scope => {
            const credential = await reader?.credentialStatus?.(principal, scope);
            return { connectionId: scope.connectionId, providerSurface: scope.providerSurface,
                accountId: scope.accountId, target: scope.target, ...(credential ? { credential } : {}) };
        }));
        return { workspaceId: principal.workspaceId, executionEnvironment: 'synthetic_fixture' as const, items };
    }

    private enrollmentId(body: unknown): string {
        if (!isObject(body) || Object.keys(body).join() !== 'enrollmentId' || typeof body.enrollmentId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.enrollmentId))
            return fail('INPUT_INVALID');
        return body.enrollmentId;
    }

    /**
     * DEPRECATED. A-m6: the shared secret is a deployment-level credential whose only workspace
     * binding is the server scope allowlist, so revocation is bound to the single workspace that
     * allowlist names (an enrollment of any other workspace answers 404 like a missing id). An
     * allowlist spanning several workspaces cannot bind the secret → 400 SCOPE_AMBIGUOUS; use the
     * principal route. Never `workspaceId: null` (cross-workspace) any more.
     */
    async revoke(secret: unknown, body: unknown) {
        const c = this.issuer(secret);
        const id = this.enrollmentId(body);
        const workspaces = [...new Set(c.scopes.map((s) => s.workspaceId))];
        if (workspaces.length !== 1)
            return fail('SCOPE_AMBIGUOUS');
        await this.store.revoke(id, { ...ISSUER_ACTOR, workspaceId: workspaces[0] });
        return { revoked: true };
    }

    /** Immediate revocation by an admin of the enrollment's own workspace (ADR-006). */
    async revokeAsPrincipal(ctx: AuthContext | null, body: unknown) {
        loadConfig(this.env);
        const p = this.principal(ctx);
        await this.store.revoke(this.enrollmentId(body), { issuance: 'principal', actorId: p.userId, role: p.role, workspaceId: p.workspaceId });
        return { revoked: true };
    }

    async append(auth: unknown, body: unknown, expectedEnrollmentId?: string) {
        const claim = verify(auth, loadConfig(this.env));
        if(claim.scope.target)return fail('HYBRID_ROUTE_REQUIRED',403);
        if (expectedEnrollmentId !== undefined && (typeof expectedEnrollmentId !== 'string' || claim.id !== expectedEnrollmentId)) return fail('ENROLLMENT_MISMATCH', 401);
        const upload = validateUpload(body, claim.scope);
        const fingerprint = createHash('sha256').update(JSON.stringify(upload)).digest('hex');
        return this.store.append({ id: claim.id, scope: claim.scope, expiresAt: claim.expiresAt }, upload, fingerprint);
    }
    async appendHybrid(auth:unknown,body:unknown) {
        if(this.env.HYBRID_FIXTURE_ENABLED!=='true')return fail('HYBRID_DISABLED',404);
        const claim=verify(auth,loadConfig(this.env));
        const upload=validateHybridUpload(body,claim);
        const fingerprint=createHash('sha256').update(JSON.stringify(upload)).digest('hex');
        return this.store.append({id:claim.id,scope:claim.scope,expiresAt:claim.expiresAt},upload,fingerprint);
    }
    private hybridClaim(auth:unknown) {
        if(this.env.HYBRID_FIXTURE_ENABLED!=='true')return fail('HYBRID_DISABLED',404);
        const claim=verify(auth,loadConfig(this.env));
        if(!claim.scope.target||Object.values(claim.scope.target).some(v=>!v.startsWith('fixture-')))return fail('FIXTURE_TARGET_REQUIRED',403);
        return claim;
    }
    async appendPancakeWebhook(auth: unknown, input: { enrollmentId: string; captureId: string; sequence: number },
        event: SourceObservation, metadata: PancakeMessageMetadata = {}) {
        const claim = this.hybridClaim(auth);
        if (input.enrollmentId !== claim.id || !isId(input.captureId) || !Number.isSafeInteger(input.sequence) || input.sequence < 1) return fail('INPUT_INVALID');
        const { scope } = claim;
        const { native } = event;
        if (scope.providerSurface !== 'pancake-conversations' || event.provider !== 'pancake' || event.synthetic !== true ||
            native.system !== 'pancake' || event.accountId !== scope.accountId || native.pageId !== scope.pageId ||
            scope.target?.pageId !== native.pageId || scope.target?.conversationId !== native.conversationId ||
            ![native.pageId, native.conversationId, native.messageId].every(id => isId(id) && /^(fixture|synthetic)-/u.test(id))) {
            return fail('TARGET_SCOPE_MISMATCH', 403);
        }
        const facts = { lifecycle: event.lifecycle, occurredAt: event.occurredAt,
            hasText: event.rawPayload.utterance.length > 0 ? 'yes' : 'no',
            ...(allowsPancakeConversationFixture(this.env) &&
                event.lifecycle === 'upsert-observed' && event.rawPayload.utterance === PANCAKE_J01_CONTACT_MESSAGE
                ? { contactFixture: 'SYNTHETIC_EMAIL_PROVIDED' as const } : {}) };
        const messageFacts = { ...facts,
            ...(event.lifecycle === 'upsert-observed' ? readPancakeMessageMetadata(metadata, native.messageId!) : {}),
            ...(allowsPancakeConversationFixture(this.env) && event.lifecycle === 'upsert-observed' &&
                event.rawPayload.utterance === PANCAKE_J01_CONVERSATION_FIXTURE.message
                ? { contactFixture: 'SYNTHETIC_EVENING_CLASS_INQUIRY' } : {}) };
        const observation: Record<string, unknown> = {
            method: 'official-webhook', fixture: true, sourceAuthority: 'synthetic_fixture',
            externalObjectId: native.messageId, observedAt: event.observedAt, facts: messageFacts, pancakeMessageFactsVersion: 2,
        };
        const upload = { captureId: input.captureId, sequence: input.sequence, pageId: scope.pageId, observation };
        observation.hybridEnvelope = receiptEnvelope(claim, upload, 'official_webhook');
        const identity = ['official-webhook', input.sequence, native.messageId];
        const legacy = createHash('sha256').update(JSON.stringify([...identity, facts])).digest('hex');
        const fingerprint = createHash('sha256').update(JSON.stringify([...identity, 2, messageFacts])).digest('hex');
        return this.store.append(claim, upload, fingerprint, undefined, legacy);
    }
    async appendMessengerWebhook(auth: unknown, input: ChannelWebhookCapture,
        decode: (scope: IntegrationScope) => MessengerEvent) {
        const claim = this.hybridClaim(auth);
        const { scope } = claim;
        const target = scope.target;
        if (scope.providerSurface !== 'meta-page-message-history' || scope.pageId !== scope.accountId || !target ||
            Object.keys(target).join() !== 'conversationId') return fail('TARGET_SCOPE_MISMATCH', 403);
        const event = decode(scope);
        const isMessage = 'messageId' in event;
        const native = { system: 'meta_page_messaging' as const, accountId: scope.accountId,
            objectType: isMessage ? 'message' as const : 'conversation' as const,
            objectId: isMessage ? event.messageId : target.conversationId,
            parentId: isMessage ? target.conversationId : scope.pageId };
        return this.appendChannelWebhook(claim, input, MESSENGER_WEBHOOK_OBSERVATION, native, event);
    }

    async appendZaloOaWebhook(auth: unknown, input: ChannelWebhookCapture,
        decode: (scope: IntegrationScope) => { readonly messageId: string; readonly kind: string; readonly eventAt: string;
            readonly attachmentTypes: readonly string[] }) {
        const claim = this.hybridClaim(auth);
        const { scope } = claim;
        const target = scope.target;
        if (scope.providerSurface !== 'zalo-oa' || !target || target.oaId !== 'fixture-' + scope.accountId ||
            zaloOaFixtureOperation(target)?.kind !== 'profile') return fail('TARGET_SCOPE_MISMATCH', 403);
        const event = decode(scope);
        const native = { system: 'zalo_oa' as const, accountId: scope.accountId, objectType: 'message' as const,
            objectId: event.messageId, parentId: target.oaId };
        return this.appendChannelWebhook(claim, input, 'zalo-oa:webhook-v1', native, event);
    }

    private appendChannelWebhook(claim: Enrollment, input: ChannelWebhookCapture, operation: string,
        native: HybridNativeIdentity, facts: object) {
        if (input.enrollmentId !== claim.id || !isId(input.captureId) ||
            !Number.isSafeInteger(input.sequence) || input.sequence < 1) return fail('INPUT_INVALID');
        const observation: Record<string, unknown> = {
            method: 'official-webhook', fixture: true, sourceAuthority: 'synthetic_fixture',
            operationKey: operation,
            externalObjectId: native.objectId, observedAt: new Date().toISOString(), facts,
        };
        const upload = { captureId: input.captureId, sequence: input.sequence, pageId: claim.scope.pageId, observation };
        observation.hybridEnvelope = receiptEnvelope(claim, upload, 'official_webhook', native);
        const fingerprint = createHash('sha256').update(JSON.stringify([operation, input.sequence, native, facts])).digest('hex');
        return this.store.append(claim, upload, fingerprint);
    }
    /** API observations are built from a server-owned reader, never client authority fields. */
    async acquirePancakeTechnicalHistory(auth: unknown, body: unknown, reader: HybridFixtureReader) {
        const claim = this.hybridClaim(auth);
        this.requirePancakeMessageTarget(claim.scope);
        if (!reader.readPancakeTechnicalHistory || !this.store.assertPancakeSourceActive) return fail('HYBRID_READ_UNAVAILABLE', 503);
        return this.appendHybridProvider(auth, body, {
            read: (scope) => reader.readPancakeTechnicalHistory!(scope, () => this.store.assertPancakeSourceActive!(this.hybridClaim(auth))),
        }, undefined, PANCAKE_TECHNICAL_HISTORY);
    }

    async readPosOrderContext(auth: unknown, body: unknown, reader: HybridFixtureReader) {
        const claim = this.hybridClaim(auth);
        if (!this.store.findHybridCapture) return fail('HYBRID_READ_UNAVAILABLE', 503);
        const scope = claim.scope;
        if (!isObject(body) || Object.keys(body).sort().join() !== 'captureId,enrollmentId,orderId,sequence,shopId') return fail('INPUT_INVALID');
        if (scope.providerSurface !== 'pancake-pos' || typeof body.shopId !== 'string' ||
            typeof body.orderId !== 'string' || ![body.shopId, body.orderId].every(id => /^[1-9]\d{0,19}$/u.test(id)) ||
            scope.accountId !== body.shopId || scope.target?.orderId !== 'fixture-' + body.orderId) return fail('TARGET_SCOPE_MISMATCH', 403);
        const { shopId, orderId } = body;
        const request = { captureId: body.captureId, enrollmentId: body.enrollmentId, sequence: body.sequence };
        const ack = await this.appendHybridProvider(auth, request, reader, undefined, 'pancake-pos:context-v1');
        const receipt = await this.store.findHybridCapture(claim, ack.captureId);
        const facts = receipt?.observation.facts;
        if (receipt?.receiptId !== ack.receiptId || !isObject(facts) || facts.providerResourceId !== orderId ||
            (facts.status !== undefined && (typeof facts.status !== 'number' || !Number.isSafeInteger(facts.status)))) {
            return fail('OBSERVATION_NOT_FOUND', 404);
        }
        return { ...ack, workspaceId: scope.workspaceId, connectionId: scope.connectionId,
            shopId, orderId, nativeStatus: facts.status ?? null, completeness: 'UNKNOWN' as const };
    }

    async appendHybridProvider(auth:unknown,body:unknown,reader:HybridFixtureReader, metaLeadFormId?: string, operationKey?: string) {
        const claim=this.hybridClaim(auth);
        if ((claim.scope.providerSurface === 'meta-lead-ads') !== (metaLeadFormId !== undefined)) {
            return fail('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
        }
        if(!isObject(body)||Object.keys(body).sort().join()!=='captureId,enrollmentId,sequence'||body.enrollmentId!==claim.id||!isId(body.captureId)||!Number.isSafeInteger(body.sequence)||(body.sequence as number)<1)return fail('INPUT_INVALID');
        if(!this.store.readHybrid)return fail('HYBRID_READ_UNAVAILABLE',503);
        // Revalidate the principal before credential use. The POS replay lookup is independent of listing limits.
        const existing = operationKey === 'pancake-pos:context-v1' && this.store.findHybridCapture
            ? await this.store.findHybridCapture(claim, body.captureId)
            : (await this.store.readHybrid(claim)).find(u => u.captureId === body.captureId);
        if(existing) {
            if(existing.sequence!==body.sequence||existing.observation.method!=='official-api')return fail('RECEIPT_CONFLICT',409);
            if(existing.observation.operationKey!==operationKey)return fail('RECEIPT_CONFLICT',409);
            if (metaLeadFormId !== undefined && (!isObject(existing.observation.facts) ||
                existing.observation.facts.formId !== metaLeadFormId)) return fail('RECEIPT_CONFLICT',409);
            // JSONB reorders object keys. Replay the persisted fingerprint rather than
            // hashing its decoded metadata with a different property order.
            return this.store.append(claim,existing,existing.fingerprint??createHash('sha256').update(JSON.stringify(existing)).digest('hex'));
        }
        const beforeDispatch = async () => {
            this.hybridClaim(auth);
            return this.store.assertHybridActive?.(claim);
        };
        const result=await reader.read(claim.scope, beforeDispatch);
        if(result.native.accountId!==claim.scope.accountId||Object.entries(claim.scope.target!).some(([k,v])=>result.native[k]!==v))return fail('TARGET_SCOPE_MISMATCH',403);
        if (metaLeadFormId !== undefined && result.facts?.formId !== metaLeadFormId) return fail('TARGET_SCOPE_MISMATCH',403);
        const upload={captureId:body.captureId,sequence:body.sequence as number,pageId:claim.scope.pageId,observation:{method:'official-api',fixture:true,sourceAuthority:'synthetic_fixture',observedAt:new Date().toISOString(),native:result.native,...(result.facts?{facts:result.facts}:{}),...(operationKey ? {operationKey}:{}),
            ...(operationKey === PANCAKE_TECHNICAL_HISTORY ? { acquisition: 'ON_DEMAND_HISTORY' } : {}),
            hybridEnvelope:{} as HybridObservationEnvelope}};
        upload.observation.hybridEnvelope=receiptEnvelope(claim,upload,'official_api');
        // A provider read is identified by the signed scope and the client request.
        // If two workers read concurrently, the first committed observation wins.
        const replayIdentity = [claim.id, body.captureId, body.sequence, 'official-api', metaLeadFormId ?? null];
        if (operationKey !== undefined) replayIdentity.push(operationKey);
        const fingerprint = createHash('sha256').update(JSON.stringify(replayIdentity)).digest('hex');
        return result.credentialFence
            ? this.store.append(claim, upload, fingerprint, result.credentialFence)
            : this.store.append(claim, upload, fingerprint);
    }
    async reconcileHybrid(auth:unknown) {
        const claim=this.hybridClaim(auth);
        if(!this.store.readHybrid)return fail('HYBRID_READ_UNAVAILABLE',503);
        const receipts=await this.store.readHybrid(claim,true);
        const envelopes=receipts.map(u=>u.observation.hybridEnvelope).filter(Boolean) as HybridObservationEnvelope[];
        return reconcileHybridSources(envelopes,claim.scope);
    }

    private requirePancakeMessageTarget(scope: IntegrationScope) {
        const target = scope.target;
        if (scope.providerSurface !== 'pancake-conversations' || !target ||
            Object.keys(target).sort().join() !== 'conversationId,pageId' ||
            scope.pageId !== scope.accountId || target.pageId !== scope.pageId) {
            return fail('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
        }
        return { pageId: target.pageId, conversationId: target.conversationId };
    }

    async reconcilePancakeMessageHistory(auth: unknown, technicalOnly = false): Promise<PancakeMessageReconciliation> {
        const claim = this.hybridClaim(auth);
        const { scope } = claim;
        const target = this.requirePancakeMessageTarget(scope);
        if (!this.store.readPancakeMessageSightings) return fail('HYBRID_READ_UNAVAILABLE', 503);
        const sightings = await this.store.readPancakeMessageSightings(claim, technicalOnly);
        return { workspaceId: scope.workspaceId, connectionId: scope.connectionId, readerEnrollmentId: claim.id,
            providerSurface: 'pancake-conversations', authority: 'SYNTHETIC_PROVIDER_OBSERVATION', schemaVersion: 1,
            contentEligibility: 'METADATA_ONLY',
            coverage: { basis: 'COMMITTED_DELIVERIES', inspected: sightings.deliveries.length,
                limit: PANCAKE_MESSAGE_DELIVERY_LIMIT, truncated: sightings.truncated,
                ...(sightings.providerContinuation ? { providerContinuation: sightings.providerContinuation } : {}) },
            ...reconcilePancakeMessages({ pageId: target.pageId, conversationId: target.conversationId }, sightings.deliveries) };
    }

    async resolvePancakeTechnicalReceipt(auth: unknown, ref: PancakeTechnicalReceiptReference) {
        const claim = this.hybridClaim(auth);
        const target = this.requirePancakeMessageTarget(claim.scope);
        if (!isObject(ref) || Object.keys(ref).sort().join() !== 'messageId,receiptId' ||
            typeof ref.receiptId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(ref.receiptId) ||
            !isId(ref.messageId) || !/^(?:fixture|synthetic)-/u.test(ref.messageId)) return fail('INPUT_INVALID');
        if (!this.store.readPancakeTechnicalReceipt) return fail('HYBRID_READ_UNAVAILABLE', 503);
        const receipt = await this.store.readPancakeTechnicalReceipt(claim, ref);
        if (!receipt) return fail('OBSERVATION_NOT_FOUND', 404);
        return { workspaceId: claim.scope.workspaceId, connectionId: claim.scope.connectionId,
            ...target, authority: 'SYNTHETIC_PROVIDER_OBSERVATION' as const, completeness: 'UNKNOWN' as const,
            verification: 'UNVERIFIED' as const, schemaVersion: 1 as const, receipt,
            qualificationFacts: pancakeQualificationFacts(receipt) };
    }

    /** Internal validation fixture. No submitted provider text or contact value is persisted. */
    async resolvePancakeSyntheticConversation(auth: unknown, ref: PancakeTechnicalReceiptReference) {
        if (!allowsPancakeConversationFixture(this.env)) return fail('HYBRID_DISABLED', 404);
        const { workspaceId, connectionId, pageId, conversationId, receipt, qualificationFacts } =
            await this.resolvePancakeTechnicalReceipt(auth, ref);
        if (receipt.delivery !== 'webhook' || receipt.lifecycle !== 'upsert-observed' ||
            receipt.contactFixture !== 'SYNTHETIC_EVENING_CLASS_INQUIRY' || qualificationFacts.contactPresence !== 'PRESENT') {
            return fail('OBSERVATION_NOT_FOUND', 404);
        }
        return { ...PANCAKE_J01_CONVERSATION_FIXTURE, contactReference: { receiptId: receipt.receiptId, messageId: receipt.messageId },
            senderRole: 'UNKNOWN' as const, direction: 'UNKNOWN' as const, contactOrigin: 'UNKNOWN' as const,
            provenance: { workspaceId, connectionId, pageId, conversationId, messageId: receipt.messageId,
                receiptId: receipt.receiptId, observedAt: receipt.observedAt, occurredAt: receipt.occurredAt,
                originalEnrollmentId: receipt.originalEnrollmentId, source: 'SIGNED_SYNTHETIC_WEBHOOK' as const } };
    }

    private async loadMetaLeadQualification(auth: unknown, formId: string, leadId: string, expectedWorkspaceId?: string) {
        const claim = this.requireMetaForm(auth, formId);
        const { scope } = claim;
        if (expectedWorkspaceId !== undefined && scope.workspaceId !== expectedWorkspaceId) {
            return fail('OBSERVATION_NOT_FOUND', 404);
        }
        if (!/^[1-9]\d{0,19}$/u.test(leadId)) return fail('SCOPE_MISMATCH', 403);
        if (!this.store.readMetaLeadQualification) return fail('HYBRID_READ_UNAVAILABLE', 503);
        const observation = await this.store.readMetaLeadQualification(claim, formId, leadId);
        if (!observation) return fail('OBSERVATION_NOT_FOUND', 404);
        return { workspaceId: scope.workspaceId, readerConnectionId: scope.connectionId,
            authority: 'SYNTHETIC_PROVIDER_OBSERVATION' as const, ...observation };
    }
    async readMetaLeadQualification(auth: unknown, formId: string, leadId: string, expectedWorkspaceId?: string) {
        const observation = await this.loadMetaLeadQualification(auth, formId, leadId, expectedWorkspaceId);
        const enabled = allowsSyntheticMetaContact(this.env);
        return { ...observation, deliveries: observation.deliveries.map(({ syntheticEmailFixture, ...delivery }) => ({
            ...delivery, ...(enabled && observation.contactFieldAvailability.email === 'PRESENT' &&
                !observation.deliveryHistoryTruncated && syntheticEmailFixture === META_J02_EMAIL_FIXTURE
                ? { syntheticContactReference: delivery.receiptId } : {}),
        })) };
    }
    /** Internal fixture resolver. A technical receipt still requires Core evidence admission. */
    async resolveMetaLeadSyntheticContact(auth: unknown, formId: string, leadId: string, receiptId: string) {
        if (!allowsSyntheticMetaContact(this.env)) return fail('HYBRID_DISABLED', 404);
        const observation = await this.readMetaLeadQualification(auth, formId, leadId);
        const delivery = observation.deliveries.find(row => row.receiptId === receiptId &&
            row.syntheticContactReference === receiptId && row.source === 'SIGNED_WEBHOOK');
        if (!delivery) return fail('OBSERVATION_NOT_FOUND', 404);
        return { kind: 'email' as const, value: META_J02_FIXTURE_EMAIL, provenance: {
            workspaceId: observation.workspaceId, pageId: observation.pageId, formId, leadId,
            nativeObservationId: observation.nativeObservationId, receiptId, source: 'SIGNED_WEBHOOK' as const,
        } };
    }
    async listMetaLeadQualifications(auth: unknown, formId: string) {
        const claim = this.requireMetaForm(auth, formId);
        const { scope } = claim;
        if (!this.store.listMetaLeadQualifications) return fail('HYBRID_READ_UNAVAILABLE', 503);
        const rows = await this.store.listMetaLeadQualifications(claim, formId);
        return { workspaceId: scope.workspaceId, pageId: scope.pageId, formId, readerConnectionId: scope.connectionId,
            authority: 'SYNTHETIC_PROVIDER_OBSERVATION' as const, completeness: 'UNKNOWN' as const,
            items: rows.slice(0, META_QUALIFICATION_LIMIT), truncated: rows.length > META_QUALIFICATION_LIMIT };
    }
    private requireMetaForm(auth: unknown, formId: string) {
        const claim = this.hybridClaim(auth);
        const { scope } = claim;
        if (scope.providerSurface !== 'meta-lead-forms' || scope.accountId !== scope.pageId ||
            scope.target?.formId !== 'fixture-' + formId || Object.keys(scope.target).join() !== 'formId' ||
            ![scope.pageId, formId].every(id => /^[1-9]\d{0,19}$/u.test(id))) return fail('SCOPE_MISMATCH', 403);
        return claim;
    }
    async reconcileMessenger(auth: unknown) {
        return this.readMessenger(auth);
    }
    async messengerMessageContext(auth: unknown, messageId: string) {
        if (!messengerMessageId(messageId)) return fail('INPUT_INVALID', 400);
        const context = await this.readMessenger(auth, messageId);
        return { workspaceId:context.workspaceId, connectionId:context.connectionId, pageId:context.pageId,
            conversationId:context.conversationId, authority:context.authority, verification:context.verification,
            completeness:context.completeness, coverage:{ ...context.coverage, basis:'MATCHING_COMMITTED_DELIVERIES' as const },
            messageId, message:context.messages.find(row => row.messageId === messageId) ?? null };
    }
    private async readMessenger(auth: unknown, messageId?: string) {
        const claim = this.hybridClaim(auth);
        if (claim.scope.providerSurface !== 'meta-page-message-history' || claim.scope.accountId !== claim.scope.pageId ||
            !claim.scope.target?.conversationId) {
            return fail('PROVIDER_OPERATION_SCOPE_MISMATCH', 403);
        }
        if (!this.store.readMessengerReceipts) return fail('HYBRID_READ_UNAVAILABLE', 503);
        const receipts = await this.store.readMessengerReceipts(claim, messageId);
        return { workspaceId: claim.scope.workspaceId, connectionId: claim.scope.connectionId,
            pageId: claim.scope.pageId, conversationId: claim.scope.target.conversationId,
            ...reconcileMessengerReceipts(receipts) };
    }
}

interface ChannelWebhookCapture {
    readonly enrollmentId: string;
    readonly captureId: string;
    readonly sequence: number;
}
