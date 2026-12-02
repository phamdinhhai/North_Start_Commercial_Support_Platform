/** Narrow technical evidence. For scheduled acquisition, the source receipt is
 * the original durable reference and a distinct capture ID may be unavailable. */
export interface PancakeMessageSighting {
  readonly messageId: string;
  readonly occurredAt: string | null;
  readonly lifecycle: 'upsert-observed' | 'deletion-labelled';
  readonly receiptId: string;
  readonly captureId: string | null;
  readonly observedAt: string;
  readonly recordedAt?: string;
  readonly delivery: 'webhook' | 'history';
}

export function normalizePancakeOccurredAt(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const parts = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/u.exec(value);
  if (!parts || typeof value !== 'string' || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 19) !== parts[1]) throw new Error('PANCAKE_MESSAGE_TIME_INVALID');
  return `${parts[1]}.${(parts[2] ?? '').padEnd(6, '0')}Z`;
}
