import type { AuthContext } from '../../ports/auth';
import {
  SourceIntegrationError,
  type SourceConnection,
  type SourceConversationPage,
  type SourceReceipt,
} from '../../ports/source-observation';
import type { ZaloPersonalFixtureDecoder } from '../../ports/zalo-personal-fixture';
import type { SourceIntegrationService } from './source-integration.service';

export interface ZaloPersonalConnectionHealth {
  readonly connectionId: string;
  readonly workspaceId: string;
  readonly provider: 'zalo-personal';
  readonly route: 'zalo-personal-synthetic';
  readonly accountId: string;
  readonly status: 'active' | 'revoked';
  readonly health: 'SYNTHETIC_ONLY';
  readonly capabilities: {
    readonly incomingFixtureIntake: true;
    readonly outboundMessaging: false;
    readonly friendRequests: false;
    readonly bulkCollection: false;
    readonly sessionScraping: false;
  };
  readonly delivery: {
    readonly receiptCount: number | null;
    readonly quarantineCount: number | null;
    readonly lastReceiptAt: string | null;
  };
  readonly verification: 'UNVERIFIED';
  readonly completeness: 'UNKNOWN';
}

export interface ZaloPersonalProtectedContext {
  readonly item: SourceConversationPage['items'][number];
  readonly verification: 'UNVERIFIED';
  readonly completeness: 'UNKNOWN';
}

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SAFE_CONVERSATION_ID_RE = /^[A-Za-z0-9:_./-]{1,256}$/u;

/**
 * Bounded synthetic Zalo Personal connection slice over the shared
 * SourceIntegrationService authority (ADR-005/006/007/009).
 *
 * Scope:
 * - Distinct `zalo-personal` / `zalo-personal-synthetic` connection creation & health.
 * - Scoped incoming synthetic text fixture intake (no credentials, QR/session, outbound,
 *   friend requests, or bulk collection).
 * - Deduplication, quarantine, native identity, and protected read-only Inbox readback
 *   delegated to shared source-integration storage and authorization.
 */
export class ZaloPersonalConnectionService {
  constructor(private readonly sources: SourceIntegrationService, private readonly fixture: ZaloPersonalFixtureDecoder) {}

  async createConnection(ctx: AuthContext, accountId: string): Promise<SourceConnection> {
    if (typeof accountId !== 'string' || !accountId.trim() || accountId.length > 256 || /[\x00-\x1f\x7f]/u.test(accountId)) {
      throw new SourceIntegrationError('INPUT_INVALID', 400);
    }
    return this.sources.createConnection(ctx, {
      provider: 'zalo-personal',
      route: 'zalo-personal-synthetic',
      pageId: accountId,
    });
  }

  async revokeConnection(ctx: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.requireZaloPersonalConnection(ctx, connectionId);
    return this.sources.revokeConnection(ctx, connection.id);
  }

  async listConnectionHealth(ctx: AuthContext): Promise<{
    readonly items: readonly ZaloPersonalConnectionHealth[];
    readonly verification: 'UNVERIFIED';
    readonly completeness: 'UNKNOWN';
  }> {
    const connections = await this.sources.listConnections(ctx);
    return {
      items: connections
        .filter(connection => connection.provider === 'zalo-personal')
        .map(toHealthView),
      verification: 'UNVERIFIED',
      completeness: 'UNKNOWN',
    };
  }

  async connectionHealth(ctx: AuthContext, connectionId: string): Promise<ZaloPersonalConnectionHealth> {
    const connection = await this.requireZaloPersonalConnection(ctx, connectionId);
    const listed = (await this.sources.listConnections(ctx)).find(item => item.id === connection.id);
    return toHealthView(listed ?? connection);
  }

  async exampleFixture(ctx: AuthContext, connectionId: string) {
    const connection = await this.requireActiveZaloPersonalConnection(ctx, connectionId);
    const fixture = structuredClone(this.fixture.example) as {
      payload: { accountId: string; message: { recipientId: string } };
    };
    fixture.payload.accountId = connection.pageId;
    fixture.payload.message.recipientId = connection.pageId;
    return {
      fixture,
      classification: 'FABRICATED_EXAMPLE_NOT_PROVIDER_EVIDENCE' as const,
    };
  }

