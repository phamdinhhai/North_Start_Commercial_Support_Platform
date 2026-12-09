import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import type {
  SourceConnection,
  SourceConversation,
  SourceIntegrationStore,
  SourceObservation,
  SourceReceipt,
} from '../../ports/source-observation';
import { decodeZaloPersonalSynthetic, ZALO_PERSONAL_SYNTHETIC_FIXTURE } from '../../adapters/zalo-personal-synthetic/zalo-personal-fixture';
import { SourceIntegrationService } from './source-integration.service';
import { ZaloPersonalConnectionService } from './zalo-personal-connection';

const connectionId = '00000000-0000-4000-8000-000000000091';
const pancakeConnectionId = '00000000-0000-4000-8000-000000000092';
const admin: AuthContext = { workspaceId: 'ws-zalo', userId: 'admin-1', role: 'admin', isDemo: false };
const sales: AuthContext = { workspaceId: 'ws-zalo', userId: 'sales-1', role: 'sales', isDemo: false };

function makeConnection(overrides: Partial<SourceConnection> = {}): SourceConnection {
  return {
    id: connectionId,
    workspaceId: 'ws-zalo',
    provider: 'zalo-personal',
    route: 'zalo-personal-synthetic',
    pageId: 'synthetic-zalo-personal-account-1',
    status: 'active',
    health: 'SYNTHETIC_ONLY',
    delivery: {
      receiptCount: 2,
      quarantineCount: 1,
      lastReceiptAt: '2026-12-06T00:00:00.000Z',
    },
    ...overrides,
  };
}

function makeConversation(overrides: Partial<SourceConversation> = {}): SourceConversation {
  return {
    canonicalId: JSON.stringify([
      'ws-zalo',
      connectionId,
      'zalo-personal',
      'synthetic-zalo-personal-account-1',
      'synthetic-zalo-thread-1',
    ]),
    conversationId: 'synthetic-zalo-thread-1',
    connectionId,
    pageId: 'synthetic-zalo-personal-account-1',
    provider: 'zalo-personal',
    messages: [
      {
        messageId: 'synthetic-zalo-msg-1',
        conversationId: 'synthetic-zalo-thread-1',
        pageId: 'synthetic-zalo-personal-account-1',
        observedAt: '2026-12-06T00:00:00.000Z',
        utterance: 'Fabricated Zalo Personal enquiry',
        speaker: 'customer',
        receiptId: 'synthetic-zalo-personal-receipt-1',
        verification: 'UNVERIFIED',
        completeness: 'UNKNOWN',
      },
    ],
    associatedLeads: [{ leadId: 'lead-1', displayName: 'Fabricated Zalo Personal contact', status: 'New' }],
    associationState: 'known',
    messageHistoryLimit: 100,
    messageHistoryTruncated: false,
    completeness: 'UNKNOWN',
    verification: 'UNVERIFIED',
    ...overrides,
  };
}

function setup(options: {
  connections?: SourceConnection[];
  conversations?: SourceConversation[];
  nextCursor?: string | null;
  enabled?: boolean;
} = {}) {
  const connections = options.connections ?? [makeConnection()];
  const receipt: SourceReceipt = {
    receiptId: 'synthetic-zalo-personal-receipt-1',
    connectionId,
    leadId: 'lead-1',
    envelopeId: 'env-1',
    disposition: 'stored',
    quarantineReason: null,
    verification: 'UNVERIFIED',
    completeness: 'UNKNOWN',
  };
  const store = {
    getConnection: vi.fn(async (workspaceId: string, id: string) =>
      connections.find(item => item.workspaceId === workspaceId && item.id === id) ?? null),
    listConnections: vi.fn(async (workspaceId: string) =>
      connections.filter(item => item.workspaceId === workspaceId)),
    createConnection: vi.fn(async (_ctx: AuthContext, input: Pick<SourceConnection, 'provider' | 'route' | 'pageId'>) =>
      makeConnection({ provider: input.provider, route: input.route, pageId: input.pageId })),
    revokeConnection: vi.fn(async (_ctx: AuthContext, id: string) =>
      makeConnection({ id, status: 'revoked' })),
    intake: vi.fn(async (_ctx: AuthContext, _connectionId: string, _obs: SourceObservation) => receipt),
    evidence: vi.fn().mockResolvedValue([]),
    conversationPage: vi.fn(async () => ({
      items: options.conversations ?? [makeConversation()],
      nextCursor: options.nextCursor ?? null,
    })),
  } satisfies SourceIntegrationStore;
  const sourceService = new SourceIntegrationService(store, vi.fn(), options.enabled ?? true);
  const service = new ZaloPersonalConnectionService(sourceService, {
    example: ZALO_PERSONAL_SYNTHETIC_FIXTURE,
    decode: decodeZaloPersonalSynthetic,
  });
  return { store, sourceService, service };
}

