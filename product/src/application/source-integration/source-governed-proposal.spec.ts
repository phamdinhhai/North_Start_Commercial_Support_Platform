import { describe, expect, it, vi } from 'vitest';
import { SourceGovernedProposalService } from './source-governed-proposal';
import type { SourceObservation, SourceReceipt } from '../../ports/source-observation';
import type { ActionProposal } from '../../domain/governed-action/governed-action.types';

const observation = (conversationId: string | null): SourceObservation => ({
  schemaVersion: 1, provider: 'pancake', route: 'pancake-synthetic', accountId: 'page-1', synthetic: true,
  sourceAuthority: 'synthetic_fixture', completeness: 'UNKNOWN', verification: 'UNVERIFIED', receiptId: 'fixture-1',
  native: { system: 'pancake', pageId: 'page-1', conversationId, messageId: 'message-1', eventId: null, revision: null },
  observedAt: '2026-11-20T00:00:00Z', occurredAt: null, lifecycle: 'upsert-observed', displayName: 'Synthetic inquiry',
  rawPayload: { utterance: 'Synthetic only', speaker: 'unknown', original: { fixture: true } },
});

const receipt = { receiptId: 'receipt-1', connectionId: 'connection-1', leadId: null, envelopeId: null,
  disposition: 'stored', quarantineReason: null, verification: 'UNVERIFIED', completeness: 'UNKNOWN' } as SourceReceipt;

const proposal = { id: 'proposal-1', workspaceId: 'workspace-1', state: 'PROPOSED', capabilityId: 'pancake.conversation.tag.update' } as unknown as ActionProposal;
const ctx = { workspaceId: 'workspace-1', userId: 'admin-1', role: 'admin' as const, isDemo: false };

describe('SourceGovernedProposalService (WP-EXT-01)', () => {
  it('turns one synthetic observation into an evidence-linked governed proposal, never an effect', async () => {
    const source = { intake: vi.fn().mockResolvedValue(receipt) };
    const actions = { propose: vi.fn().mockResolvedValue(proposal) };
    const service = new SourceGovernedProposalService(source as never, actions as never);

    const result = await service.proposeTag(ctx, 'connection-1', {
      requestKey: 'wp-ext-01-request', observation: observation('conversation-1'), tagRef: 'vip', rationale: 'Review synthetic inquiry',
    });

    expect(result.status).toBe('PROPOSED');
    expect(actions.propose).toHaveBeenCalledWith(
      { id: 'admin-1', workspaceId: 'workspace-1' },
      expect.objectContaining({
        capabilityId: 'pancake.conversation.tag.update',
        target: expect.objectContaining({ resourceType: 'conversation', resourceId: 'conversation-1' }),
        evidenceRefs: ['source-receipt:receipt-1'],
      }),
    );
    expect(actions).not.toHaveProperty('execute');
  });

  it('keeps UNKNOWN when the synthetic observation has no native conversation identity', async () => {
    const source = { intake: vi.fn().mockResolvedValue(receipt) };
    const actions = { propose: vi.fn() };
    const service = new SourceGovernedProposalService(source as never, actions as never);

    await expect(service.proposeTag(ctx, 'connection-1', {
      requestKey: 'wp-ext-01-unknown', observation: observation(null), tagRef: 'vip', rationale: 'Review',
    })).resolves.toMatchObject({ status: 'UNKNOWN', reason: 'NATIVE_CONVERSATION_ID_UNKNOWN' });
    expect(actions.propose).not.toHaveBeenCalled();
  });

  it('rejects extra command fields before source intake', async () => {
    const source = { intake: vi.fn() };
    const service = new SourceGovernedProposalService(source as never, { propose: vi.fn() } as never);
    await expect(service.proposeTag(ctx, 'connection-1', {
      requestKey: 'r', observation: observation('c'), tagRef: 'vip', rationale: 'Review', extra: true,
    } as never)).rejects.toMatchObject({ code: 'INPUT_INVALID', status: 400 });
    expect(source.intake).not.toHaveBeenCalled();
  });
});
