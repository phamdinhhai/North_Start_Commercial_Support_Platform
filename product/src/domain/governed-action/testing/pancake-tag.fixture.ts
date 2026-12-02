import { type CapabilityDefinition } from '../capability-catalog';

export const PANCAKE_TAG_FIXTURE = Object.freeze({
  id: 'pancake.conversation.tag.update',
  family: 'pancake',
  riskClass: 'LOW',
  impact: ['external_record'],
  consequential: true,
  description: 'SYNTHETIC: add or remove a conversation tag in the external inbox.',
  reversibility: 'COMPENSATION_ONLY',
  constraintKind: 'none',
  resourceType: 'conversation',
  arguments: { tagRef: { kind: 'ref' }, operation: { kind: 'enum', values: ['ADD', 'REMOVE'] } },
  enabledByDefault: false,
} satisfies CapabilityDefinition);
