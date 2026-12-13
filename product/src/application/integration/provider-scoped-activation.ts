import type { ProviderExecutionMode, RuntimeClassification } from '../../ports/runtime-policy';
import { isKnownSourceRoute, LIVE_SOURCE_CONNECTION_ROUTES, type SourceProvider, type SourceRoute } from '../../ports/source-observation';
export { LIVE_SOURCE_CONNECTION_ROUTES } from '../../ports/source-observation';
import { DEFAULT_COMPOSED_CONNECTOR_IDS } from './connector-registry';

export const PROVIDER_READ_PILOT_ALLOWLIST_ENV = 'PROVIDER_READ_PILOT_ALLOWLIST_JSON';

/**
 * Exhaustive list of read-only operations eligible for scoped pilot activation.
 * Write, send, mutate, delete, tag, publish, and wildcard operations are NEVER permitted.
 */
export const ALLOWED_SCOPED_PILOT_OPERATIONS = ['read', 'discover', 'validate', 'sync'] as const;
export type ScopedPilotReadOperation = (typeof ALLOWED_SCOPED_PILOT_OPERATIONS)[number];

const ALLOWED_OPERATION_SET: ReadonlySet<string> = new Set(ALLOWED_SCOPED_PILOT_OPERATIONS);
const ALLOWED_ENTRY_KEYS: ReadonlySet<string> = new Set([
  'workspaceId',
  'connectorIds',
  'operations',
  'expiresAt',
]);
const WORKSPACE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/u;
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u;
const MAX_ALLOWLIST_ENTRIES = 100;

/** Returns true when a source_connection route represents a synthetic/fixture route. */
export function isSyntheticSourceRoute(route: string): boolean {
  return isKnownSourceRoute(route) && !LIVE_SOURCE_CONNECTION_ROUTES.has(route);
}

export interface ScopedReadPilotEntry {
  readonly workspaceId: string;
  readonly connectorIds: readonly string[];
  readonly operations: readonly ScopedPilotReadOperation[];
  readonly expiresAt: string | null;
}

export interface ParsedScopedReadPilotAllowlist {
  readonly entries: readonly ScopedReadPilotEntry[];
  readonly invalid: boolean;
  readonly error: string | null;
}

export type ScopedReadPilotDecisionReason =
  | 'SCOPED_PILOT_ALLOWED'
  | 'ALLOWLIST_EMPTY'
  | 'ALLOWLIST_INVALID'
  | 'WRITE_OPERATION_FORBIDDEN'
  | 'DEPLOYMENT_MODE_FORBIDDEN'
  | 'FIXTURE_IDENTITY_FORBIDDEN'
  | 'WORKSPACE_NOT_ALLOWLISTED'
  | 'CONNECTOR_NOT_ALLOWLISTED'
  | 'OPERATION_NOT_ALLOWLISTED'
  | 'ALLOWLIST_EXPIRED';

export interface ScopedReadPilotDecision {
  readonly allowed: boolean;
  readonly reason: ScopedReadPilotDecisionReason;
  readonly expiresAt: string | null;
}

export type ScopedActivationRuntime = Pick<
  RuntimeClassification,
  'deploymentMode' | 'providerExecutionMode' | 'liveProvidersAuthorized'
> & {
  readonly identityMode?: RuntimeClassification['identityMode'];
};

