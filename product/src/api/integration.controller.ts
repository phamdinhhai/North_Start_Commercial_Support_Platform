import { Body, Controller, Get, Header, Headers, HttpException, Inject, Optional, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { IntegrationIntake } from '../application/integration/intake';
import { AUTH_CONTEXT_RESOLVER, type AuthContext, type AuthContextResolver } from '../ports/auth';
import { IntegrationError } from '../ports/integration';
import { HYBRID_FIXTURE_READER, type HybridFixtureReader } from '../ports/hybrid-fixture-reader';
import { resolveMetaLeadAdsFixture } from './meta-lead-ads-fixture.config';

/**
 * Experimental research intake (default OFF via AIL_RESEARCH_ENABLED).
 * - `enrollments`, `enrollments/revoke`: principal resolved by AuthContextResolver from headers only
 *   (never the body). ADR-006 — admin of the server-resolved workspace only (manager → 403).
 * - `enroll`, `revoke`: DEPRECATED shared `x-integration-issuer` secret; ADR-006 (R2-P-08): only in
 *   DEPLOYMENT_MODE local/test with AIL_ISSUER_SECRET_ENABLED=true, fail closed elsewhere.
 * - `observations`: signed enrollment capability token.
 */
@Controller('integration')
export class IntegrationController {
    constructor(
    @Inject(IntegrationIntake)
    private readonly intake: IntegrationIntake,
    @Inject(AUTH_CONTEXT_RESOLVER)
    private readonly auth: AuthContextResolver,
    @Optional() @Inject(HYBRID_FIXTURE_READER)
    private readonly fixtureReader?: HybridFixtureReader) { }
    @Get('provider-read/targets')
    @Header('Cache-Control', 'no-store')
    providerReadTargets(@Headers() headers: Record<string, string | undefined>) {
        return this.call(async () => {
            const targets = await this.intake.listProviderReadTargets(this.principal(headers), this.fixtureReader);
            return { ...targets, items: targets.items.map(item => {
                if (item.providerSurface !== 'meta-lead-forms' || !item.target?.formId) return item;
                try {
                    const binding = resolveMetaLeadAdsFixture(process.env.META_LEAD_ADS_FIXTURES_JSON,
                        { ...item, workspaceId: targets.workspaceId, pageId: item.accountId });
                    if (item.target.formId !== 'fixture-' + binding.formId) return item;
                    const base = new URL(binding.baseUrl);
                    if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || !base.port ||
                        base.pathname !== '/' || base.username || base.password || base.search || base.hash) return item;
                    return { ...item, leadDiscoveryEnabled: true };
                } catch {
                    return item;
                }
            }) };
        });
    }
    @RouteConfig({ bodyLimit: 8192 })
    @Post('enrollments')
    enrollAsPrincipal(
    @Headers()
    headers: Record<string, string | undefined>,
    @Body()
    body: unknown) { return this.call(() => this.intake.enrollAsPrincipal(this.principal(headers), body)); }
    @RouteConfig({ bodyLimit: 8192 })
    @Post('enrollments/revoke')
    revokeAsPrincipal(
    @Headers()
    headers: Record<string, string | undefined>,
    @Body()
    body: unknown) { return this.call(() => this.intake.revokeAsPrincipal(this.principal(headers), body)); }
    /** @deprecated shared issuer secret; prefer POST /integration/enrollments. */
    @RouteConfig({ bodyLimit: 8192 })
    @Post('enroll')
    enroll(
    @Headers('x-integration-issuer')
    issuer: unknown,
    @Body()
    body: unknown) { return this.call(() => this.intake.enroll(issuer, body)); }
    /** @deprecated shared issuer secret; prefer POST /integration/enrollments/revoke. */
    @RouteConfig({ bodyLimit: 8192 })
    @Post('revoke')
    revoke(
    @Headers('x-integration-issuer')
    issuer: unknown,
    @Body()
    body: unknown) { return this.call(() => this.intake.revoke(issuer, body)); }
    @RouteConfig({ bodyLimit: 8192 })
    @Post('observations')
    append(
    @Headers('authorization')
    auth: unknown,
    @Body()
    body: unknown) { return this.call(() => this.intake.append(auth, body)); }
    /**
     * Headers only: the request body never participates in principal resolution.
     * A-M5: pass the request's own headers object (as every other controller does), never a
     * copy — the verified OIDC context is bound to it by the request hook.
     */
    private principal(headers: Record<string, string | undefined>): AuthContext | null {
        return this.auth.resolve({ headers });
    }
    private async call<T>(fn: () => Promise<T>): Promise<T> {
        try {
            return await fn();
        }
        catch (e) {
            if (e instanceof IntegrationError)
                throw new HttpException({ code: e.code }, e.status);
            throw new HttpException({ code: 'INTAKE_UNAVAILABLE' }, 503);
        }
    }
}
