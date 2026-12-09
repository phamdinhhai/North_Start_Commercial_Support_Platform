import { SourceIntegrationError, type SourceRoute } from '../../ports/source-observation';
import type { SourceAdmissionContext, SourceTrustObservation, SourceTrustProjection, SyntheticSourceAdmission } from '../../ports/source-trust';

const LIVE_SOURCE_ROUTES = new Set<SourceRoute>(['pancake-page-api', 'meta-page-api', 'zalo-oa-api', 'zalo-personal-companion']);
const LIVE_PROVIDER_ROUTE: Readonly<Record<string, SourceRoute>> = {
  pancake: 'pancake-page-api',
  'meta-page': 'meta-page-api',
  'zalo-oa': 'zalo-oa-api',
  'zalo-personal': 'zalo-personal-companion',
};
const LIVE_PROVIDER_NATIVE_SYSTEM: Readonly<Record<string, 'pancake' | 'meta' | 'zalo-oa' | 'zalo-personal'>> = {
  pancake: 'pancake',
  'meta-page': 'meta',
  'zalo-oa': 'zalo-oa',
  'zalo-personal': 'zalo-personal',
};

export function isLiveSourceRoute(route: string): boolean {
  return LIVE_SOURCE_ROUTES.has(route as SourceRoute);
}

/** ADR-007: checks a server-loaded synthetic connection; it cannot authenticate provider traffic. */
export function assertSyntheticSourceAdmission(o: SourceTrustObservation, context: SyntheticSourceAdmission): void {
  const c = context.connection;
  if (c.workspaceId !== context.workspaceId) throw new SourceIntegrationError('CONNECTION_NOT_FOUND', 404);
  if (c.status !== 'active') throw new SourceIntegrationError('CONNECTION_REVOKED', 403);
  if (o.synthetic !== true || o.sourceAuthority !== 'synthetic_fixture' || o.verification !== 'UNVERIFIED') {
    throw new SourceIntegrationError('SOURCE_TRUST_INVALID', 400);
  }
  if (c.provider !== o.provider || c.route !== o.route || c.pageId !== o.accountId ||
      o.route !== `${o.provider}-synthetic`) throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
  assertSyntheticNativeIdentity(o);
}

/** Checks a server-loaded authorized live read-only connection (never upgrades verification beyond UNVERIFIED). */
export function assertLiveSourceAdmission(o: SourceTrustObservation, context: SourceAdmissionContext): void {
  const c = context.connection;
  if (c.workspaceId !== context.workspaceId) throw new SourceIntegrationError('CONNECTION_NOT_FOUND', 404);
  if (c.status !== 'active') throw new SourceIntegrationError('CONNECTION_REVOKED', 403);
  if (o.synthetic !== false || o.sourceAuthority !== 'authorized_live_api' || o.verification !== 'UNVERIFIED') {
    throw new SourceIntegrationError('SOURCE_TRUST_INVALID', 400);
  }
  const expectedRoute = LIVE_PROVIDER_ROUTE[o.provider];
  if (!expectedRoute || c.provider !== o.provider || c.route !== o.route || c.route !== expectedRoute ||
      c.pageId !== o.accountId) {
    throw new SourceIntegrationError('SOURCE_SCOPE_MISMATCH', 403);
  }
  assertLiveNativeIdentity(o);
}

/** Dispatches to live or synthetic admission, strictly forbidding any route/authority crossover. */
export function assertSourceAdmission(o: SourceTrustObservation, context: SourceAdmissionContext): void {
  const c = context.connection;
  if (c.workspaceId !== context.workspaceId) throw new SourceIntegrationError('CONNECTION_NOT_FOUND', 404);
  if (c.status !== 'active') throw new SourceIntegrationError('CONNECTION_REVOKED', 403);
  if (isLiveSourceRoute(c.route) || isLiveSourceRoute(o.route)) {
    assertLiveSourceAdmission(o, context);
    return;
  }
  assertSyntheticSourceAdmission(o, context);
}

