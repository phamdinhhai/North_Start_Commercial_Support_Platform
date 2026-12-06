import type { AuthContext, MembershipReader } from '../../ports/auth';
import type { Enrollment, IntegrationStore } from '../../ports/integration';
import type {
  McpAuthorizationAuthority,
  McpProvenanceEvent,
  McpProvenanceSink,
  McpProviderBinding,
} from '../../ports/mcp-runtime';
import type { TelemetryServicePort } from '../../ports/telemetry';

/**
 * Append-only provenance sink for MCP runtime events (I-05).
 * Optionally mirrors redacted operational metadata into an existing TelemetryServicePort.
 * Never persists secrets, tokens, or raw tool payload bodies.
 */
export class AppendOnlyMcpProvenanceSink implements McpProvenanceSink {
  private readonly records: McpProvenanceEvent[] = [];

  constructor(private readonly telemetry?: TelemetryServicePort) {}

  async record(event: McpProvenanceEvent): Promise<void> {
    const frozen = Object.freeze({ ...event });
    this.records.push(frozen);
    if (this.telemetry) {
      await this.telemetry.record({
        workspaceId: frozen.workspaceId,
        eventType: `mcp.${frozen.action}.${frozen.outcome}`,
        payload: {
          provenanceId: frozen.id,
          bindingId: frozen.bindingId,
          providerId: frozen.providerId,
          connectionId: frozen.connectionId,
          accountId: frozen.accountId,
          actorId: frozen.actorId,
          actorRole: frozen.actorRole,
          transport: frozen.transport,
          executionEnvironment: frozen.executionEnvironment,
          ...(frozen.protocolVersion ? { protocolVersion: frozen.protocolVersion } : {}),
          ...(frozen.toolName ? { toolName: frozen.toolName } : {}),
          ...(frozen.reasonCode ? { reasonCode: frozen.reasonCode } : {}),
          durationMs: frozen.durationMs,
          completeness: frozen.completeness,
        },
      });
    }
  }

  listByWorkspace(workspaceId: string): readonly McpProvenanceEvent[] {
    return this.records.filter((record) => record.workspaceId === workspaceId);
  }

  all(): readonly McpProvenanceEvent[] {
    return [...this.records];
  }
}

/**
 * Reuses existing North Star authorities (IntegrationStore enrollment fence and/or
 * MembershipReader workspace membership) to authorize and detect revocation of MCP bindings.
 * Creates no separate credential store.
 */
export class NorthStarMcpAuthorityAdapter implements McpAuthorizationAuthority {
  constructor(
    private readonly deps: {
      readonly resolveEnrollment?: (binding: McpProviderBinding) => Promise<Enrollment | null> | Enrollment | null;
      readonly integrationStore?: Pick<IntegrationStore, 'assertHybridActive'>;
      readonly membershipReader?: Pick<MembershipReader, 'listActive'>;
      readonly extraActiveCheck?: (binding: McpProviderBinding) => Promise<boolean> | boolean;
    },
  ) {}

  async isBindingActive(binding: McpProviderBinding): Promise<boolean> {
    if (this.deps.extraActiveCheck && !(await this.deps.extraActiveCheck(binding))) {
      return false;
    }
    if (this.deps.resolveEnrollment && this.deps.integrationStore?.assertHybridActive) {
      const enrollment = await this.deps.resolveEnrollment(binding);
      if (!enrollment) return false;
      if (
        enrollment.scope.workspaceId !== binding.workspaceId ||
        enrollment.scope.connectionId !== binding.connectionId ||
        enrollment.scope.accountId !== binding.accountId
      ) {
        return false;
      }
      if (Date.parse(enrollment.expiresAt) <= Date.now()) return false;
      await this.deps.integrationStore.assertHybridActive(enrollment);
    }
    return true;
  }

  async isPrincipalAuthorized(ctx: AuthContext, binding: McpProviderBinding): Promise<boolean> {
    if (ctx.workspaceId !== binding.workspaceId || ctx.isDemo) return false;
    if (!this.deps.membershipReader) return true;
    const memberships = await this.deps.membershipReader.listActive(ctx.userId);
    const active = memberships.find(
      (row) => row.workspaceId === binding.workspaceId && row.status === 'active' && row.baseRole === ctx.role,
    );
    return Boolean(active);
  }
}
