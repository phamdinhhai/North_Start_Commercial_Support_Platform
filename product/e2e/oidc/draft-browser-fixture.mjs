export const draftFixture = Object.freeze({
  pageId: 'governed-draft-page', conversationId: 'governed-draft-conversation',
  receiptId: 'governed-draft-receipt', topic: 'moonstonepayment',
});

export async function seedDraftFixture(source, actor) {
  const { pageId, conversationId, receiptId, topic } = draftFixture;
  const connection = await source.createConnection(actor, { provider: 'pancake', route: 'pancake-synthetic', pageId });
  await source.intake(actor, connection.id, {
    schemaVersion: 1, accountId: pageId, provider: 'pancake', route: 'pancake-synthetic',
    synthetic: true, sourceAuthority: 'synthetic_fixture', verification: 'UNVERIFIED', completeness: 'UNKNOWN',
    lifecycle: 'upsert-observed', receiptId, displayName: 'Synthetic governed draft',
    native: { system: 'pancake', conversationId, pageId, messageId: 'governed-draft-message', eventId: null, revision: null },
    observedAt: new Date().toISOString(), occurredAt: null,
    rawPayload: { utterance: topic, speaker: 'customer', original: { fabricated: true } },
  });
  return { connectionId: connection.id, pageId, conversationId };
}