/** Declared Pancake-to-Meta mapping is permitted only as a fabricated candidate. */
export function assertSyntheticNativeIdentity(o: SourceTrustObservation): void {
  const n = o.native;
  if ((o.provider === 'meta-page' && (n.system === 'pancake' || n.system === 'zalo-oa' || n.system === 'zalo-personal' || (n.pageId !== null && n.pageId !== o.accountId))) ||
      (o.provider === 'pancake' && (n.system === 'zalo-oa' || n.system === 'zalo-personal')) ||
      (o.provider === 'zalo-oa' && ((n.system !== null && n.system !== 'zalo-oa') || (n.pageId !== null && n.pageId !== o.accountId))) ||
      (o.provider === 'zalo-personal' && ((n.system !== null && n.system !== 'zalo-personal') || (n.pageId !== null && n.pageId !== o.accountId))) ||
      (n.revision !== null && n.eventId === null)) {
    throw new SourceIntegrationError('SOURCE_NATIVE_INVALID', 400);
  }
}

/** Live authorized API/companion observations must match their authorized provider page/account scope. */
export function assertLiveNativeIdentity(o: SourceTrustObservation): void {
  const n = o.native;
  const expectedSystem = LIVE_PROVIDER_NATIVE_SYSTEM[o.provider];
  if (!expectedSystem ||
      (n.system !== null && n.system !== expectedSystem) ||
      (n.pageId !== null && n.pageId !== o.accountId) ||
      (n.revision !== null && n.eventId === null)) {
    throw new SourceIntegrationError('SOURCE_NATIVE_INVALID', 400);
  }
}

export function assertSourceNativeIdentity(o: SourceTrustObservation): void {
  if (isLiveSourceRoute(o.route)) {
    assertLiveNativeIdentity(o);
    return;
  }
  assertSyntheticNativeIdentity(o);
}

/**
 * I-08/I-12: history is not rewritten or promoted by client labels. The caller may provide
 * a server-loaded admission context; absence means legacy unverified admission. No raw
 * text, original payload, IDs, credentials or claimed provider assurance enter this shape.
 */
export function projectSourceTrust(o: SourceTrustObservation, context?: SourceAdmissionContext): SourceTrustProjection {
  if (context) assertSourceAdmission(o, context);
  const nativeMapping = o.native.system && o.native.pageId && o.native.messageId ? 'USER_ASSERTED_CANDIDATE' : 'UNKNOWN';
  const isAuthorizedLive = o.sourceAuthority === 'authorized_live_api' && o.synthetic === false && isLiveSourceRoute(o.route);

  if (isAuthorizedLive) {
    return {
      sourceAuthority: 'authorized_live_api',
      verification: 'UNVERIFIED',
      admission: context ? 'SERVER_BOUND_LIVE' : 'LEGACY_UNVERIFIED',
      authority: context ? 'AUTHORIZED_PROVIDER_API' : 'LEGACY_UNVERIFIED',
      transportIdentity: context ? 'AUTHORIZED_CONNECTOR_API' : 'UNKNOWN',
      origin: 'EXTERNAL_PROVIDER_API',
      nativeMapping,
      providerAttestation: 'NOT_AVAILABLE',
      independentVerification: 'NOT_AVAILABLE',
    };
  }

  return {
    sourceAuthority: 'synthetic_fixture',
    verification: 'UNVERIFIED',
    admission: context ? 'SERVER_BOUND_SYNTHETIC' : 'LEGACY_UNVERIFIED',
    authority: context ? 'LOCAL_SYNTHETIC_FIXTURE' : 'LEGACY_UNVERIFIED',
    transportIdentity: context ? 'LOCAL_ADMIN_SIMULATION' : 'UNKNOWN',
    origin: 'LOCAL_FIXTURE',
    nativeMapping,
    providerAttestation: 'NOT_AVAILABLE',
    independentVerification: 'NOT_AVAILABLE',
  };
}
