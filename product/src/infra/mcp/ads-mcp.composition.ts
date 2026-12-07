import { resolve } from 'node:path';
import { AdsMcpApplicationService, type AdsMcpBinding, type AdsMcpProviderAdapter } from '../../application/mcp/ads-mcp-application.service';
import { McpRuntimeService } from '../../application/mcp/mcp-runtime.service';
import type { SyntheticProviderOAuthService } from '../../application/provider-credentials/synthetic-provider-oauth.service';
import { BoundedJsonSchemaValidator, BoundedMcpTransportFactory, DonorMcpToolNameChecker } from '../../adapters/mcp-sdk/mcp-client-transport';
import type { MembershipReader } from '../../ports/auth';
import { McpRuntimeError, type McpProvenanceSink } from '../../ports/mcp-runtime';
import type { PostgresService } from '../postgres/postgres.service';

export function composeAdsMcp(
  db: PostgresService, membership: MembershipReader,
  oauth: SyntheticProviderOAuthService | null, adapters: readonly AdsMcpProviderAdapter[],
): AdsMcpApplicationService {
  const allowedStdioRoots = [resolve(process.cwd(), 'scripts', 'mcp-interop')];
  const transportFactory = new BoundedMcpTransportFactory({ allowedStdioRoots });
  const schemaValidator = new BoundedJsonSchemaValidator();
  const toolNameChecker = new DonorMcpToolNameChecker();
  const provenance: McpProvenanceSink = {
    async record(event) {
      // Persist fixed operational fields only. Keep tool content, credentials, server labels and session IDs out.
      const { id, bindingId, providerId, connectionId, actorId, actorRole, action, outcome, toolName, reasonCode, completeness } = event;
      await db.query(`INSERT INTO product_event (workspace_id, event_type, payload, release_version, flag_exposure)
        VALUES ($1, 'mcp_execution', $2::jsonb, '0.1.0', '{}'::jsonb)`,
      [event.workspaceId, JSON.stringify({ id, bindingId, providerId, connectionId, actorId, actorRole, action, outcome, toolName, reasonCode, completeness })]);
    },
  };
  return new AdsMcpApplicationService({
    adapters: oauth?.managedReader ? adapters : [], membership,
    async binding(workspaceId, connectionId) {
      const result = await db.query<AdsMcpBinding>(`SELECT b.provider, b.advertiser_scope AS "accountId", b.credential_version AS "credentialVersion"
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
    },
    credential(scope, actor) {
      if (!oauth?.managedReader?.supports(scope)) throw new McpRuntimeError('MCP_FORBIDDEN', 403);
      return oauth.managedReader.resolve(scope, async () => actor);
    },
    runtime: authority => new McpRuntimeService({ authority, provenance, transportFactory, schemaValidator, toolNameChecker, allowedStdioRoots }),
  });
}