export function isAllowedScopedPilotOperation(operation: unknown): operation is ScopedPilotReadOperation {
  return typeof operation === 'string' && ALLOWED_OPERATION_SET.has(operation);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

function failClosedAllowlist(error: string): ParsedScopedReadPilotAllowlist {
  return Object.freeze({ entries: Object.freeze([]), invalid: true, error });
}

/**
 * Strictly parses PROVIDER_READ_PILOT_ALLOWLIST_JSON with fail-closed semantics.
 * - Unset or blank -> empty allowlist (zero egress).
 * - Malformed JSON, non-array, unknown keys, wildcards, unknown connectorIds,
 *   invalid expiresAt, or ANY non-read-only operation (e.g. write/send/mutate)
 *   fails the entire allowlist closed to [].
 */
export function parseScopedReadPilotAllowlist(
  env: NodeJS.ProcessEnv = process.env,
): ParsedScopedReadPilotAllowlist {
  const raw = (env[PROVIDER_READ_PILOT_ALLOWLIST_ENV] ?? '').trim();
  if (!raw) {
    return Object.freeze({ entries: Object.freeze([]), invalid: false, error: null });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return failClosedAllowlist('PROVIDER_READ_PILOT_ALLOWLIST_JSON is not valid JSON');
  }

  if (!Array.isArray(parsed)) {
    return failClosedAllowlist('PROVIDER_READ_PILOT_ALLOWLIST_JSON must be a JSON array');
  }
  if (parsed.length > MAX_ALLOWLIST_ENTRIES) {
    return failClosedAllowlist(`Allowlist exceeds maximum of ${MAX_ALLOWLIST_ENTRIES} entries`);
  }

  const entries: ScopedReadPilotEntry[] = [];
  for (const item of parsed) {
    if (!isPlainObject(item)) {
      return failClosedAllowlist('Every allowlist entry must be a plain object');
    }
    for (const key of Object.keys(item)) {
      if (!ALLOWED_ENTRY_KEYS.has(key)) {
        return failClosedAllowlist(`Unexpected allowlist field: ${key}`);
      }
    }

    const workspaceId = typeof item.workspaceId === 'string' ? item.workspaceId.trim() : '';
    if (!workspaceId || workspaceId === '*' || !WORKSPACE_ID_RE.test(workspaceId)) {
      return failClosedAllowlist('Invalid workspaceId in scoped read pilot allowlist');
    }

    if (!Array.isArray(item.connectorIds) || item.connectorIds.length === 0) {
      return failClosedAllowlist('connectorIds must be a non-empty array');
    }
    const connectorIds: string[] = [];
    for (const rawId of item.connectorIds) {
      if (typeof rawId !== 'string') {
        return failClosedAllowlist('connectorIds must contain strings only');
      }
      const id = rawId.trim();
      if (!id || id === '*' || !DEFAULT_COMPOSED_CONNECTOR_IDS.has(id)) {
        return failClosedAllowlist(`Unknown or forbidden connectorId: ${rawId}`);
      }
      if (!connectorIds.includes(id)) connectorIds.push(id);
    }

    if (!Array.isArray(item.operations) || item.operations.length === 0) {
      return failClosedAllowlist('operations must be a non-empty array of read-only operations');
    }
    const operations: ScopedPilotReadOperation[] = [];
    for (const rawOp of item.operations) {
      if (typeof rawOp !== 'string') {
        return failClosedAllowlist('operations must contain strings only');
      }
      const op = rawOp.trim();
      if (!isAllowedScopedPilotOperation(op)) {
        return failClosedAllowlist(`Forbidden non-read-only operation in allowlist: ${rawOp}`);
      }
      if (!operations.includes(op)) operations.push(op);
    }

    let expiresAt: string | null = null;
    if (item.expiresAt !== undefined && item.expiresAt !== null) {
      if (typeof item.expiresAt !== 'string') {
        return failClosedAllowlist('expiresAt must be an ISO-8601 timestamp string');
      }
      const trimmedExp = item.expiresAt.trim();
      const parsedMs = Date.parse(trimmedExp);
      if (!ISO_TIMESTAMP_RE.test(trimmedExp) || !Number.isFinite(parsedMs)) {
        return failClosedAllowlist('expiresAt must be a valid ISO-8601 timestamp with timezone');
      }
      expiresAt = new Date(parsedMs).toISOString();
    }

    entries.push(
      Object.freeze({
        workspaceId,
        connectorIds: Object.freeze(connectorIds),
        operations: Object.freeze(operations),
        expiresAt,
      }),
    );
  }

  return Object.freeze({ entries: Object.freeze(entries), invalid: false, error: null });
}

/**
 * Evaluates whether a single (workspaceId, connectorId, operation) request is permitted
 * under the fail-closed scoped read-only pilot allowlist.
 */
export function evaluateScopedReadPilot(input: {
  readonly workspaceId: string;
  readonly connectorId: string;
  readonly operation: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly now?: Date;
  readonly runtime?: ScopedActivationRuntime;
}): ScopedReadPilotDecision {
  if (!isAllowedScopedPilotOperation(input.operation)) {
    return Object.freeze({ allowed: false, reason: 'WRITE_OPERATION_FORBIDDEN', expiresAt: null });
  }

  if (input.runtime) {
    if (input.runtime.deploymentMode === 'test' || input.runtime.deploymentMode === 'sandbox') {
      return Object.freeze({ allowed: false, reason: 'DEPLOYMENT_MODE_FORBIDDEN', expiresAt: null });
    }
    if (input.runtime.identityMode === 'oidc-fixture') {
      return Object.freeze({ allowed: false, reason: 'FIXTURE_IDENTITY_FORBIDDEN', expiresAt: null });
    }
  }

  const parsed = parseScopedReadPilotAllowlist(input.env ?? process.env);
  if (parsed.invalid) {
    return Object.freeze({ allowed: false, reason: 'ALLOWLIST_INVALID', expiresAt: null });
  }
  if (parsed.entries.length === 0) {
    return Object.freeze({ allowed: false, reason: 'ALLOWLIST_EMPTY', expiresAt: null });
  }

  const workspaceId = (input.workspaceId ?? '').trim();
  const connectorId = (input.connectorId ?? '').trim();
  if (!workspaceId) {
    return Object.freeze({ allowed: false, reason: 'WORKSPACE_NOT_ALLOWLISTED', expiresAt: null });
  }
  const wsEntries = parsed.entries.filter((entry) => entry.workspaceId === workspaceId);
  if (wsEntries.length === 0) {
    return Object.freeze({ allowed: false, reason: 'WORKSPACE_NOT_ALLOWLISTED', expiresAt: null });
  }

  const connEntries = wsEntries.filter((entry) => entry.connectorIds.includes(connectorId));
  if (connEntries.length === 0) {
    return Object.freeze({ allowed: false, reason: 'CONNECTOR_NOT_ALLOWLISTED', expiresAt: null });
  }

  const opEntries = connEntries.filter((entry) => entry.operations.includes(input.operation as ScopedPilotReadOperation));
  if (opEntries.length === 0) {
    return Object.freeze({ allowed: false, reason: 'OPERATION_NOT_ALLOWLISTED', expiresAt: null });
  }

  const nowMs = (input.now ?? new Date()).getTime();
  for (const entry of opEntries) {
    if (entry.expiresAt === null || Date.parse(entry.expiresAt) > nowMs) {
      return Object.freeze({ allowed: true, reason: 'SCOPED_PILOT_ALLOWED', expiresAt: entry.expiresAt });
    }
  }

  return Object.freeze({
    allowed: false,
    reason: 'ALLOWLIST_EXPIRED',
    expiresAt: opEntries[0]?.expiresAt ?? null,
  });
}

/**
 * Resolves the effective execution mode for a connector read-only operation.
 * - Preserves global 'synthetic' and 'live' runtime modes unchanged.
 * - When global providerExecutionMode === 'disabled', grants 'live' ONLY if the
 *   scoped read-only pilot allowlist explicitly authorizes (workspaceId, connectorId, operation).
 * - Fails closed (returns null) for all unauthorized, expired, or non-read-only requests.
 */
export function resolveScopedConnectorExecutionMode(
  runtime: ScopedActivationRuntime,
  input: {
    readonly workspaceId: string;
    readonly connectorId: string;
    readonly operations: readonly ScopedPilotReadOperation[];
    readonly env?: NodeJS.ProcessEnv;
    readonly now?: Date;
  },
): Exclude<ProviderExecutionMode, 'disabled'> | null {
  if (runtime.providerExecutionMode === 'synthetic') return 'synthetic';
  if (runtime.providerExecutionMode === 'live') return 'live';

  for (const operation of input.operations) {
    const decision = evaluateScopedReadPilot({
      workspaceId: input.workspaceId,
      connectorId: input.connectorId,
      operation,
      env: input.env,
      now: input.now,
      runtime,
    });
    if (decision.allowed) return 'live';
  }
  return null;
}

/** Lists all connectorIds currently active under scoped read-only pilot for a workspace. */
export function listActiveScopedPilotConnectorsForWorkspace(
  workspaceId: string,
  env: NodeJS.ProcessEnv = process.env,
  now: Date = new Date(),
  runtime?: ScopedActivationRuntime,
): ReadonlySet<string> {
  const active = new Set<string>();
  const parsed = parseScopedReadPilotAllowlist(env);
  if (parsed.invalid || parsed.entries.length === 0) return active;

  for (const entry of parsed.entries) {
    if (entry.workspaceId !== workspaceId) continue;
    for (const connectorId of entry.connectorIds) {
      for (const operation of entry.operations) {
        if (evaluateScopedReadPilot({ workspaceId, connectorId, operation, env, now, runtime }).allowed) {
          active.add(connectorId);
          break;
        }
      }
    }
  }
  return active;
}

/** Returns true iff the workspace has at least one active scoped read-only pilot grant for any of the given operations. */
export function hasActiveScopedReadPilotForWorkspace(
  workspaceId: string,
  operations: readonly ScopedPilotReadOperation[] = ALLOWED_SCOPED_PILOT_OPERATIONS,
  env: NodeJS.ProcessEnv = process.env,
  now: Date = new Date(),
  runtime?: ScopedActivationRuntime,
): boolean {
  const parsed = parseScopedReadPilotAllowlist(env);
  if (parsed.invalid || parsed.entries.length === 0) return false;
  for (const entry of parsed.entries) {
    if (entry.workspaceId !== workspaceId) continue;
    for (const connectorId of entry.connectorIds) {
      for (const operation of operations) {
        if (evaluateScopedReadPilot({ workspaceId, connectorId, operation, env, now, runtime }).allowed) {
          return true;
        }
      }
    }
  }
  return false;
}

/** Returns true iff ANY valid non-expired entry exists in PROVIDER_READ_PILOT_ALLOWLIST_JSON for the given operations. */
export function hasAnyActiveScopedReadPilot(
  operations: readonly ScopedPilotReadOperation[] = ALLOWED_SCOPED_PILOT_OPERATIONS,
  env: NodeJS.ProcessEnv = process.env,
  now: Date = new Date(),
): boolean {
  const parsed = parseScopedReadPilotAllowlist(env);
  if (parsed.invalid || parsed.entries.length === 0) return false;
  const nowMs = now.getTime();
  for (const entry of parsed.entries) {
    if (entry.expiresAt !== null && Date.parse(entry.expiresAt) <= nowMs) continue;
    if (operations.some((op) => entry.operations.includes(op))) return true;
  }
  return false;
}

const LIVE_ROUTE_CONNECTOR_MAP: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'pancake:pancake-page-api': Object.freeze(['pancake-page-token-api', 'pancake-remote-mcp']),
  'pancake:pancake-pos-api': Object.freeze(['pancake-pos-api', 'pancake-pos-mcp']),
  'meta-ads:meta-ads-live': Object.freeze(['meta-ads-oauth', 'meta-system-user-token', 'meta-ads-mcp']),
  'meta-page:meta-page-api': Object.freeze(['meta-lead-ads-oauth']),
  'google-ads:google-ads-live': Object.freeze(['google-ads-oauth', 'google-ads-mcp', 'google-ads-service-account']),
  'tiktok-ads:tiktok-ads-live': Object.freeze(['tiktok-ads-oauth', 'tiktok-ads-mcp']),
  'zalo-oa:zalo-oa-api': Object.freeze(['zalo-oa-oauth']),
  // Policy-restricted: Zalo Personal Companion is NEVER auto-opened via scoped read pilot.
  'zalo-personal:zalo-personal-companion': Object.freeze([]),
  'hubspot:hubspot-oauth': Object.freeze(['hubspot-oauth']),
  'hubspot:hubspot-private-app': Object.freeze(['hubspot-private-app']),
});

