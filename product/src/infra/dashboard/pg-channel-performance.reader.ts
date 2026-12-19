import type { AuthContext } from '../../ports/auth';
import type {
  ChannelPerformanceReaderPort,
  ChannelPerformanceResponse,
} from '../../ports/wave-b-product-read';
import { PostgresService } from '../postgres/postgres.service';

/**
 * W06-07 Manager Executive Cockpit Channel/Page/Staff Performance Reader.
 * Reads durable `adaptive_reconciled_record` (`page_statistics`, `staff_performance`) preserving I-08 UNKNOWN nulls.
 */
export class PgChannelPerformanceReader implements ChannelPerformanceReaderPort {
  constructor(private readonly db: PostgresService) {}

  async readChannelPerformance(actor: AuthContext): Promise<ChannelPerformanceResponse> {
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT canonical_key, account_or_resource, object_type, native_key, partition_day, resolved_fields
         FROM adaptive_reconciled_record
        WHERE workspace_id = $1 AND object_type IN ('page_statistics', 'staff_performance')
        ORDER BY partition_day DESC NULLS LAST, last_ingested_at DESC
        LIMIT 200`,
      [actor.workspaceId],
    );
    const pageStatistics: ChannelPerformanceResponse['pageStatistics'][number][] = [];
    const staffPerformance: ChannelPerformanceResponse['staffPerformance'][number][] = [];
    for (const r of res.rows) {
      const fields = (r.resolved_fields && typeof r.resolved_fields === 'object' ? r.resolved_fields : {}) as Record<string, string | number | boolean | null>;
      if (r.object_type === 'page_statistics') {
        pageStatistics.push(Object.freeze({
          canonicalKey: String(r.canonical_key),
          pageId: String(r.account_or_resource),
          partitionDay: typeof r.partition_day === 'string' ? r.partition_day : null,
          metrics: Object.freeze({ ...fields }),
        }));
      } else {
        staffPerformance.push(Object.freeze({
          canonicalKey: String(r.canonical_key),
          pageId: String(r.account_or_resource),
          staffId: typeof fields.staffId === 'string' ? fields.staffId : (typeof r.native_key === 'string' ? r.native_key : null),
          partitionDay: typeof r.partition_day === 'string' ? r.partition_day : null,
          metrics: Object.freeze({ ...fields }),
        }));
      }
    }
    return Object.freeze({
      pageStatistics: Object.freeze(pageStatistics),
      staffPerformance: Object.freeze(staffPerformance),
      completeness: 'UNKNOWN',
    });
  }
}
