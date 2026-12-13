import type { AuthContext } from '../../ports/auth';
import { SourceIntegrationError, type PancakeInboxConnector, type SourceConnection, type SourceIntegrationStore, type SourceEvidencePageOptions, type SourceEvidence, type SourceConversationPage, type SourceConversationQuery } from '../../ports/source-observation';
import { validateSourceObservation } from './validation';
import { assertSourceAdmission, assertSourceNativeIdentity, projectSourceTrust } from '../source-trust/source-trust';
import { resolveRuntimeClassification } from '../runtime/runtime-policy';
import {
  ALLOWED_SCOPED_PILOT_OPERATIONS,
  evaluateScopedReadPilot,
  hasActiveScopedReadPilotForWorkspace,
  isScopedReadPilotLiveRouteAllowed,
  type ScopedActivationRuntime,
  type ScopedPilotReadOperation,
} from '../integration/provider-scoped-activation';

export interface SourceIntegrationAllowedModes {
  readonly synthetic: boolean;
  readonly live: boolean;
}

type ConversationFilters = Omit<SourceConversationQuery, 'actorRole' | 'scopedPancakeConnectors'>;

/** ADR-006/007: workspace-scoped source integration supporting strict synthetic vs authorized live separation. */
export class SourceIntegrationService {
  constructor(
    private readonly store: SourceIntegrationStore,
    private readonly authorizeLead: (ctx: AuthContext, leadId: string) => Promise<unknown>,
    private readonly enabled = false,
    private readonly allowedModes: SourceIntegrationAllowedModes = { synthetic: true, live: true },
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly resolveRuntime: () => ScopedActivationRuntime = () => resolveRuntimeClassification(this.env),
    private readonly now: () => Date = () => new Date(),
  ) {}

  private resolveDisabledScopedRuntime(): ScopedActivationRuntime | null {
    try {
      const runtime = this.resolveRuntime();
      return runtime.providerExecutionMode === 'disabled' ? runtime : null;
    } catch {
      return null;
    }
  }

  private hasScopedPilotOperationalAccess(ctx?: AuthContext | null): boolean {
    if (!ctx?.workspaceId) return false;
    const runtime = this.resolveDisabledScopedRuntime();
    if (!runtime) return false;
    return hasActiveScopedReadPilotForWorkspace(
      ctx.workspaceId,
      ALLOWED_SCOPED_PILOT_OPERATIONS,
      this.env,
      this.now(),
      runtime,
    );
  }

  private isScopedPilotLiveAllowed(
    ctx: AuthContext,
    provider: SourceConnection['provider'],
    route: SourceConnection['route'],
    operation: ScopedPilotReadOperation,
  ): boolean {
    const runtime = this.resolveDisabledScopedRuntime();
    if (!runtime) return false;
    return isScopedReadPilotLiveRouteAllowed({
      workspaceId: ctx.workspaceId,
      provider,
      route,
      operations: [operation],
      env: this.env,
      now: this.now(),
      runtime,
    });
  }

  private gate(ctx?: AuthContext | null, operation: ScopedPilotReadOperation = 'read') {
    if (this.enabled) return;
    const runtime = this.resolveDisabledScopedRuntime();
    if (ctx?.workspaceId && runtime && hasActiveScopedReadPilotForWorkspace(
      ctx.workspaceId, [operation], this.env, this.now(), runtime,
    )) return;
    throw new SourceIntegrationError('SOURCE_INTEGRATION_DISABLED', 404);
  }
  private admin(ctx: AuthContext, operation: ScopedPilotReadOperation = 'read') {
    this.gate(ctx, operation);
    if (!ctx || !ctx.userId || !ctx.workspaceId) throw new SourceIntegrationError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new SourceIntegrationError('FORBIDDEN', 403);
  }