/** Maps an authoritative live `(provider, route)` pair to its governed connector IDs. */
export function connectorIdsForLiveSourceRoute(
  provider: SourceProvider,
  route: SourceRoute,
): readonly string[] {
  return LIVE_ROUTE_CONNECTOR_MAP[`${provider}:${route}`] ?? Object.freeze([]);
}

/**
 * Evaluates whether a live source_connection `(workspaceId, provider, route)` is authorized
 * under `PROVIDER_READ_PILOT_ALLOWLIST_JSON` while global `PROVIDER_EXECUTION_MODE=disabled`.
 * Never authorizes synthetic routes, policy-restricted routes, non-disabled modes, or write ops.
 */
export function isScopedReadPilotLiveRouteAllowed(input: {
  readonly workspaceId: string;
  readonly provider: SourceProvider;
  readonly route: SourceRoute;
  readonly operations?: readonly ScopedPilotReadOperation[];
  readonly env?: NodeJS.ProcessEnv;
  readonly now?: Date;
  readonly runtime?: ScopedActivationRuntime;
}): boolean {
  if (input.runtime && input.runtime.providerExecutionMode !== 'disabled') return false;
  if (isSyntheticSourceRoute(input.route)) return false;
  const connectorIds = connectorIdsForLiveSourceRoute(input.provider, input.route);
  if (connectorIds.length === 0) return false;
  const operations = input.operations ?? ALLOWED_SCOPED_PILOT_OPERATIONS;
  for (const connectorId of connectorIds) {
    for (const operation of operations) {
      const decision = evaluateScopedReadPilot({
        workspaceId: input.workspaceId,
        connectorId,
        operation,
        env: input.env,
        now: input.now,
        runtime: input.runtime,
      });
      if (decision.allowed) return true;
    }
  }
  return false;
}
