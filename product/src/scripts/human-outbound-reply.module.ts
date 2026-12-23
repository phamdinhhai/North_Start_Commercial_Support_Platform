import { Module } from '@nestjs/common';
import { PancakeOutboundSenderAdapter } from '../adapters/pancake/pancake-outbound-sender.adapter';
import { HumanOutboundReplyController } from '../api/human-outbound-reply.controller';
import {
  PANCAKE_TOKEN_CONNECTOR_SERVICE,
  type PancakeTokenConnectorService,
} from '../application/integration/pancake-token-connector.service';
import { HumanOutboundReplyService } from '../application/source-integration/human-outbound-reply.service';
import { SourceIntegrationService } from '../application/source-integration/source-integration.service';
import { PostgresModule } from '../infra/postgres/postgres.module';
import { PostgresService } from '../infra/postgres/postgres.service';
import { PgOutboundDispatchStore } from '../infra/source-integration/pg-outbound-dispatch.store';
import { PgSourceIntegrationStore } from '../infra/source-integration/pg-source-integration.store';
import { CREDENTIAL_BROKER, type CredentialBrokerPort } from '../ports/connector-credential-bundle';
import {
  HUMAN_OUTBOUND_REPLY_SERVICE,
  OUTBOUND_DISPATCH_STORE,
  PANCAKE_OUTBOUND_SENDER,
  type OutboundDispatchStorePort,
  type PancakeOutboundSenderPort,
} from '../ports/human-outbound-reply';
import { ConnectorsModule } from './connectors.module';
import { PilotLoopModule } from './pilot-loop.module';

/**
 * Isolated NestJS module for Human Outbound Reply to Pancake Conversations.
 * Fail-closed by default (`NORTH_START_PANCAKE_HUMAN_SEND_ENABLED` defaults to `false`).
 */
@Module({
  imports: [PostgresModule, PilotLoopModule, ConnectorsModule],
  controllers: [HumanOutboundReplyController],
  providers: [
    {
      provide: OUTBOUND_DISPATCH_STORE,
      inject: [PostgresService],
      useFactory: (db: PostgresService): OutboundDispatchStorePort =>
        new PgOutboundDispatchStore(db, new PgSourceIntegrationStore(db)),
    },
    {
      provide: PANCAKE_OUTBOUND_SENDER,
      useFactory: (): PancakeOutboundSenderPort => {
        const deploymentMode = (process.env.DEPLOYMENT_MODE ?? '').trim().toLowerCase();
        const allowLoopbackForTest =
          process.env.NORTH_START_PANCAKE_OUTBOUND_ALLOW_LOOPBACK === 'true' &&
          process.env.NODE_ENV !== 'production' &&
          (deploymentMode === 'local' || deploymentMode === 'test');
        return new PancakeOutboundSenderAdapter({ allowLoopbackForTest });
      },
    },
    {
      provide: HUMAN_OUTBOUND_REPLY_SERVICE,
      inject: [
        OUTBOUND_DISPATCH_STORE,
        SourceIntegrationService,
        CREDENTIAL_BROKER,
        PANCAKE_OUTBOUND_SENDER,
        PANCAKE_TOKEN_CONNECTOR_SERVICE,
      ],
      useFactory: (
        store: OutboundDispatchStorePort,
        sourceIntegration: SourceIntegrationService,
        broker: CredentialBrokerPort,
        sender: PancakeOutboundSenderPort,
        pancakeConnector: PancakeTokenConnectorService,
      ) =>
        new HumanOutboundReplyService(
          store,
          sourceIntegration,
          broker,
          sender,
          process.env,
          undefined,
          async (actor, connectionId, conversationId) => {
            const syncActor = { ...actor, role: 'admin' as const };
            const res = await pancakeConnector.syncConversations(syncActor, connectionId, {
              conversationId,
              maxMessages: 30,
              maxPages: 1,
            });
            return { newlyAdmitted: res.acquiredReceipts };
          },
        ),
    },
  ],
  exports: [HUMAN_OUTBOUND_REPLY_SERVICE],
})
export class HumanOutboundReplyModule {}
