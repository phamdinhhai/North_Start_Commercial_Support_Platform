import { Controller, Get, Header, Headers, HttpException, Inject } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { INTEGRATION_CATALOG_SERVICE, type IntegrationCatalogResponse } from '../ports/integration-catalog';
import { IntegrationCatalogService } from '../application/integration/integration-catalog.service';

@Controller('integrations')
export class IntegrationCatalogController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(INTEGRATION_CATALOG_SERVICE) private readonly catalog: IntegrationCatalogService,
  ) {}

  @Get('catalog')
  @Header('Cache-Control', 'no-store')
  async list(@Headers() headers: Record<string, string | undefined>): Promise<IntegrationCatalogResponse> {
    const ctx = this.auth.resolve({ headers });
    if (!ctx) throw new HttpException({ code: 'UNAUTHORIZED' }, 401);
    if (ctx.isDemo) throw new HttpException({ code: 'FORBIDDEN' }, 403);
    return this.catalog.list(ctx);
  }
}
