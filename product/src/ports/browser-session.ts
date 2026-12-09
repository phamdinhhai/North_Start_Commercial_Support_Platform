import type { AuthContext } from './auth';
import type { VerifiedInvitationIdentity } from './workspace-invitation';

export type BrowserHeaders = Record<string, string | string[] | undefined>;
export interface BrowserSessionView {
  readonly authenticated: boolean;
  readonly hasMembership?: boolean;
  readonly pendingInvitationEligible?: boolean;
  readonly invitationReady?: boolean;
  readonly preMembershipIdentity?: VerifiedInvitationIdentity;
  readonly loginAvailable: boolean;
  readonly ssoLogoutAvailable?: boolean;
  readonly devTokensAllowed?: boolean;
  readonly context?: AuthContext;
  readonly csrfToken?: string;
  readonly expiresAt?: string;
}
export interface BrowserLoginStart { readonly location: string; readonly cookies: readonly string[] }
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

export interface BrowserSessionStore {
  saveTransaction(tx: BrowserLoginTransactionRecord, nowMs: number, maxPending: number): Promise<void>;
  consumeTransaction(stateDigest: string, nowMs: number): Promise<BrowserLoginTransactionRecord | undefined>;
  saveSession(session: BrowserSessionRecord, nowMs: number, maxActive: number): Promise<void>;
  getSession(idDigest: string, nowMs: number): Promise<BrowserSessionRecord | undefined>;
  revokeSession(idDigest: string, nowMs: number): Promise<void>;
}

export interface BrowserSessionPort {
  readonly enabled: boolean;
  readonly ssoLogoutAvailable?: boolean;
  begin(workspace?: string, returnTo?: string): BrowserLoginStart;
  beginAsync?(workspace?: string, returnTo?: string): Promise<BrowserLoginStart>;
  beginInvitationLogin?(headers: BrowserHeaders, body: unknown): Promise<BrowserLoginStart>;
  complete(query: { code?: string; state?: string; error?: string }, headers: BrowserHeaders): Promise<BrowserLoginStart>;
  prepare(headers: BrowserHeaders, method: string): BrowserSessionPreparation;
  prepareAsync?(headers: BrowserHeaders, method: string): Promise<BrowserSessionPreparation>;
  view(headers: BrowserHeaders, context: AuthContext | null): BrowserSessionView;
  viewAsync?(headers: BrowserHeaders, context: AuthContext | null): Promise<BrowserSessionView>;
  logout(headers: BrowserHeaders): string;
  logoutAsync?(headers: BrowserHeaders): Promise<string>;
  logoutSso?(headers: BrowserHeaders): Promise<BrowserRedirectResult>;
  resolvePreMembershipIdentity?(headers: BrowserHeaders): Promise<VerifiedInvitationIdentity | null>;
  resolvePendingInvitationHash?(headers: BrowserHeaders): string | undefined;
  upgradePreMembershipSession?(
    headers: BrowserHeaders,
    workspaceId: string,
  ): Promise<{ readonly cookies: readonly string[] } | null>;
}
export const BROWSER_SESSION = Symbol('BROWSER_SESSION');
export class BrowserSessionError extends Error {
  constructor(readonly code: string, readonly status: number = 400) { super(code); this.name = 'BrowserSessionError'; }
}
