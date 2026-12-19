import { Controller, Get, Header, Headers, HttpException, Inject, Optional, Query } from '@nestjs/common';
import { AUTH_CONTEXT_RESOLVER, type AuthContextResolver } from '../ports/auth';
import { ADS_CREATIVE_INTELLIGENCE_READER, type AdsCreativeIntelligenceReaderPort } from '../ports/wave-b-product-read';

@Controller('ads/creatives-intelligence')
export class AdsCreativesController {
  constructor(
    @Inject(AUTH_CONTEXT_RESOLVER) private readonly auth: AuthContextResolver,
    @Optional() @Inject(ADS_CREATIVE_INTELLIGENCE_READER) private readonly reader?: AdsCreativeIntelligenceReaderPort | null,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Headers() headers: Record<string, string | undefined>, @Query() query: Record<string, string | undefined>) {
    const ctx = this.auth.resolve({ headers });
    if (!ctx || ctx.isDemo || !['admin', 'manager', 'sales', 'viewer'].includes(ctx.role)) {
      throw new HttpException({ code: 'FORBIDDEN' }, 403);
    }
    if (!this.reader) {
      return {
        items: [],
        causalAttributionClaimed: false,
        disclosure: 'Chỉ số Creative & Lead được đối chiếu theo phạm vi quan sát, KHÔNG tuyên bố quan hệ nhân quả (ADR-008 / I-08).',
      };
    }
    const provider = query.provider?.trim();
    if (provider && !['meta-ads', 'tiktok-ads', 'google-ads'].includes(provider)) {
      throw new HttpException({ code: 'INPUT_INVALID' }, 400);
    }
    const accountOrResource = query.accountOrResource?.trim();
    return this.reader.listCreatives(ctx, {
      ...(provider ? { provider } : {}),
      ...(accountOrResource ? { accountOrResource } : {}),
    });
  }
}
