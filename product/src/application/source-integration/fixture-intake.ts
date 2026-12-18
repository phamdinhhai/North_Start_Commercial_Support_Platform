import type { AuthContext } from '../../ports/auth';
import type { SourceFixtureDecoder } from '../../ports/source-fixture-decoder';
import { classifySourceConnection, isSyntheticConversationRoute, SourceIntegrationError } from '../../ports/source-observation';
import { SourceIntegrationService } from './source-integration.service';

/** Resolves current admin/tenant/connection before invoking an offline decoder. */
export class SourceFixtureIntake {
  constructor(private readonly service: SourceIntegrationService, private readonly decoder: SourceFixtureDecoder) {}
  async example(ctx: AuthContext, connectionId: string) {
    const connection = await this.activeConnection(ctx, connectionId);
    return { fixture: this.decoder.example(connection.provider), classification: 'FABRICATED_EXAMPLE_NOT_PROVIDER_EVIDENCE' };
  }
  async intake(ctx: AuthContext, connectionId: string, input: unknown) {
    const connection = await this.activeConnection(ctx, connectionId);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new SourceIntegrationError('INPUT_INVALID', 400);
    const value = input as Record<string, unknown>;
    const keys = Object.keys(value).sort().join();
    const hasRetainFlag = keys === 'claimResponsibility,fixture,retainWithoutLead';
    if ((keys !== 'claimResponsibility,fixture' && !hasRetainFlag) || typeof value.claimResponsibility !== 'boolean' || (hasRetainFlag && typeof value.retainWithoutLead !== 'boolean')) {
      throw new SourceIntegrationError('INPUT_INVALID', 400);
    }
    return this.service.intake(
      ctx,
      connectionId,
      this.decode(connection.provider, value.fixture),
      hasRetainFlag
        ? { claimResponsibility: value.claimResponsibility, retainWithoutLead: value.retainWithoutLead as boolean }
        : { claimResponsibility: value.claimResponsibility },
    );
  }
  async decodeForPancakeProposal(ctx: AuthContext, connectionId: string, fixture: unknown) {
    const connection = await this.activeConnection(ctx, connectionId);
    if (connection.provider !== 'pancake') throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
    return this.decode(connection.provider, fixture);
  }
  private async activeConnection(ctx: AuthContext, connectionId: string) {
    const connection = await this.service.connection(ctx, connectionId);
    if (connection.status !== 'active') throw new SourceIntegrationError('CONNECTION_REVOKED', 403);
    if (connection.health !== 'SYNTHETIC_ONLY' || !isSyntheticConversationRoute(connection.route)
      || classifySourceConnection(connection.provider, connection.route) !== 'SYNTHETIC_ONLY') {
      throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
    }
    return connection;
  }
  private decode(provider: Parameters<SourceFixtureDecoder['decode']>[0], fixture: unknown) {
    try { return this.decoder.decode(provider, fixture); }
    catch { throw new SourceIntegrationError('SOURCE_SCHEMA_INVALID', 400); }
  }
}
