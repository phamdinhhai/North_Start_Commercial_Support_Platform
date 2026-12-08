import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { IdentityGraphAppError, IdentityGraphService } from '../application/identity/identity-graph.service';
import { IdentityAssociationError } from '../domain/identity/identity-association-adr012';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { IDENTITY_GRAPH_SERVICE } from '../ports/identity-graph';

function toHttpError(err: unknown): HttpException {
  if (err instanceof HttpException) return err;
  if (err instanceof IdentityAssociationError || err instanceof IdentityGraphAppError) {
    return new HttpException({ code: err.code, message: err.message }, err.status);
  }
  return new HttpException({ code: 'INTERNAL', message: 'internal server error' }, HttpStatus.INTERNAL_SERVER_ERROR);
}

/**
 * HTTP surface for ADR-012 (ID-1) Six-Entity Organizations & Reversible Identity Graph (`/v1/crm/...`).
 */
@Controller('crm')
export class IdentityGraphController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(IDENTITY_GRAPH_SERVICE) private readonly service: IdentityGraphService,
  ) {}

  private async run<T>(
    headers: Record<string, string | undefined>,
    op: (ctx: AuthContext | null) => Promise<T>,
  ): Promise<T> {
    try {
      const ctx = this.auth.resolve({ headers });
      return await op(ctx);
    } catch (err) {
      throw toHttpError(err);
    }
  }

  @Get('organizations')
  @Header('Cache-Control', 'no-store')
  listOrganizations(@Headers() headers: Record<string, string | undefined>) {
    return this.run(headers, async (ctx) => ({ items: await this.service.listOrganizations(ctx) }));
  }

  @Post('organizations')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 32_768 })
  createOrganization(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.service.createOrganization(ctx, body));
  }

  @Get('organizations/:id/customers')
  @Header('Cache-Control', 'no-store')
  listOrganizationLinks(
    @Headers() headers: Record<string, string | undefined>,
    @Param('id') id: string,
  ) {
    return this.run(headers, async (ctx) => ({ items: await this.service.listOrganizationLinks(ctx, id) }));
  }

  @Post('organizations/:id/customers')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  appendCustomerOrgLink(
    @Headers() headers: Record<string, string | undefined>,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.appendCustomerOrgLink(ctx, id, body));
  }

  @Get('identity/candidates')
  @Header('Cache-Control', 'no-store')
  listCandidates(
    @Headers() headers: Record<string, string | undefined>,
    @Query('status') status?: string,
  ) {
    return this.run(headers, async (ctx) => ({ items: await this.service.listCandidates(ctx, status) }));
  }

  @Post('identity/candidates/:id/dismiss')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  dismissCandidate(
    @Headers() headers: Record<string, string | undefined>,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.dismissCandidate(ctx, id, body));
  }

  @Get('identity/links')
  @Header('Cache-Control', 'no-store')
  listIdentityLinks(
    @Headers() headers: Record<string, string | undefined>,
    @Query('status') status?: string,
  ) {
    return this.run(headers, async (ctx) => ({ items: await this.service.listIdentityLinks(ctx, status) }));
  }

  @Post('identity/links')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  createIdentityLink(@Headers() headers: Record<string, string | undefined>, @Body() body: unknown) {
    return this.run(headers, (ctx) => this.service.createIdentityLink(ctx, body));
  }

  @Post('identity/links/:id/unlink')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  unlinkIdentityLink(
    @Headers() headers: Record<string, string | undefined>,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.run(headers, (ctx) => this.service.unlinkIdentityLink(ctx, id, body));
  }
}
