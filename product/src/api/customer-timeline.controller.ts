import { Body, Controller, Delete, Get, Header, Headers, HttpCode, HttpException, Inject, Optional, Param, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { NATIVE_CRM_SERVICE, NativeCrmError } from '../ports/native-crm';
import { CUSTOMER_TIMELINE_STORE, type CustomerTimelineStorePort } from '../ports/wave-b-product-read';
import type { NativeCrmService } from '../application/crm/native-crm.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

@Controller('crm/customers/:customerId')
export class CustomerTimelineController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Inject(NATIVE_CRM_SERVICE) private readonly crm: NativeCrmService,
    @Optional() @Inject(CUSTOMER_TIMELINE_STORE) private readonly timeline?: CustomerTimelineStorePort | null,
  ) {}

  private requireAuthed(headers: Record<string, string | undefined>, roles?: readonly AuthContext['role'][]): AuthContext {
    const ctx = this.auth.resolve({ headers });
    if (!ctx || ctx.isDemo) throw new HttpException({ code: 'UNAUTHORIZED' }, 401);
    if (roles && !roles.includes(ctx.role)) throw new HttpException({ code: 'FORBIDDEN' }, 403);
    return ctx;
  }

  private async verifyCustomerAccess(ctx: AuthContext, customerId: string) {
    if (!UUID_RE.test(customerId)) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    try {
      await this.crm.getCustomer(ctx, customerId);
    } catch (err: unknown) {
      if (err instanceof NativeCrmError) {
        throw new HttpException({ code: err.code, message: err.message }, err.status);
      }
      throw err;
    }
  }

  @Get('timeline')
  @Header('Cache-Control', 'no-store')
  async getTimeline(@Headers() headers: Record<string, string | undefined>, @Param('customerId') customerId: string) {
    const ctx = this.requireAuthed(headers);
    await this.verifyCustomerAccess(ctx, customerId);
    if (!this.timeline) throw new HttpException({ code: 'TIMELINE_UNAVAILABLE' }, 503);
    return this.timeline.getTimeline(ctx, customerId);
  }

  @Post('notes')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 16_384 })
  async addNote(
    @Headers() headers: Record<string, string | undefined>,
    @Param('customerId') customerId: string,
    @Body() body: unknown,
  ) {
    const ctx = this.requireAuthed(headers, ['admin', 'manager', 'sales']);
    await this.verifyCustomerAccess(ctx, customerId);
    if (!this.timeline) throw new HttpException({ code: 'TIMELINE_UNAVAILABLE' }, 503);
    const text = body && typeof body === 'object' && typeof (body as Record<string, unknown>).body === 'string'
      ? (body as Record<string, unknown>).body as string
      : '';
    if (!text.trim() || text.trim().length > 2000) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    return { note: await this.timeline.addNote(ctx, customerId, text.trim()) };
  }

  @Post('tags')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @RouteConfig({ bodyLimit: 8_192 })
  async upsertTag(
    @Headers() headers: Record<string, string | undefined>,
    @Param('customerId') customerId: string,
    @Body() body: unknown,
  ) {
    const ctx = this.requireAuthed(headers, ['admin', 'manager', 'sales']);
    await this.verifyCustomerAccess(ctx, customerId);
    if (!this.timeline) throw new HttpException({ code: 'TIMELINE_UNAVAILABLE' }, 503);
    const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const label = typeof obj.tagLabel === 'string' ? obj.tagLabel.trim() : '';
    const key = typeof obj.tagKey === 'string' && obj.tagKey.trim()
      ? obj.tagKey.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 64)
      : label.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').slice(0, 64);
    if (!label || !key || label.length > 80) throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    return { tag: await this.timeline.upsertTag(ctx, customerId, key, label) };
  }

  @Delete('tags/:tagKey')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async removeTag(
    @Headers() headers: Record<string, string | undefined>,
    @Param('customerId') customerId: string,
    @Param('tagKey') tagKey: string,
  ) {
    const ctx = this.requireAuthed(headers, ['admin', 'manager', 'sales']);
    await this.verifyCustomerAccess(ctx, customerId);
    if (!this.timeline) throw new HttpException({ code: 'TIMELINE_UNAVAILABLE' }, 503);
    const removed = await this.timeline.removeTag(ctx, customerId, tagKey.trim().toLowerCase());
    return { removed };
  }
}