  async intakeIncomingMessage(
    ctx: AuthContext,
    connectionId: string,
    input: { readonly fixture: unknown; readonly claimResponsibility: boolean },
  ): Promise<SourceReceipt> {
    const connection = await this.requireActiveZaloPersonalConnection(ctx, connectionId);
    if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.claimResponsibility !== 'boolean') {
      throw new SourceIntegrationError('INPUT_INVALID', 400);
    }
    let observation;
    try {
      observation = this.fixture.decode(input.fixture, connection.pageId);
    } catch (error) {
      if (error instanceof Error && error.message === 'ACCOUNT_MISMATCH') {
        throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
      }
      throw new SourceIntegrationError('SOURCE_SCHEMA_INVALID', 400);
    }
    return this.sources.intake(ctx, connection.id, observation, {
      claimResponsibility: input.claimResponsibility,
    });
  }

  async listConversations(
    ctx: AuthContext,
    options: {
      readonly connectionId?: string;
      readonly accountId?: string;
      readonly conversationId?: string;
      readonly limit?: number;
      readonly cursor?: string;
    } = {},
  ): Promise<SourceConversationPage> {
    if (options.connectionId !== undefined && !UUID_RE.test(options.connectionId)) {
      throw new SourceIntegrationError('INPUT_INVALID', 400);
    }
    return this.sources.conversations(ctx, {
      provider: 'zalo-personal',
      ...(options.connectionId !== undefined ? { connectionId: options.connectionId } : {}),
      ...(options.accountId !== undefined ? { pageId: options.accountId } : {}),
      ...(options.conversationId !== undefined ? { conversationId: options.conversationId } : {}),
      ...(options.limit !== undefined ? { limit: options.limit } : {}),
      ...(options.cursor !== undefined ? { cursor: options.cursor } : {}),
    });
  }

  async readProtectedContext(
    ctx: AuthContext,
    conversationId: string,
    scope: { readonly connectionId?: string; readonly accountId?: string } = {},
  ): Promise<ZaloPersonalProtectedContext> {
    if (!SAFE_CONVERSATION_ID_RE.test(conversationId)) {
      throw new SourceIntegrationError('INPUT_INVALID', 400);
    }
    if (scope.connectionId !== undefined && !UUID_RE.test(scope.connectionId)) {
      throw new SourceIntegrationError('INPUT_INVALID', 400);
    }
    const page = await this.sources.conversations(ctx, {
      conversationId,
      provider: 'zalo-personal',
      limit: 2,
      ...(scope.connectionId !== undefined ? { connectionId: scope.connectionId } : {}),
      ...(scope.accountId !== undefined ? { pageId: scope.accountId } : {}),
    });
    const matches = page.items.filter(
      candidate => candidate.conversationId === conversationId && candidate.provider === 'zalo-personal',
    );
    if (!matches.length) throw new SourceIntegrationError('CONVERSATION_NOT_FOUND', 404);
    if (matches.length > 1 || page.nextCursor !== null) {
      throw new SourceIntegrationError('CONVERSATION_SCOPE_AMBIGUOUS', 409);
    }
    return {
      item: matches[0],
      verification: 'UNVERIFIED',
      completeness: 'UNKNOWN',
    };
  }

  private async requireZaloPersonalConnection(ctx: AuthContext, connectionId: string): Promise<SourceConnection> {
    if (!UUID_RE.test(connectionId)) throw new SourceIntegrationError('INPUT_INVALID', 400);
    const connection = await this.sources.connection(ctx, connectionId);
    if (connection.provider !== 'zalo-personal' || connection.route !== 'zalo-personal-synthetic') {
      throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
    }
    return connection;
  }

  private async requireActiveZaloPersonalConnection(ctx: AuthContext, connectionId: string): Promise<SourceConnection> {
    const connection = await this.requireZaloPersonalConnection(ctx, connectionId);
    if (connection.status !== 'active') throw new SourceIntegrationError('CONNECTION_REVOKED', 403);
    return connection;
  }
}

function toHealthView(connection: SourceConnection): ZaloPersonalConnectionHealth {
  return {
    connectionId: connection.id,
    workspaceId: connection.workspaceId,
    provider: 'zalo-personal',
    route: 'zalo-personal-synthetic',
    accountId: connection.pageId,
    status: connection.status,
    health: 'SYNTHETIC_ONLY',
    capabilities: {
      incomingFixtureIntake: true,
      outboundMessaging: false,
      friendRequests: false,
      bulkCollection: false,
      sessionScraping: false,
    },
    delivery: {
      receiptCount: connection.delivery?.receiptCount ?? null,
      quarantineCount: connection.delivery?.quarantineCount ?? null,
      lastReceiptAt: connection.delivery?.lastReceiptAt ?? null,
    },
    verification: 'UNVERIFIED',
    completeness: 'UNKNOWN',
  };
}
