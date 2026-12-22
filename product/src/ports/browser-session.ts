import type { AuthContext } from './auth';
import type { VerifiedInvitationIdentity } from './workspace-invitation';

export type BrowserHeaders = Record<string, string | string[] | undefined>;
export interface BrowserSessionIdentity {
  readonly displayName?: string;
  readonly workspaceName?: string;
}
export interface BrowserSessionIdentityResolver {
  resolve(context: AuthContext): Promise<BrowserSessionIdentity | null>;
}
export interface BrowserSessionContext extends AuthContext {
  readonly displayName?: string;
  readonly workspaceName?: string;
}
export interface BrowserSessionView {
  readonly authenticated: boolean;
  readonly hasMembership?: boolean;
  readonly canCreateEnterprise?: boolean;
  readonly pendingInvitationEligible?: boolean;
  readonly invitationReady?: boolean;
  readonly preMembershipIdentity?: VerifiedInvitationIdentity;
  readonly loginAvailable: boolean;
  readonly ssoLogoutAvailable?: boolean;
  readonly devTokensAllowed?: boolean;
  readonly context?: BrowserSessionContext;
  readonly csrfToken?: string;
  readonly expiresAt?: string;
}
export interface BrowserLoginStart { readonly location: string; readonly cookies: readonly string[] }
export interface BrowserWorkspaceChoice {
  readonly label: string;
  readonly loginPath: string;
}
export interface BrowserLoginCompletion extends BrowserLoginStart {
  readonly workspaceChoices?: readonly BrowserWorkspaceChoice[];
}
export interface BrowserRedirectResult {
  readonly location: string;
  readonly cookies: readonly string[];
  readonly ssoEndSessionSupported: boolean;
}
export type BrowserSessionPreparation = { readonly kind: 'none' | 'session' | 'pre_membership' }
  | { readonly kind: 'rejected'; readonly status: 400 | 401 | 403; readonly code: string };
export interface BrowserSessionRecord {
  readonly idDigest: string;
  readonly workspaceId: string;
  readonly accessToken: string;
  readonly csrfToken: string;
  readonly expiresAt: number;
  readonly userId?: string;
  readonly userAgent?: string;
}

export interface BrowserSessionSummary {
  readonly sessionDigest: string;
  readonly workspaceId: string;
  readonly userId: string | null;
  readonly userAgent: string | null;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  readonly expiresAt: string;
  readonly current: boolean;
}

export interface BrowserLoginTransactionRecord {
  readonly stateDigest: string;
  readonly bindingDigest: string;
  readonly verifier: string;
  readonly nonce: string;
  readonly expiresAt: number;
  readonly workspaceId?: string;
  readonly returnTo?: string;
  readonly inviteTokenHash?: string;
}

export interface BrowserPreMembershipSessionRecord {
  readonly idDigest: string;
  readonly issuer: string;
  readonly subject: string;
  readonly email?: string;
  readonly emailVerified?: boolean;
  readonly accessToken: string;
  readonly csrfToken: string;
  readonly inviteTokenHash?: string;
  readonly expiresAt: number;
}

export interface BrowserSessionStore {
  saveTransaction(tx: BrowserLoginTransactionRecord, nowMs: number, maxPending: number): Promise<void>;
  consumeTransaction(stateDigest: string, nowMs: number): Promise<BrowserLoginTransactionRecord | undefined>;
  saveSession(session: BrowserSessionRecord, nowMs: number, maxActive: number): Promise<void>;
  getSession(idDigest: string, nowMs: number): Promise<BrowserSessionRecord | undefined>;
  revokeSession(idDigest: string, nowMs: number): Promise<void>;
  savePreMembershipSession?(session: BrowserPreMembershipSessionRecord, nowMs: number, maxActive: number): Promise<void>;
  getPreMembershipSession?(idDigest: string, nowMs: number): Promise<BrowserPreMembershipSessionRecord | undefined>;
  revokePreMembershipSession?(idDigest: string, nowMs: number): Promise<void>;
  listSessionsForUser?(workspaceId: string, userId: string, nowMs: number, currentDigest?: string): Promise<readonly BrowserSessionSummary[]>;
  revokeSessionForUser?(workspaceId: string, userId: string, sessionDigest: string, nowMs: number): Promise<boolean>;
  revokeAllSessionsForUser?(workspaceId: string, userId: string, nowMs: number): Promise<number>;
}