  private assertVisibleLiveConnection(ctx: AuthContext, connection: SourceConnection, operation: ScopedPilotReadOperation) {
    if (this.enabled || connection.health !== 'LIVE_READ_ONLY') return;
    if (connection.workspaceId !== ctx.workspaceId || !this.isScopedPilotLiveAllowed(ctx, connection.provider, connection.route, operation)) {
      throw new SourceIntegrationError('CONNECTION_NOT_FOUND', 404);
    }
  }
  async createConnection(ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>) {
    this.admin(ctx, 'validate');
    const provider = input?.provider as string;
    const adsProvider = ['google-ads', 'tiktok-ads', 'meta-ads'].includes(provider);
    const validRoute = adsProvider
      ? input.route === `${provider}-reporting` || input.route === `${provider}-live` || input.route === `${provider}-synthetic`
      : provider === 'pancake'
        ? input.route === 'pancake-synthetic' || input.route === 'pancake-page-api' || input.route === 'pancake-pos-api'
        : provider === 'meta-page'
          ? input.route === 'meta-page-synthetic' || input.route === 'meta-page-api'
          : provider === 'zalo-oa'
            ? input.route === 'zalo-oa-synthetic' || input.route === 'zalo-oa-api'
            : provider === 'zalo-personal'
              ? input.route === 'zalo-personal-synthetic' || input.route === 'zalo-personal-companion'
              : provider === 'hubspot'
                ? input.route === 'hubspot-synthetic' || input.route === 'hubspot-private-app' || input.route === 'hubspot-oauth'
                : input.route === `${provider}-synthetic`;
    if (!input || Object.keys(input).sort().join() !== 'pageId,provider,route' ||
      !['pancake', 'meta-page', 'zalo-oa', 'zalo-personal', 'google-ads', 'tiktok-ads', 'meta-ads', 'hubspot'].includes(provider) || !validRoute ||
      typeof input.pageId !== 'string' || !input.pageId || input.pageId.length > 256 || /[\x00-\x1f\x7f]/.test(input.pageId))
      throw new SourceIntegrationError('INPUT_INVALID', 400);
    const isLiveRoute = [
      'pancake-page-api',
      'pancake-pos-api',
      'meta-page-api',
      'zalo-oa-api',
      'zalo-personal-companion',
      'hubspot-private-app',
      'hubspot-oauth',
      'google-ads-live',
      'tiktok-ads-live',
      'meta-ads-live',
    ].includes(input.route);
    if (isLiveRoute) {
      const liveAllowed = this.allowedModes.live
        || this.isScopedPilotLiveAllowed(ctx, input.provider, input.route, 'validate');
      if (!liveAllowed) throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
    }
    if (!isLiveRoute && !this.allowedModes.synthetic) throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
    return this.store.createConnection(ctx, input);
  }
  async revokeConnection(ctx: AuthContext, id: string, revokeCredential?: (connection: SourceConnection) => Promise<unknown>) {
    if (!ctx?.workspaceId || !ctx.userId) throw new SourceIntegrationError('UNAUTHORIZED', 401);
    if (ctx.isDemo || ctx.role !== 'admin') throw new SourceIntegrationError('FORBIDDEN', 403);
    const connection = this.store.getConnection
      ? await this.store.getConnection(ctx.workspaceId, id)
      : (await this.store.listConnections(ctx.workspaceId)).find((candidate) => candidate.id === id);
    if (!this.enabled) {
      const runtime = this.resolveDisabledScopedRuntime();
      if (!runtime || (runtime.identityMode !== 'oidc-live' && runtime.identityMode !== 'oidc-local-idp')) {
        throw new SourceIntegrationError('SOURCE_INTEGRATION_DISABLED', 404);
      }
      if (connection?.health !== 'LIVE_READ_ONLY') {
        throw new SourceIntegrationError('CONNECTION_NOT_FOUND', 404);
      }
    }
    if (!connection || connection.workspaceId !== ctx.workspaceId) {
      throw new SourceIntegrationError('CONNECTION_NOT_FOUND', 404);
    }
    await revokeCredential?.(connection);
    return this.store.revokeConnection(ctx, id);
  }
  async listConnections(ctx: AuthContext) {
    this.admin(ctx, 'read');
    const connections = await this.store.listConnections(ctx.workspaceId);
    return connections.filter((connection) => {
      try { this.assertVisibleLiveConnection(ctx, connection, 'read'); return true; }
      catch { return false; }
    });
  }
  async connection(ctx: AuthContext, id: string) {
    this.admin(ctx, 'read');
    const connection = this.store.getConnection ? await this.store.getConnection(ctx.workspaceId, id) :
      (await this.store.listConnections(ctx.workspaceId)).find(c => c.id === id);
    if (!connection) throw new SourceIntegrationError('CONNECTION_NOT_FOUND', 404);
    this.assertVisibleLiveConnection(ctx, connection, 'read');
    return connection;
  }
  async intake(ctx: AuthContext, connectionId: string, value: unknown, options: {claimResponsibility:boolean} = {claimResponsibility:false}) {
    this.admin(ctx, 'sync');
    if (!options || Object.keys(options).join() !== 'claimResponsibility' || typeof options.claimResponsibility !== 'boolean') throw new SourceIntegrationError('INPUT_INVALID', 400);
    if (!this.enabled && options.claimResponsibility) throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
    const observation = validateSourceObservation(value);
    if (observation.synthetic && !this.allowedModes.synthetic) throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
    if (!observation.synthetic) {
      const liveAllowed = this.allowedModes.live
        || this.isScopedPilotLiveAllowed(ctx, observation.provider, observation.route, 'sync');
      if (!liveAllowed) throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
    }
    assertSourceNativeIdentity(observation);
    const connection = await this.connection(ctx, connectionId);
    assertSourceAdmission(observation, { workspaceId: ctx.workspaceId, connection });
    return this.store.intake(ctx, connectionId, observation, options);
  }
  async evidence(ctx: AuthContext, leadId: string, options: SourceEvidencePageOptions = {}) {
    if (!this.enabled) throw new SourceIntegrationError('SOURCE_INTEGRATION_DISABLED', 404);
    await this.authorizeLead(ctx, leadId);
    const page = this.store.evidencePage ? await this.store.evidencePage(ctx.workspaceId, leadId, ctx.userId, options) :
      { items: await this.store.evidence(ctx.workspaceId, leadId, ctx.userId), nextCursor: null };
    return {
      items: page.items.map(sourceEvidenceView),
      limit: this.store.evidencePage ? (options.limit ?? 20) : 100,
      nextCursor: page.nextCursor,
      possiblyTruncated: page.nextCursor !== null || (!this.store.evidencePage && page.items.length === 100),
      verification: 'UNVERIFIED' as const,
      completeness: 'UNKNOWN' as const,
    };
  }
  async protectedConversation(ctx: AuthContext, options: Omit<ConversationFilters, 'cursor' | 'limit'> & { conversationId: string }) {
    const page = await this.conversations(ctx, { ...options, limit: 2 });
    const matches = page.items.filter(candidate => candidate.conversationId === options.conversationId);
    if (!matches.length) throw new SourceIntegrationError('CONVERSATION_NOT_FOUND', 404);
    if (matches.length > 1 || page.nextCursor !== null) throw new SourceIntegrationError('CONVERSATION_SCOPE_AMBIGUOUS', 409);
    if (!this.store.recordConversationContextAccess) throw new SourceIntegrationError('CONVERSATION_READ_UNAVAILABLE', 503);
    const item = matches[0];
    const { conversationId, connectionId, pageId, provider } = item;
    await this.store.recordConversationContextAccess(ctx, { conversationId, connectionId, pageId, provider }, item.messages.length);
    return { item, completeness: 'UNKNOWN' as const, verification: 'UNVERIFIED' as const };
  }
  private scopedPancakeInboxConnectors(ctx: AuthContext): readonly PancakeInboxConnector[] {
    const runtime = this.resolveDisabledScopedRuntime();
    if (!runtime || (runtime.identityMode !== 'oidc-live' && runtime.identityMode !== 'oidc-local-idp')
      || ctx.isDemo || this.env.PILOT_SYNTHETIC_ONLY === 'true'
      || this.env.SOURCE_INTEGRATION_SYNTHETIC_ENABLED === 'true' || this.env.EXTERNAL_OAUTH_FIXTURE_ENABLED === 'true') return [];
    const connectors: readonly PancakeInboxConnector[] = ['pancake-page-token-api', 'pancake-remote-mcp'];
    const now = this.now();
    return connectors.filter((connectorId) => evaluateScopedReadPilot({
      workspaceId: ctx.workspaceId, connectorId, operation: 'read', env: this.env, now, runtime,
    }).allowed);
  }

