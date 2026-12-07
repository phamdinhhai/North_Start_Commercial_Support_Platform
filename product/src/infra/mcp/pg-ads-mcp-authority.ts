import type { AdsMcpBinding } from '../../ports/ads-mcp';
import type { McpProvenanceEvent, McpProvenanceSink } from '../../ports/mcp-runtime';
import type { PostgresService } from '../postgres/postgres.service';

export class PgAdsMcpAuthority implements McpProvenanceSink {
  constructor(private readonly db: PostgresService) {}

  async record(event: McpProvenanceEvent) {
      // Persist fixed operational fields only. Keep tool content, credentials, server labels and session IDs out.
      const { id, bindingId, providerId, connectionId, actorId, actorRole, action, outcome, toolName, reasonCode, completeness } = event;
      await this.db.query(`INSERT INTO product_event (workspace_id, event_type, payload, release_version, flag_exposure)
        VALUES ($1, 'mcp_execution', $2::jsonb, '0.1.0', '{}'::jsonb)`,
      [event.workspaceId, JSON.stringify({ id, bindingId, providerId, connectionId, actorId, actorRole, action, outcome, toolName, reasonCode, completeness })]);
  }

  async binding(workspaceId: string, connectionId: string) {
      const result = await this.db.query<AdsMcpBinding>(`SELECT b.provider, b.advertiser_scope AS "accountId", b.credential_version AS "credentialVersion"
        FROM ads_provider_binding b
        JOIN source_connection c ON c.workspace_id=b.workspace_id AND c.id=b.connection_id
          AND c.provider=b.provider AND c.route=b.provider || '-reporting' AND c.page_id=b.advertiser_scope AND c.status='active'
        JOIN synthetic_provider_credential v ON v.workspace_id=b.workspace_id AND v.connection_id=b.connection_id
          AND v.provider=b.provider AND v.account_id=b.advertiser_scope AND v.version=b.credential_version
          AND v.revoked_at IS NULL AND v.expires_at>clock_timestamp()
        WHERE b.workspace_id=$1 AND b.connection_id=$2 AND b.purpose='acquisition-reporting'`, [workspaceId, connectionId]);
      if (result.rows.length !== 1) return null;
      const row = result.rows[0]!;
      return { ...row, credentialVersion: Number(row.credentialVersion) };
  }
}
