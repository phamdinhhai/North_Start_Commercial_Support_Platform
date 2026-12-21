import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { AppModule } from './app.module';
import { JsonLogger } from './infra/observability/json-logger';
import { installContentDigester } from './ports/content-digester-runtime';
import { configuredContentDigester } from './infra/crypto/configured-content-digester';
import { registerFrontendApp } from './infra/http/register-frontend';
import {
  registerProductionSecurityHeaders,
  validateProductionTransportConfig,
} from './infra/security/production-http-hardening';

import { registerCommercialStableHttp } from './infra/runtime/commercial-stable-http';
import { commercialStableEnabled, validateCommercialStableConfig } from './infra/runtime/runtime-capability-profile';
import { validateProductionBootGuardrails } from './application/runtime/production-boot-guardrails';

async function bootstrap() {
  validateCommercialStableConfig(process.env);
  validateProductionBootGuardrails(process.env);
  // ADR-009: deployment keys are required before accepting any commercial content.
  installContentDigester(configuredContentDigester(process.env));
  validateProductionTransportConfig(process.env);
  // Structured, allowlist-redacted JSON lines (LOG_LEVEL selects the threshold).
  const logger = new JsonLogger();
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter(),
    { logger },
  );

  app.enableShutdownHooks();
  app.setGlobalPrefix('v1', { exclude: ['health', 'health/readiness', 'v1/health', 'v1/health/readiness'] });
  const fastify = app.getHttpAdapter().getInstance();
  registerProductionSecurityHeaders(fastify, process.env);
  if (commercialStableEnabled(process.env)) registerCommercialStableHttp(fastify);
  const frontendMounted = registerFrontendApp(fastify);

  const host = process.env.HOST?.trim() || '127.0.0.1';
  const port = parseInt(process.env.PORT ?? '3000', 10);
  await app.listen(port, host);

  logger.log(`[NOSC] listening on http://${host}:${port} (frontend=${frontendMounted ? '/v1/app/' : 'unmounted'})`, 'Bootstrap');
}

bootstrap();