export interface BrowserSessionPort {
  readonly enabled: boolean;
  readonly ssoLogoutAvailable?: boolean;
  begin(workspace?: string, returnTo?: string): BrowserLoginStart;
  beginAsync?(workspace?: string, returnTo?: string): Promise<BrowserLoginStart>;
  beginInvitationLogin?(headers: BrowserHeaders, body: unknown): Promise<BrowserLoginStart>;
  complete(query: { code?: string; state?: string; error?: string }, headers: BrowserHeaders): Promise<BrowserLoginCompletion>;
  prepare(headers: BrowserHeaders, method: string): BrowserSessionPreparation;
  prepareAsync?(headers: BrowserHeaders, method: string): Promise<BrowserSessionPreparation>;
  view(headers: BrowserHeaders, context: AuthContext | null): BrowserSessionView;
  viewAsync?(headers: BrowserHeaders, context: AuthContext | null): Promise<BrowserSessionView>;
  logout(headers: BrowserHeaders): string;
  logoutAsync?(headers: BrowserHeaders): Promise<string>;
  logoutSso?(headers: BrowserHeaders): Promise<BrowserRedirectResult>;
  resolvePreMembershipIdentity?(headers: BrowserHeaders): Promise<VerifiedInvitationIdentity | null>;
  resolvePendingInvitationHash?(headers: BrowserHeaders): string | undefined;
  resolvePendingInvitationHashAsync?(headers: BrowserHeaders): Promise<string | undefined>;
  upgradePreMembershipSession?(
    headers: BrowserHeaders,
    workspaceId: string,
  ): Promise<{ readonly cookies: readonly string[] } | null>;
  switchWorkspaceSession?(
    headers: BrowserHeaders,
    workspaceId: string,
  ): Promise<{ readonly cookies: readonly string[]; readonly workspaceId: string; readonly role: string; readonly csrfToken: string; readonly expiresAt: string } | null>;
  listUserSessions?(headers: BrowserHeaders, workspaceId: string, userId: string): Promise<readonly BrowserSessionSummary[]>;
  revokeUserSession?(workspaceId: string, userId: string, sessionDigest: string): Promise<boolean>;
}
export const BROWSER_SESSION = Symbol('BROWSER_SESSION');
export const BROWSER_SESSION_IDENTITY_RESOLVER = Symbol('BROWSER_SESSION_IDENTITY_RESOLVER');

const SESSION_LABEL_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_LABEL_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const SESSION_LABEL_TOKEN_RE = /^(?:Bearer\s+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/i;
const SESSION_LABEL_MAX_LEN = 160;

/**
 * Sanitizes an authorized session display label (`displayName` or `workspaceName`).
 * Never exposes email addresses, bearer/JWT tokens, control characters, or raw UUID subjects.
 */
export function sanitizeSessionLabel(
  raw: unknown,
  options: { readonly rejectUuid?: boolean } = {},
): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > SESSION_LABEL_MAX_LEN) return undefined;
  if (SESSION_LABEL_CONTROL_RE.test(trimmed)) return undefined;
  if (trimmed.includes('@')) return undefined;
  if (SESSION_LABEL_TOKEN_RE.test(trimmed)) return undefined;
  if (options.rejectUuid && SESSION_LABEL_UUID_RE.test(trimmed)) return undefined;
  return trimmed;
}

export class BrowserSessionError extends Error {
  constructor(readonly code: string, readonly status: number = 400) { super(code); this.name = 'BrowserSessionError'; }
}
