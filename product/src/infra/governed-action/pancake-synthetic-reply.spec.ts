import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bindPancakeSyntheticReplyDraft, createPancakeSyntheticReplyPorts,
  type PancakeSyntheticReplyDraft, type PancakeSyntheticReplyEffect } from './pancake-synthetic-reply';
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
  it('reconstitutes the approved binding in another process and keeps missing effect knowledge unknown', () => {
    const source = pathToFileURL(resolve('src/infra/governed-action/pancake-synthetic-reply.ts')).href;
    const child = (input: object) => JSON.parse(execFileSync(process.execPath, ['--no-warnings', '--experimental-strip-types', '--input-type=module', '-e', `
      import { readFileSync } from 'node:fs';
      const { source, draft, key, env, approvedDraftRef } = JSON.parse(readFileSync(0, 'utf8'));
      const { bindPancakeSyntheticReplyDraft, createPancakeSyntheticReplyPorts } = await import(source);
      const bindingKey = Buffer.from(key, 'base64');
      if (!approvedDraftRef) {
        console.log(JSON.stringify({ ref: bindPancakeSyntheticReplyDraft(draft, bindingKey), pid: process.pid }));
      } else {
        const simulator = { current: async () => ({ revision: draft.conversationRevision, replyToMessageId: draft.replyToMessageId }),
          dispatch: async () => { throw Error('Unexpected redispatch'); }, observe: async () => null };
        const ports = createPancakeSyntheticReplyPorts(draft, simulator, env, { bindingKey, approvedDraftRef, isCurrentGrant: async () => true });
        const request = { workspaceId: draft.workspaceId, capabilityId: 'pancake.message.send', target: ports.target,
          arguments: { draftRef: approvedDraftRef }, idempotencyKey: 'fixture-original-attempt' };
        const signal = new AbortController().signal;
        const current = await ports.verifier.readCurrentState(request, signal);
        const readback = await ports.verifier.readback(request, signal);
        console.log(JSON.stringify({ pid: process.pid, current, readback }));
      }`], { input: JSON.stringify(input), encoding: 'utf8', timeout: 8000, windowsHide: true }));
    const common = { source, draft, env, key: randomBytes(32).toString('base64') };
    const first = child(common);
    const second = child({ ...common, approvedDraftRef: first.ref });
    expect(first.pid).not.toBe(second.pid);
    expect(second).toMatchObject({ current: { status: 'OBSERVED', value: { replyToMessageId: draft.replyToMessageId } },
      readback: { observation: 'UNKNOWN', reason: 'SEND_UNRESOLVED' } });
  }, 10_000);

  it('rejects changed approved context and checks current grant before dispatch or observation', async () => {
    const bindingKey = randomBytes(32);
    const approvedDraftRef = bindPancakeSyntheticReplyDraft(draft, bindingKey);
    const authority = { bindingKey, approvedDraftRef, isCurrentGrant: async () => false };
    const provider = simulator();
    expect(() => createPancakeSyntheticReplyPorts({ ...draft, conversationRevision: 'fixture-new' }, provider, env, authority))
      .toThrow('PANCAKE_REPLY_BINDING_INVALID');
    const ports = createPancakeSyntheticReplyPorts(draft, provider, env, authority);
    const request = { workspaceId: draft.workspaceId, capabilityId: 'pancake.message.send', target: ports.target,
      arguments: { draftRef: approvedDraftRef }, idempotencyKey: 'fixture-attempt', attempt: 1, proposalId: 'proposal',
      canonicalArguments: '{}', argumentDigest: 'digest' };
    const signal = new AbortController().signal;
    await expect(ports.executor.execute(request, signal)).resolves.toMatchObject({ status: 'NOT_APPLIED' });
    await expect(ports.verifier.readback(request, signal)).resolves.toMatchObject({ observation: 'UNKNOWN', reason: 'SEND_UNRESOLVED' });
  });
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
