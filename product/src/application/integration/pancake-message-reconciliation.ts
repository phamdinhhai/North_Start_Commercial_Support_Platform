import { normalizePancakeOccurredAt, type PancakeMessageReconciliation,
  type PancakeMessageSighting } from '../../ports/pancake-message-sighting';

function agreement<Value>(deliveries: readonly PancakeMessageSighting[], read: (item: PancakeMessageSighting) => Value | undefined) {
  const values = new Set(deliveries.filter(item => item.lifecycle === 'upsert-observed').map(read));
  values.delete(undefined);
  const value = values.values().next().value;
  if (values.size > 1) return { status: 'DISAGREEMENT' } as const;
  return value === undefined ? { status: 'UNKNOWN' } as const : { status: 'OBSERVED', value } as const;
}

/** One technical view per native message in a single authorized conversation. */
export function reconcilePancakeMessages(target: { pageId: string; conversationId: string }, sightings: readonly PancakeMessageSighting[]) {
  const byId = new Map<string, PancakeMessageSighting[]>();
  for (const sighting of sightings) {
    const messages = byId.get(sighting.messageId) ?? [];
    messages.push(sighting);
    byId.set(sighting.messageId, messages);
  }
  const items = Array.from(byId, ([messageId, deliveries]): PancakeMessageReconciliation['items'][number] => {
    const times = new Set(deliveries.map(item => normalizePancakeOccurredAt(item.occurredAt)).filter(time => time !== null));
    const lifecycles = new Set(deliveries.map(item => item.lifecycle));
    const webhook = deliveries.some(item => item.delivery === 'webhook');
    const history = deliveries.some(item => item.delivery === 'history');
    const presence = webhook && history ? 'matched' : webhook ? 'webhook_only' : 'history_only';
    const conflictingFacts: ('occurredAt' | 'lifecycle')[] = [];
    if (times.size > 1) conflictingFacts.push('occurredAt');
    if (lifecycles.size > 1) conflictingFacts.push('lifecycle');
    const metadataAgreement = {
      channel: agreement(deliveries, item => item.channel), phoneDetection: agreement(deliveries, item => item.phoneDetection),
      attachmentPresence: agreement(deliveries, item => item.attachmentPresence), parentCommentId: agreement(deliveries, item => item.parentCommentId),
      originalTextAvailability: agreement(deliveries, item => item.originalTextAvailability),
    };
    return {
      identity: { ...target, messageId },
      presence,
      status: conflictingFacts.length ? 'conflict' : presence,
      occurredAt: times.size === 1 ? [...times][0] : null,
      lifecycle: lifecycles.size === 1 ? deliveries[0].lifecycle : null,
      conflictingFacts,
      unknownFacts: times.size === 0 ? ['occurredAt'] : [],
      deliveries,
      ...(Object.values(metadataAgreement).some(field => field.status !== 'UNKNOWN') ? { metadataAgreement } : {}),
    };
  });
  items.sort((a, b) => {
    if (a.occurredAt !== b.occurredAt) return (a.occurredAt ?? '~') < (b.occurredAt ?? '~') ? -1 : 1;
    return a.identity.messageId.localeCompare(b.identity.messageId);
  });
  return { items, completeness: 'UNKNOWN', verification: 'UNVERIFIED' } as const;
}
