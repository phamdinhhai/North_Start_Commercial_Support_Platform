import { Body, Controller, Header, Headers, HttpException, Inject, Param, Post } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import {
  ZALO_PERSONAL_COMPANION_CONNECTOR_SERVICE,
  ZaloPersonalCompanionConnectorError,
  ZaloPersonalCompanionConnectorService,
  type ConnectZaloPersonalCompanionInput,
  type RotateZaloPersonalCompanionInput,
  type ZaloCompanionIntakeInput,
  type ZaloCompanionIntakeMessageInput,
  type ZaloCompanionIntakeResult,
  type ZaloCompanionMode,
  type ZaloPersonalCompanionConnectionResult,
} from '../application/integration/zalo-personal-companion-connector.service';

const CONNECT_ALLOWED_KEYS = new Set(['accountAlias', 'companionMode', 'pairingSecret', 'ownerApprovalRef']);
const ROTATE_ALLOWED_KEYS = new Set(['pairingSecret', 'companionMode', 'ownerApprovalRef', 'expectedVersion']);
const INTAKE_ALLOWED_KEYS = new Set(['messages']);
const MESSAGE_ALLOWED_KEYS = new Set(['conversationId', 'messageId', 'utterance', 'speaker', 'displayName', 'occurredAt', 'receiptId']);

@Controller('integrations/connectors/zalo-personal-companion')
export class ZaloPersonalCompanionConnectorController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(ZALO_PERSONAL_COMPANION_CONNECTOR_SERVICE) private readonly connector: ZaloPersonalCompanionConnectorService,
  ) {}

  @Post('connect')
  @Header('Cache-Control', 'no-store')
  async connect(
    @Headers() headers: Record<string, string | undefined>,
    @Body() body: unknown,
  ): Promise<ZaloPersonalCompanionConnectionResult> {
    return this.execute(headers, async (ctx) => this.connector.validateAndConnect(ctx, this.parseConnectBody(body)));
  }

  @Post(':connectionId/rotate')
  @Header('Cache-Control', 'no-store')
  async rotate(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<ZaloPersonalCompanionConnectionResult> {
    return this.execute(headers, async (ctx) => this.connector.rotateSecret(ctx, connectionId, this.parseRotateBody(body)));
  }

  @Post(':connectionId/revoke')
  @Header('Cache-Control', 'no-store')
  async revoke(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
  ): Promise<ZaloPersonalCompanionConnectionResult> {
    return this.execute(headers, (ctx) => this.connector.revoke(ctx, connectionId));
  }

  @Post(':connectionId/companion-intake')
  @Header('Cache-Control', 'no-store')
  async companionIntake(
    @Headers() headers: Record<string, string | undefined>,
    @Param('connectionId') connectionId: string,
    @Body() body: unknown,
  ): Promise<ZaloCompanionIntakeResult> {
    return this.execute(headers, async (ctx) => {
      const secret = this.extractHeader(headers, 'x-companion-secret');
      const input = this.parseIntakeBody(body);
      return this.connector.companionIntake(ctx, connectionId, secret, input);
    });
  }

  private async execute<T>(headers: Record<string, string | undefined>, action: (ctx: AuthContext) => Promise<T>): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      if (!ctx) throw new ZaloPersonalCompanionConnectorError('UNAUTHORIZED', 401);
      if (ctx.isDemo || ctx.role !== 'admin') throw new ZaloPersonalCompanionConnectorError('FORBIDDEN', 403);
      return await action(ctx);
    } catch (error) {
      if (error instanceof ZaloPersonalCompanionConnectorError) {
        throw new HttpException({ code: error.code, message: error.message }, error.status);
      }
      throw new HttpException({ code: 'PROVIDER_UNAVAILABLE' }, 503);
    }
  }

  private extractHeader(headers: Record<string, string | undefined>, name: string): string | undefined {
    const target = name.toLowerCase();
    for (const [key, value] of Object.entries(headers ?? {})) {
      if (key.toLowerCase() === target) return value;
    }
    return undefined;
  }

  private assertObject(body: unknown, allowedKeys: Set<string>): Record<string, unknown> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'Request body must be a JSON object');
    }
    const record = body as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!allowedKeys.has(key)) throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, `Unexpected field: ${key}`);
    }
    return record;
  }

  private parseConnectBody(body: unknown): ConnectZaloPersonalCompanionInput {
    const record = this.assertObject(body, CONNECT_ALLOWED_KEYS);
    if (typeof record.accountAlias !== 'string' || !record.accountAlias.trim()) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'accountAlias must be a non-empty string');
    }
    if (record.companionMode !== 'browser-companion' && record.companionMode !== 'local-mcp') {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'companionMode must be browser-companion or local-mcp');
    }
    if (typeof record.pairingSecret !== 'string' || !record.pairingSecret.trim()) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'pairingSecret must be a non-empty string');
    }
    if (typeof record.ownerApprovalRef !== 'string' || !record.ownerApprovalRef.trim()) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'ownerApprovalRef must be a non-empty string');
    }
    return {
      accountAlias: record.accountAlias,
      companionMode: record.companionMode,
      pairingSecret: record.pairingSecret,
      ownerApprovalRef: record.ownerApprovalRef,
    };
  }

  private parseRotateBody(body: unknown): RotateZaloPersonalCompanionInput {
    const record = this.assertObject(body, ROTATE_ALLOWED_KEYS);
    if (typeof record.pairingSecret !== 'string' || !record.pairingSecret.trim()) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'pairingSecret must be a non-empty string');
    }
    if (record.companionMode !== undefined && record.companionMode !== 'browser-companion' && record.companionMode !== 'local-mcp') {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'companionMode must be browser-companion or local-mcp');
    }
    if (record.ownerApprovalRef !== undefined && typeof record.ownerApprovalRef !== 'string') {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'ownerApprovalRef must be a string');
    }
    if (
      record.expectedVersion !== undefined &&
      (typeof record.expectedVersion !== 'number' || !Number.isSafeInteger(record.expectedVersion) || record.expectedVersion < 1)
    ) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'expectedVersion must be a positive integer');
    }
    return {
      pairingSecret: record.pairingSecret,
      ...(record.companionMode !== undefined ? { companionMode: record.companionMode as ZaloCompanionMode } : {}),
      ...(record.ownerApprovalRef !== undefined ? { ownerApprovalRef: record.ownerApprovalRef } : {}),
      ...(record.expectedVersion !== undefined ? { expectedVersion: record.expectedVersion } : {}),
    };
  }

  private parseIntakeBody(body: unknown): ZaloCompanionIntakeInput {
    const record = this.assertObject(body, INTAKE_ALLOWED_KEYS);
    if (!Array.isArray(record.messages) || record.messages.length === 0) {
      throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'messages must be a non-empty array');
    }
    const messages: ZaloCompanionIntakeMessageInput[] = record.messages.map((item) => {
      const m = this.assertObject(item, MESSAGE_ALLOWED_KEYS);
      if (typeof m.conversationId !== 'string' || typeof m.messageId !== 'string' || typeof m.utterance !== 'string') {
        throw new ZaloPersonalCompanionConnectorError('INPUT_INVALID', 400, 'Each message requires conversationId, messageId, and utterance strings');
      }
      return m as unknown as ZaloCompanionIntakeMessageInput;
    });
    return { messages };
  }
}
