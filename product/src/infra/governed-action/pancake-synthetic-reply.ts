import type { TargetResource, Verification } from '../../domain/governed-action/governed-action.types';
import type { ActionExecutor, ActionRequest, ActionVerifier } from '../../ports/governed-action';

export interface PancakeSyntheticReplyDraft {
  readonly workspaceId: string;
  readonly pageId: string;
  readonly conversationId: string;
  readonly replyToMessageId: string;
  readonly conversationRevision: string;
  readonly draftRef: string;
}

export interface PancakeSyntheticReplyEffect extends PancakeSyntheticReplyDraft {
  readonly attemptKey: string;
  readonly messageRef: string;
}

export interface PancakeSyntheticReplySimulator {
  current(signal: AbortSignal): Promise<{ readonly revision: string; readonly replyToMessageId: string } | null>;
  dispatch(draft: PancakeSyntheticReplyDraft, attemptKey: string, signal: AbortSignal): Promise<void>;
  observe(attemptKey: string, signal: AbortSignal): Promise<PancakeSyntheticReplyEffect | null>;
}

const fixtureId = /^fixture-[A-Za-z0-9_-]{1,120}$/u;
const capabilityId = 'pancake.message.send';

export function createPancakeSyntheticReplyPorts(
  draft: PancakeSyntheticReplyDraft, simulator: PancakeSyntheticReplySimulator, env: NodeJS.ProcessEnv,
): { target: TargetResource; executor: ActionExecutor; verifier: ActionVerifier } {
  if (env.DEPLOYMENT_MODE !== 'test' || env.NODE_ENV !== 'test' || env.PANCAKE_REPLY_FIXTURE_ENABLED !== 'true' ||
      /^(prod|production|pilot)$/iu.test((env.APP_MODE ?? '').trim()) ||
      ![draft.workspaceId, draft.pageId, draft.conversationId, draft.replyToMessageId, draft.conversationRevision, draft.draftRef]
        .every(value => typeof value === 'string' && fixtureId.test(value))) {
    throw new Error('PANCAKE_REPLY_FIXTURE_UNAVAILABLE');
  }
  const binding = Object.freeze({
    workspaceId: draft.workspaceId, pageId: draft.pageId, conversationId: draft.conversationId,
    replyToMessageId: draft.replyToMessageId, conversationRevision: draft.conversationRevision, draftRef: draft.draftRef,
  });
  const target = Object.freeze({ provider: 'pancake', accountId: binding.pageId,
    resourceType: 'conversation', resourceId: binding.conversationId });
  const matches = (request: Omit<ActionRequest, 'attempt'>) => {
    const args = request.arguments;
    return request.workspaceId === binding.workspaceId && request.capabilityId === capabilityId &&
      request.target.provider === target.provider && request.target.accountId === target.accountId &&
      request.target.resourceType === target.resourceType && request.target.resourceId === target.resourceId &&
      args !== null && typeof args === 'object' && !Array.isArray(args) &&
      Object.keys(args).join() === 'draftRef' && (args as { draftRef?: unknown }).draftRef === binding.draftRef;
  };
  const current = async (signal: AbortSignal) => {
    const value = await simulator.current(signal);
    return value?.revision === binding.conversationRevision && value.replyToMessageId === binding.replyToMessageId;
  };

  return {
    target,
    executor: {
      mode: 'synthetic',
      async execute(request, signal) {
        if (!matches(request) || !await current(signal) || signal.aborted) {
          return { status: 'NOT_APPLIED', reason: 'REPLY_CONTEXT_UNAVAILABLE' };
        }
        await simulator.dispatch(binding, request.idempotencyKey, signal);
        // A simulator acknowledgement only establishes that the request returned.
        return { status: 'APPLIED', reason: 'SIMULATOR_ACKNOWLEDGED' };
      },
    },
    verifier: {
      async readCurrentState(request, signal) {
        if (!matches(request) || !await current(signal) || signal.aborted) {
          return { status: 'UNKNOWN', reason: 'REPLY_CONTEXT_UNAVAILABLE' };
        }
        return { status: 'OBSERVED', synthetic: true,
          value: { conversationRevision: binding.conversationRevision, replyToMessageId: binding.replyToMessageId } };
      },
      async readback(request, signal): Promise<Verification> {
        const effect = matches(request) && !signal.aborted ? await simulator.observe(request.idempotencyKey, signal) : null;
        const observedAt = new Date().toISOString();
        if (!effect || signal.aborted || effect.attemptKey !== request.idempotencyKey ||
            !Object.entries(binding).every(([name, value]) => effect[name as keyof PancakeSyntheticReplyDraft] === value) ||
            !fixtureId.test(effect.messageRef)) {
          return { observation: 'UNKNOWN', evidence: { synthetic: true }, observedAt, reason: 'SEND_UNRESOLVED' };
        }
        return { observation: 'EXECUTED', observedAt, reason: 'SIMULATED_REPLY_OBSERVED',
          evidence: { synthetic: true, messageRef: effect.messageRef, replyToMessageId: binding.replyToMessageId } };
      },
    },
  };
}