  async hasScopedPancakeInbox(ctx: AuthContext): Promise<boolean> {
    const connectors = this.scopedPancakeInboxConnectors(ctx);
    if (connectors.length === 0 || !this.store.hasScopedPancakeInbox) return false;
    return this.store.hasScopedPancakeInbox(ctx.workspaceId, connectors);
  }

  async conversations(ctx: AuthContext, options: ConversationFilters = {}): Promise<SourceConversationPage> {
    if (!ctx?.workspaceId || !ctx.userId) throw new SourceIntegrationError('UNAUTHORIZED', 401);
    const scope = this.enabled ? undefined : this.scopedPancakeInboxConnectors(ctx);
    if (scope?.length === 0) throw new SourceIntegrationError('SOURCE_INTEGRATION_DISABLED', 404);
    if (!this.store.conversationPage) throw new SourceIntegrationError('CONVERSATION_READ_UNAVAILABLE', 503);
    return this.store.conversationPage(ctx.workspaceId, ctx.userId, {
      ...options, actorRole: ctx.role, ...(scope ? { scopedPancakeConnectors: scope } : {}),
    });
  }
}

/** Explicit allowlist: neither original wrappers nor keyed content digests leave the service. */
export function sourceEvidenceView({receipt,observation,envelope}:SourceEvidence) {
    return {receipt,observation,trust:projectSourceTrust(observation),envelope:{
      envelopeId:envelope.envelopeId,connection:envelope.connection,externalRecordId:envelope.externalRecordId,
      sourceCapturedAt:envelope.sourceCapturedAt,ingestedAt:envelope.ingestedAt,isSynthetic:envelope.isSynthetic,
      acquisitionMode:envelope.acquisitionMode,acquisitionSource:envelope.acquisitionSource,
      rawPayload:{utterance:(envelope.rawPayload as SourceRaw).utterance,speaker:(envelope.rawPayload as SourceRaw).speaker},
    }};
}
type SourceRaw = {utterance:string;speaker:string};
