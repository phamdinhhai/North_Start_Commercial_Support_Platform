import { describe, expect, it } from 'vitest';
import { decodeZaloPersonalSynthetic } from './zalo-personal-fixture';
import { projectSyntheticZcaMessage } from './zca-message.fixture';
import { zcaGroupMessage, zcaUserMessage } from './zca-message.test-support';

const capture = {
  synthetic: true as const, accountId: 'account-fixture', receiptId: 'receipt-fixture',
  displayName: 'Synthetic donor message', observedAt: '2026-12-06T00:00:00.000Z',
};
const message = {
  uidFrom: 'sender-fixture', idTo: '0', msgType: 'webchat', msgId: 'msg-fixture', cliMsgId: 'cli-fixture',
  ts: '1796515200000', content: 'Fabricated donor enquiry',
};

describe('zca-js offline model projection', () => {
  it('reuses UserMessage normalization and strips unrelated donor metadata', () => {
    const event = zcaUserMessage(capture.accountId, { ...message, unfamiliarMetadata: 'discard fixture' });
    const fixture = projectSyntheticZcaMessage(event, capture);
    const observation = decodeZaloPersonalSynthetic(fixture, capture.accountId);
    expect(observation).toMatchObject({
      provider: 'zalo-personal', accountId: capture.accountId, synthetic: true, verification: 'UNVERIFIED', completeness: 'UNKNOWN',
      receiptId: capture.receiptId, occurredAt: '2026-12-06T00:00:00.000Z',
      native: { conversationId: message.uidFrom, messageId: message.msgId },
      rawPayload: { utterance: message.content },
    });
    expect(JSON.stringify(fixture)).not.toContain('unfamiliarMetadata');
  });

  it('rejects group, self, attachments, account mismatch and missing native identity', () => {
    const denied = [
      zcaGroupMessage(capture.accountId, { ...message }),
      zcaUserMessage(capture.accountId, { ...message, uidFrom: '0' }),
      zcaUserMessage(capture.accountId, { ...message, content: { href: 'synthetic://attachment' } }),
      zcaUserMessage('another-fixture', { ...message }),
      zcaUserMessage(capture.accountId, { ...message, msgId: '' }),
    ];
    for (const event of denied) expect(() => projectSyntheticZcaMessage(event, capture)).toThrow();
  });
});
