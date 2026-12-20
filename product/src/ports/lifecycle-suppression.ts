import type { AuthContext } from './auth';

export const LIFECYCLE_SUPPRESSION_HOOK = Symbol('LIFECYCLE_SUPPRESSION_HOOK');

/**
 * Event-driven nurture & retention suppression port (BG-09, BG-22, BG-23, BG-30).
 * Keeps active nurture enrollments and retention schedules automatically aligned with
 * customer replies, corroborated purchases, open/reopened service cases, consent opt-outs,
 * and ownership reclaims without violating hexagonal layer boundaries.
 */
export interface LifecycleSuppressionPort {
  onServiceCaseOpenedOrReopened(
    ctx: AuthContext,
    input: { readonly customerId: string; readonly caseId: string; readonly reason?: string },
  ): Promise<void>;
  onCustomerOptedOut(
    ctx: AuthContext,
    input: { readonly customerId: string; readonly purpose: string },
  ): Promise<void>;
  onVerifiedPurchaseCorroborated(
    ctx: AuthContext,
    input: { readonly leadId: string | null; readonly customerId: string | null; readonly orderId: string },
  ): Promise<void>;
  onCustomerReplied(
    ctx: AuthContext,
    input: { readonly leadId: string | null; readonly customerId: string | null; readonly sourceRef: string },
  ): Promise<void>;
  onOwnershipReclaimedToPool(
    ctx: AuthContext,
    input: { readonly leadId: string; readonly reason: string },
  ): Promise<void>;
}
