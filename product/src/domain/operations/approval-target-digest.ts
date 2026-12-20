import { createHash } from 'node:crypto';

/** Stable digest so target resolvers, clients and tests compute identical approval target digests. */
export function approvalTargetDigest(parts: readonly (string | number | null)[]): string {
  return createHash('sha256').update(parts.map((p) => String(p ?? '')).join('\u001f'), 'utf8').digest('hex');
}
