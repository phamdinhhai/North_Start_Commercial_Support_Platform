import { describe, expect, it } from 'vitest';
import { createPancakeSyntheticReplyPorts, type PancakeSyntheticReplyDraft, type PancakeSyntheticReplyEffect } from './pancake-synthetic-reply';
import { GovernedActionService } from '../../application/governed-action/governed-action.service';
import type { ActionActor } from '../../domain/governed-action/governed-action.types';
import { createSyntheticActionPorts } from './synthetic-runtime';

const draft: PancakeSyntheticReplyDraft = { workspaceId: 'fixture-workspace', pageId: 'fixture-page',
  conversationId: 'fixture-conversation', replyToMessageId: 'fixture-message', conversationRevision: 'fixture-revision', draftRef: 'fixture-draft' };
const env = { DEPLOYMENT_MODE: 'test', NODE_ENV: 'test', PANCAKE_REPLY_FIXTURE_ENABLED: 'true' };
function simulator() {
  let effect: PancakeSyntheticReplyEffect | null = null;
  let current = { revision: draft.conversationRevision, replyToMessageId: draft.replyToMessageId };
  return {
    current: async () => current,
    dispatch: async (value: PancakeSyntheticReplyDraft, attemptKey: string) => {
      effect = { ...value, attemptKey, messageRef: 'fixture-reply' };
    },
    observe: async () => effect,
    setCurrent(value: typeof current) { current = value; },
  };
}
describe('Pancake governed reply simulator boundary', () => {
  it('uses one approved intent and recovers only by matching independent readback', async () => {
    const capabilityId = 'pancake.message.send';
    const proposer: ActionActor = { kind: 'human', id: 'fixture-proposer', workspaceId: draft.workspaceId };
    const approver: ActionActor = { kind: 'human', id: 'fixture-approver', workspaceId: draft.workspaceId };
    const runtime = createSyntheticActionPorts({ enabled: [{ capabilityId, workspaceId: draft.workspaceId }],
      actors: [proposer, approver], clock: () => new Date(), policy: {
        constraints: { maxBudgetDeltaPercent: 0, protectedAccountIds: [], approvalTtlMs: 120_000 },
        proposers: [proposer.id], approvers: [approver.id], executors: [proposer.id], readers: '*',
      },
    });
    const provider = simulator();
    let dispatches = 0;
    const ports = createPancakeSyntheticReplyPorts(draft, { ...provider, async dispatch(value, key, signal) {
      dispatches++;
      await provider.dispatch(value, key);
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
    } }, env);
    const deps = { ...runtime, ...ports, executionTimeoutMs: 25, outcomeAssertionsEnabled: false };
    const service = new GovernedActionService(deps);
    const intent = { capabilityId, target: ports.target, arguments: { draftRef: draft.draftRef },
      rationale: 'Fabricated customer-care reply', requestKey: 'fixture-intent' };
    const proposal = await service.propose(proposer, intent);
    expect((await service.propose(proposer, intent)).id).toBe(proposal.id);
    await expect(service.propose(proposer, { ...intent, arguments: { draftRef: 'fixture-other-draft' } }))
      .rejects.toMatchObject({ code: 'REQUEST_KEY_CONFLICT' });
    const reviewed = await service.preview(proposer, proposal.id);
    await service.authorize(approver, proposal.id, { reviewedArgumentDigest: reviewed.argumentDigest,
      reviewedPreviewDigest: reviewed.preview!.previewDigest, reason: 'Approved fixture reply' });
    expect((await service.execute(proposer, proposal.id)).state).toBe('UNKNOWN');
    await expect(service.execute(proposer, proposal.id)).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN_RETRY_REFUSED' });

    const missingEffect = createPancakeSyntheticReplyPorts(draft, simulator(), env);
    const restarted = new GovernedActionService({ ...deps, ...missingEffect });
    expect((await restarted.verify(proposer, proposal.id)).state).toBe('UNKNOWN');
    const verification = await service.verify(proposer, proposal.id);
    expect(verification).toMatchObject({ state: 'SUCCEEDED_VERIFIED', outcome: {
      verification: { observation: 'EXECUTED', evidence: { synthetic: true, messageRef: 'fixture-reply' } },
    } });
    expect(dispatches).toBe(1);
  });

  it('requires current context and verifies the exact simulated effect', async () => {
    const state = simulator();
    const ports = createPancakeSyntheticReplyPorts(draft, state, env);
    const request = { workspaceId: draft.workspaceId, proposalId: 'proposal', capabilityId: 'pancake.message.send',
      target: ports.target, arguments: { draftRef: draft.draftRef }, canonicalArguments: '{"draftRef":"fixture-draft"}',
      argumentDigest: 'digest', idempotencyKey: 'fixture-attempt', attempt: 1 };
    await expect(ports.executor.execute(request, new AbortController().signal)).resolves.toMatchObject({ status: 'APPLIED' });
    await expect(ports.verifier.readback(request, new AbortController().signal)).resolves.toMatchObject({
      observation: 'EXECUTED', reason: 'SIMULATED_REPLY_OBSERVED',
    });
  });
  it('keeps stale context and acknowledged-but-unread effects unresolved', async () => {
    const state = simulator();
    const ports = createPancakeSyntheticReplyPorts(draft, state, env);
    const request = { workspaceId: draft.workspaceId, proposalId: 'proposal', capabilityId: 'pancake.message.send',
      target: ports.target, arguments: { draftRef: draft.draftRef }, canonicalArguments: '{"draftRef":"fixture-draft"}',
      argumentDigest: 'digest', idempotencyKey: 'fixture-attempt', attempt: 1 };
    state.setCurrent({ revision: 'fixture-new-revision', replyToMessageId: draft.replyToMessageId });
    await expect(ports.executor.execute(request, new AbortController().signal)).resolves.toMatchObject({ status: 'NOT_APPLIED' });
    const unknown = await ports.verifier.readback(request, new AbortController().signal);
    expect(unknown).toMatchObject({ observation: 'UNKNOWN', reason: 'SEND_UNRESOLVED' });
  });
  it('refuses production composition', () => {
    expect(() => createPancakeSyntheticReplyPorts(draft, simulator(), { DEPLOYMENT_MODE: 'production', NODE_ENV: 'production',
      PANCAKE_REPLY_FIXTURE_ENABLED: 'true' })).toThrow('PANCAKE_REPLY_FIXTURE_UNAVAILABLE');
  });

  it('does not promote acknowledgement or a reply to the wrong message to verification', async () => {
    const state = simulator();
    const ports = createPancakeSyntheticReplyPorts(draft, { ...state,
      async observe(attemptKey) { return { ...draft, attemptKey, replyToMessageId: 'fixture-other-message', messageRef: 'fixture-reply' }; },
    }, env);
    const request = { workspaceId: draft.workspaceId, proposalId: 'proposal', capabilityId: 'pancake.message.send',
      target: ports.target, arguments: { draftRef: draft.draftRef }, canonicalArguments: '{"draftRef":"fixture-draft"}',
      argumentDigest: 'digest', idempotencyKey: 'fixture-attempt', attempt: 1 };
    const signal = new AbortController().signal;
    await expect(ports.executor.execute(request, signal)).resolves.toMatchObject({ reason: 'SIMULATOR_ACKNOWLEDGED' });
    await expect(ports.verifier.readback(request, signal)).resolves.toMatchObject({ observation: 'UNKNOWN', reason: 'SEND_UNRESOLVED' });
  });
});
