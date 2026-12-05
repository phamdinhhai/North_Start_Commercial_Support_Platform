/**
 * R4.16.4 Native Conversation Attention — PostgreSQL 16 Timezone Catalog Probe (`T4164-05`).
 *
 * Dual-layer defense against Node 22 ICU vs PostgreSQL 16 tzdb drift and POSIX sign inversion:
 *   1. Validates via domain `validateIanaTimezone` (rejects POSIX offsets `+07:00`, `UTC+7`,
 *      `GMT-7`, `Etc/GMT*`, control chars, unknown ICU zones).
 *   2. Queries PostgreSQL `pg_timezone_names` for an exact `name = $1` match.
 */

import type { TimezoneCatalogProbe } from '../../ports/conversation-attention';
import { validateIanaTimezone } from '../../domain/attention/timezone-policy';
import type { SqlExecutor } from '../postgres/postgres.service';

export class PgTimezoneValidator implements TimezoneCatalogProbe {
  constructor(private readonly db: SqlExecutor) {}

  async hasTimezone(ianaTimezone: string): Promise<boolean> {
    const domainCheck = validateIanaTimezone(ianaTimezone);
    if (!domainCheck.valid) {
      return false;
    }
    const result = await this.db.query<{ name: string }>(
      'SELECT name FROM pg_timezone_names WHERE name = $1 LIMIT 1',
      [domainCheck.canonicalTimezone],
    );
    return result.rows.length === 1;
  }
}
