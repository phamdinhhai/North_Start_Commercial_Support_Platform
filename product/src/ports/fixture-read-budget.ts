import { IntegrationError, type IntegrationScope } from './integration';

/** Per-process admission for synthetic provider work. Durable receipt replay skips admission. */
export class FixtureReadBudget {
  private readonly entries = new Map<string, { start: number; last: number; count: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  consume(scope: Pick<IntegrationScope, 'workspaceId' | 'connectionId'>, now = this.now()) {
    for (const [key, entry] of this.entries) {
      if (now - entry.start >= 60_000) this.entries.delete(key);
    }
    const key = JSON.stringify([scope.workspaceId, scope.connectionId]);
    const entry = this.entries.get(key);
    if ((entry && (entry.count >= 25 || now - entry.last < 1_000)) || (!entry && this.entries.size >= 64)) {
      throw new IntegrationError('LOCAL_RATE_LIMIT', 429);
    }
    this.entries.set(key, { start: entry?.start ?? now, last: now, count: (entry?.count ?? 0) + 1 });
  }
}