describe('ZaloPersonalConnectionService bounded synthetic slice', () => {
  it('creates a distinct zalo-personal synthetic connection and projects honest health without live or outbound claims', async () => {
    const pancake = makeConnection({
      id: pancakeConnectionId,
      provider: 'pancake',
      route: 'pancake-synthetic',
      pageId: 'pancake-page-1',
    });
    const { store, service } = setup({ connections: [makeConnection(), pancake] });

    const created = await service.createConnection(admin, 'synthetic-zalo-personal-account-1');
    expect(created).toMatchObject({
      provider: 'zalo-personal',
      route: 'zalo-personal-synthetic',
      pageId: 'synthetic-zalo-personal-account-1',
      health: 'SYNTHETIC_ONLY',
    });
    expect(store.createConnection).toHaveBeenCalledWith(admin, {
      provider: 'zalo-personal',
      route: 'zalo-personal-synthetic',
      pageId: 'synthetic-zalo-personal-account-1',
    });

    const list = await service.listConnectionHealth(admin);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toEqual({
      connectionId,
      workspaceId: 'ws-zalo',
      provider: 'zalo-personal',
      route: 'zalo-personal-synthetic',
      accountId: 'synthetic-zalo-personal-account-1',
      status: 'active',
      health: 'SYNTHETIC_ONLY',
      capabilities: {
        incomingFixtureIntake: true,
        outboundMessaging: false,
        friendRequests: false,
        bulkCollection: false,
        sessionScraping: false,
      },
      delivery: {
        receiptCount: 2,
        quarantineCount: 1,
        lastReceiptAt: '2026-12-06T00:00:00.000Z',
      },
      verification: 'UNVERIFIED',
      completeness: 'UNKNOWN',
    });

    const single = await service.connectionHealth(admin, connectionId);
    expect(single.provider).toBe('zalo-personal');
    expect(single.capabilities.outboundMessaging).toBe(false);
    await expect(service.connectionHealth(admin, pancakeConnectionId)).rejects.toMatchObject({
      code: 'SOURCE_SCOPE_MISMATCH',
      status: 403,
    });
  });

  it('scopes incoming fixture intake to the active Zalo Personal connection and blocks mismatches or revoked connections', async () => {
    const { store, service } = setup();
    const example = await service.exampleFixture(admin, connectionId);
    expect(example.classification).toBe('FABRICATED_EXAMPLE_NOT_PROVIDER_EVIDENCE');

    const receipt = await service.intakeIncomingMessage(admin, connectionId, {
      fixture: example.fixture,
      claimResponsibility: false,
    });
    expect(receipt).toMatchObject({
      receiptId: 'synthetic-zalo-personal-receipt-1',
      disposition: 'stored',
      verification: 'UNVERIFIED',
      completeness: 'UNKNOWN',
    });
    expect(store.intake).toHaveBeenCalledTimes(1);
    expect(store.intake.mock.calls[0][2]).toMatchObject({
      provider: 'zalo-personal',
      route: 'zalo-personal-synthetic',
      accountId: 'synthetic-zalo-personal-account-1',
      native: {
        system: 'zalo-personal',
        pageId: 'synthetic-zalo-personal-account-1',
        conversationId: 'synthetic-zalo-thread-1',
        messageId: 'synthetic-zalo-msg-1',
      },
    });

    const foreignAccount = structuredClone(ZALO_PERSONAL_SYNTHETIC_FIXTURE);
    foreignAccount.payload.accountId = 'other-zalo-account';
    foreignAccount.payload.message.recipientId = 'other-zalo-account';
    await expect(
      service.intakeIncomingMessage(admin, connectionId, {
        fixture: foreignAccount,
        claimResponsibility: false,
      }),
    ).rejects.toMatchObject({ code: 'SOURCE_SCOPE_MISMATCH', status: 403 });

    const revokedSetup = setup({ connections: [makeConnection({ status: 'revoked' })] });
    await expect(
      revokedSetup.service.intakeIncomingMessage(admin, connectionId, {
        fixture: example.fixture,
        claimResponsibility: false,
      }),
    ).rejects.toMatchObject({ code: 'CONNECTION_REVOKED', status: 403 });
    expect(revokedSetup.store.intake).not.toHaveBeenCalled();
  });

  it('reads scoped Zalo Personal conversations and protected context read-only while failing closed on ambiguity', async () => {
    const { store, service } = setup();
    const list = await service.listConversations(sales, {
      connectionId,
      accountId: 'synthetic-zalo-personal-account-1',
      limit: 10,
    });
    expect(list.items).toHaveLength(1);
    expect(store.conversationPage).toHaveBeenCalledWith('ws-zalo', 'sales-1', {
      provider: 'zalo-personal',
      connectionId,
      pageId: 'synthetic-zalo-personal-account-1',
      limit: 10,
      actorRole: 'sales',
    });

    const context = await service.readProtectedContext(sales, 'synthetic-zalo-thread-1', {
      connectionId,
      accountId: 'synthetic-zalo-personal-account-1',
    });
    expect(context).toMatchObject({
      item: {
        provider: 'zalo-personal',
        conversationId: 'synthetic-zalo-thread-1',
        connectionId,
      },
      verification: 'UNVERIFIED',
      completeness: 'UNKNOWN',
    });

    const ambiguous = setup({
      conversations: [
        makeConversation(),
        makeConversation({
          connectionId: pancakeConnectionId,
          canonicalId: JSON.stringify([
            'ws-zalo',
            pancakeConnectionId,
            'zalo-personal',
            'other-account',
            'synthetic-zalo-thread-1',
          ]),
        }),
      ],
    });
    await expect(ambiguous.service.readProtectedContext(sales, 'synthetic-zalo-thread-1')).rejects.toMatchObject({
      code: 'CONVERSATION_SCOPE_AMBIGUOUS',
      status: 409,
    });

    const missing = setup({ conversations: [] });
    await expect(missing.service.readProtectedContext(sales, 'synthetic-zalo-thread-1')).rejects.toMatchObject({
      code: 'CONVERSATION_NOT_FOUND',
      status: 404,
    });
  });

  it('denies non-admin mutations and fails closed when source integration is disabled', async () => {
    const { store, service } = setup();
    await expect(service.createConnection(sales, 'synthetic-zalo-personal-account-1')).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
    await expect(service.listConnectionHealth(sales)).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
    expect(store.createConnection).not.toHaveBeenCalled();

    const disabled = setup({ enabled: false });
    await expect(disabled.service.listConnectionHealth(admin)).rejects.toMatchObject({
      code: 'SOURCE_INTEGRATION_DISABLED',
      status: 404,
    });
  });
});
