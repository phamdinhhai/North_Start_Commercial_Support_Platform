import { describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../ports/auth';
import { createHmacContentDigester, InMemoryWorkspaceKeyring } from '../../ports/content-digester';
import type { SourceObservation, SourceReceipt } from '../../ports/source-observation';
import type { SqlExecutor } from '../postgres/postgres.service';
import type { PgAttentionStore } from './pg-attention.store';
import {
  buildAutoObserveCommandId,
  buildAutoObserveCommandPayload,
  createAttentionReceiptIntakeObserver,
  isReceiptEligibleForAttentionIntake,
  type SourceReceiptAppendedInTx,
} from './attention-receipt-intake-observer';

const CONNECTION_ID = '11111111-1111-4111-8111-111111111111';
const ENVELOPE_ID = '22222222-2222-4222-8222-222222222222';
const LEAD_ID = '33333333-3333-4333-8333-333333333333';

function makeDigester(ws = 'ws-1') {
  const kr = new InMemoryWorkspaceKeyring();
  kr.rotate(ws, 'k1', Buffer.alloc(32, 3));
  return createHmacContentDigester(kr);
}

function makeEvent(overrides: {
  ctx?: Partial<AuthContext>;
  observation?: Partial<SourceObservation>;
  receipt?: Partial<SourceReceipt>;
  sameEventRedelivery?: boolean;
} = {}): SourceReceiptAppendedInTx {
  const ctx: AuthContext = {
    workspaceId: 'ws-1',
    userId: 'admin-1',
    role: 'admin',
    isDemo: false,
    ...overrides.ctx,
  };
  const observation: SourceObservation = {
    schemaVersion: 1,
    provider: 'pancake',
    route: 'pancake-synthetic',
    accountId: 'page-1',
    synthetic: true,
    sourceAuthority: 'synthetic_fixture',
    completeness: 'UNKNOWN',
    verification: 'UNVERIFIED',
    receiptId: 'rcpt-1',
    native: {
      system: 'pancake',
      pageId: 'page-1',
      conversationId: 'conv-1',
      messageId: 'msg-1',
      eventId: null,
      revision: null,
    },
    observedAt: '2026-11-28T10:00:00.000Z',
    occurredAt: '2026-11-28T10:00:00.000Z',
    lifecycle: 'upsert-observed',
    displayName: 'Customer',
    rawPayload: {
      utterance: 'Hello',
      speaker: 'customer',
      original: {},
    },
    ...overrides.observation,
  };
  const receipt: SourceReceipt = {
    receiptId: observation.receiptId,
    connectionId: CONNECTION_ID,
    leadId: LEAD_ID,
    envelopeId: ENVELOPE_ID,
    disposition: 'stored',
    quarantineReason: null,
    verification: 'UNVERIFIED',
    completeness: 'UNKNOWN',
    ...overrides.receipt,
  };
  return {
    ctx,
    connectionId: CONNECTION_ID,
    observation,
    receipt,
    sameEventRedelivery: overrides.sameEventRedelivery ?? false,
  };
}

describe('Attention receipt-intake observer (unit)', () => {
  it('returns undefined when feature flag is OFF (zero Attention queries/writes)', () => {
    const observeReceiptInTx = vi.fn();
    const observer = createAttentionReceiptIntakeObserver({
      enabled: false,
      attentionStore: { observeReceiptInTx } as unknown as PgAttentionStore,
      digester: () => makeDigester(),
    });
    expect(observer).toBeUndefined();
    expect(observeReceiptInTx).not.toHaveBeenCalled();
  });

  it('derives deterministic, bounded command IDs and canonical payloads', () => {
    const a = buildAutoObserveCommandId(CONNECTION_ID, 'rcpt-very-long-'.repeat(20));
    const b = buildAutoObserveCommandId(CONNECTION_ID, 'rcpt-very-long-'.repeat(20));
    const c = buildAutoObserveCommandId(CONNECTION_ID, 'rcpt-other');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a.length).toBeLessThanOrEqual(128);
    expect(/^[\x21-\x7e]+$/.test(a)).toBe(true);

    const payload = buildAutoObserveCommandPayload({
      connectionId: CONNECTION_ID,
      receiptId: 'rcpt-1',
      envelopeId: ENVELOPE_ID,
      idempotencyKey: a,
    });
    expect(payload).toBe(JSON.stringify(['attention-observe', CONNECTION_ID, 'rcpt-1', ENVELOPE_ID, a]));
  });

  it('skips ineligible receipts without calling observeReceiptInTx', async () => {
    const observeReceiptInTx = vi.fn();
    const observer = createAttentionReceiptIntakeObserver({
      enabled: true,
      attentionStore: { observeReceiptInTx } as unknown as PgAttentionStore,
      digester: () => makeDigester(),
    })!;
    const tx = { query: vi.fn() } as unknown as SqlExecutor;

    const ineligible: SourceReceiptAppendedInTx[] = [
      makeEvent({ receipt: { quarantineReason: 'UNKNOWN_NATIVE_ID', envelopeId: null } }),
      makeEvent({ receipt: { envelopeId: null } }),
      makeEvent({ observation: { native: { system: 'pancake', pageId: 'page-1', conversationId: null, messageId: 'm', eventId: null, revision: null } } }),
      makeEvent({ observation: { native: { system: 'pancake', pageId: 'page-1', conversationId: '   ', messageId: 'm', eventId: null, revision: null } } }),
      makeEvent({ observation: { native: { system: 'pancake', pageId: ' \t ', conversationId: 'conv-1', messageId: 'm', eventId: null, revision: null } } }),
      makeEvent({ observation: { native: { system: 'pancake', pageId: 'page-1', conversationId: 'conv\n1', messageId: 'm', eventId: null, revision: null } } }),
      makeEvent({ observation: { native: { system: null, pageId: 'page-1', conversationId: 'conv-1', messageId: 'm', eventId: null, revision: null } } }),
      makeEvent({ observation: { lifecycle: 'deletion-labelled' } }),
      makeEvent({ observation: { rawPayload: { utterance: 'x', speaker: 'unknown', original: {} } } }),
      makeEvent({ sameEventRedelivery: true }),
      makeEvent({
        receipt: { disposition: 'object_aligned' },
        observation: { native: { system: 'meta', pageId: 'page-1', conversationId: 'conv-1', messageId: 'm', eventId: null, revision: null } },
      }),
    ];

    for (const ev of ineligible) {
      expect(isReceiptEligibleForAttentionIntake(ev)).toBe(false);
      await observer.onReceiptAppendedInTx(tx, ev);
    }
    expect(observeReceiptInTx).not.toHaveBeenCalled();
    expect(tx.query).not.toHaveBeenCalled();
  });

  it('invokes observeReceiptInTx with null staffEventActorId for ingestion workers and non-customer skip flag', async () => {
    const observeReceiptInTx = vi.fn().mockResolvedValue(null);
    const digester = makeDigester();
    const observer = createAttentionReceiptIntakeObserver({
      enabled: true,
      attentionStore: { observeReceiptInTx } as unknown as PgAttentionStore,
      digester: () => digester,
    })!;
    const tx = { query: vi.fn() } as unknown as SqlExecutor;

    const workerEvent = makeEvent({
      ctx: { userId: 'sync-worker:stream-1', role: 'viewer' },
      observation: { rawPayload: { utterance: 'Hi', speaker: 'staff', original: {} } },
    });
    await observer.onReceiptAppendedInTx(tx, workerEvent);

    expect(observeReceiptInTx).toHaveBeenCalledTimes(1);
    const [, passedCtx, passedInput, passedPayload, passedDigester, passedOptions] =
      observeReceiptInTx.mock.calls[0];
    expect(passedCtx).toEqual(workerEvent.ctx);
    expect(passedInput.connectionId).toBe(CONNECTION_ID);
    expect(passedInput.receiptId).toBe('rcpt-1');
    expect(passedInput.envelopeId).toBe(ENVELOPE_ID);
    expect(passedInput.idempotencyKey).toBe(buildAutoObserveCommandId(CONNECTION_ID, 'rcpt-1'));
    expect(passedPayload).toBe(buildAutoObserveCommandPayload(passedInput));
    expect(passedDigester).toBe(digester);
    expect(passedOptions).toEqual({
      staffEventActorId: null,
      skipWhenNoObligationForNonCustomer: true,
    });

    const fabricatedEvent = makeEvent({
      ctx: { userId: 'fabricated-service:conn-1', role: 'viewer' },
      observation: { rawPayload: { utterance: 'Hi', speaker: 'staff', original: {} } },
    });
    await observer.onReceiptAppendedInTx(tx, fabricatedEvent);
    expect(observeReceiptInTx.mock.calls[1][5]).toEqual({
      staffEventActorId: null,
      skipWhenNoObligationForNonCustomer: true,
    });
  });

  it('recognizes bot receipts via original.isBot / actorClass / senderType as eligible', () => {
    const botEvent = makeEvent({
      observation: {
        rawPayload: { utterance: 'Auto reply', speaker: 'unknown', original: { isBot: true } },
      },
    });
    expect(isReceiptEligibleForAttentionIntake(botEvent)).toBe(true);
  });

  it('keeps distinct_event receipts eligible even on an existing native message', () => {
    const distinctEv = makeEvent({
      receipt: { disposition: 'distinct_event' },
      observation: {
        native: {
          system: 'pancake',
          pageId: 'page-1',
          conversationId: 'conv-1',
          messageId: 'msg-1',
          eventId: 'ev-2',
          revision: null,
        },
      },
    });
    expect(isReceiptEligibleForAttentionIntake(distinctEv)).toBe(true);
  });
});
