import type { AuthContext } from '../../ports/auth';
import type { LifecycleSuppressionPort } from '../../ports/lifecycle-suppression';
import type { PostgresService } from '../postgres/postgres.service';

const ACTIVE_NURTURE = `disposition IN ('delayed_demand','revisit_scheduled','nurture_active')`;

/**
 * Durable PostgreSQL event-driven nurture & retention suppression hook.
 * Automatically stops active nurture enrollments and suppresses retention check-ins when
 * service cases open/reopen, customers opt out, payments are corroborated, customers reply,
 * or ownership is reclaimed to the shared Lead Pool.
 */
export class PgLifecycleSuppressionHook implements LifecycleSuppressionPort {
  constructor(private readonly db: PostgresService) {}

  private async audit(
    ctx: AuthContext,
    entityType: string,
    entityId: string,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.db.query(
      `INSERT INTO audit_record(entity_type, entity_id, workspace_id, actor, event_type, new_value)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
      [entityType, entityId, ctx.workspaceId, ctx.userId, eventType, JSON.stringify(payload)],
    );
  }

  async onServiceCaseOpenedOrReopened(
    ctx: AuthContext,
    input: { readonly customerId: string; readonly caseId: string; readonly reason?: string },
  ): Promise<void> {
    const stopReason = input.reason ?? 'OPEN_SERVICE_CASE_SUPPRESSES_SALES_PUSH';
    const [nRes, rRes] = await Promise.all([
      this.db.query<{ id: string }>(
        `UPDATE lead_nurture_enrollment
            SET disposition='stopped_complaint', stop_reason=$3, updated_by=$4, updated_at=now()
          WHERE workspace_id=$1
            AND ${ACTIVE_NURTURE}
            AND (
              customer_id=$2::uuid
              OR lead_id IN (
                SELECT cll.lead_id FROM crm_customer_lead_link cll
                 WHERE cll.workspace_id=$1 AND cll.customer_id=$2::uuid AND cll.action='link'
                   AND NOT EXISTS (
                     SELECT 1 FROM crm_customer_lead_link u
                      WHERE u.workspace_id=cll.workspace_id AND u.customer_id=cll.customer_id
                        AND u.lead_id=cll.lead_id AND u.action='unlink' AND u.recorded_at > cll.recorded_at
                   )
              )
            )
          RETURNING id`,
        [ctx.workspaceId, input.customerId, stopReason, ctx.userId],
      ),
      this.db.query<{ id: string }>(
        `UPDATE crm_retention_schedule
            SET health_status='at_risk', suppressed_reason=$3, updated_at=now()
          WHERE workspace_id=$1 AND customer_id=$2::uuid AND suppressed_reason IS NULL
          RETURNING id`,
        [ctx.workspaceId, input.customerId, stopReason],
      ),
    ]);
    if (nRes.rows.length > 0 || rRes.rows.length > 0) {
      await this.audit(ctx, 'customer', input.customerId, 'lifecycle.suppressed_by_service_case', {
        caseId: input.caseId,
        stoppedNurtureCount: nRes.rows.length,
        suppressedRetentionCount: rRes.rows.length,
        stopReason,
      });
    }
  }

  async onCustomerOptedOut(
    ctx: AuthContext,
    input: { readonly customerId: string; readonly purpose: string },
  ): Promise<void> {
    if (input.purpose !== 'marketing' && input.purpose !== 'sales_outreach') return;
    const stopReason = 'CUSTOMER_OPTED_OUT_SALES_MARKETING';
    const [nRes, rRes] = await Promise.all([
      this.db.query<{ id: string }>(
        `UPDATE lead_nurture_enrollment
            SET disposition='stopped_opt_out', stop_reason=$3, updated_by=$4, updated_at=now()
          WHERE workspace_id=$1
            AND ${ACTIVE_NURTURE}
            AND (
              customer_id=$2::uuid
              OR lead_id IN (
                SELECT cll.lead_id FROM crm_customer_lead_link cll
                 WHERE cll.workspace_id=$1 AND cll.customer_id=$2::uuid AND cll.action='link'
                   AND NOT EXISTS (
                     SELECT 1 FROM crm_customer_lead_link u
                      WHERE u.workspace_id=cll.workspace_id AND u.customer_id=cll.customer_id
                        AND u.lead_id=cll.lead_id AND u.action='unlink' AND u.recorded_at > cll.recorded_at
                   )
              )
            )
          RETURNING id`,
        [ctx.workspaceId, input.customerId, stopReason, ctx.userId],
      ),
      this.db.query<{ id: string }>(
        `UPDATE crm_retention_schedule
            SET health_status='at_risk', suppressed_reason=$3, updated_at=now()
          WHERE workspace_id=$1 AND customer_id=$2::uuid AND suppressed_reason IS NULL
          RETURNING id`,
        [ctx.workspaceId, input.customerId, stopReason],
      ),
    ]);
    if (nRes.rows.length > 0 || rRes.rows.length > 0) {
      await this.audit(ctx, 'customer', input.customerId, 'lifecycle.suppressed_by_opt_out', {
        purpose: input.purpose,
        stoppedNurtureCount: nRes.rows.length,
        suppressedRetentionCount: rRes.rows.length,
      });
    }
  }

  async onVerifiedPurchaseCorroborated(
    ctx: AuthContext,
    input: { readonly leadId: string | null; readonly customerId: string | null; readonly orderId: string },
  ): Promise<void> {
    if (!input.leadId && !input.customerId) return;
    const stopReason = 'VERIFIED_PURCHASE_CORROBORATED';
    const nRes = await this.db.query<{ id: string }>(
      `UPDATE lead_nurture_enrollment
          SET disposition='stopped_won', stop_reason=$4, updated_by=$5, updated_at=now()
        WHERE workspace_id=$1
          AND ${ACTIVE_NURTURE}
          AND (
            ($2::uuid IS NOT NULL AND lead_id=$2::uuid)
            OR ($3::uuid IS NOT NULL AND customer_id=$3::uuid)
          )
        RETURNING id`,
      [ctx.workspaceId, input.leadId, input.customerId, stopReason, ctx.userId],
    );
    if (nRes.rows.length > 0) {
      await this.audit(ctx, 'crm-order', input.orderId, 'lifecycle.nurture_stopped_by_purchase', {
        leadId: input.leadId,
        customerId: input.customerId,
        stoppedNurtureCount: nRes.rows.length,
      });
    }
  }

  async onCustomerReplied(
    ctx: AuthContext,
    input: { readonly leadId: string | null; readonly customerId: string | null; readonly sourceRef: string },
  ): Promise<void> {
    if (!input.leadId && !input.customerId) return;
    const stopReason = 'CUSTOMER_REPLIED';
    const nRes = await this.db.query<{ id: string }>(
      `UPDATE lead_nurture_enrollment
          SET disposition='stopped_reply', stop_reason=$4, updated_by=$5, updated_at=now()
        WHERE workspace_id=$1
          AND ${ACTIVE_NURTURE}
          AND (
            ($2::uuid IS NOT NULL AND lead_id=$2::uuid)
            OR ($3::uuid IS NOT NULL AND customer_id=$3::uuid)
          )
        RETURNING id`,
      [ctx.workspaceId, input.leadId, input.customerId, stopReason, ctx.userId],
    );
    if (nRes.rows.length > 0) {
      await this.audit(ctx, 'lead', input.leadId ?? input.customerId ?? input.sourceRef, 'lifecycle.nurture_stopped_by_reply', {
        sourceRef: input.sourceRef,
        stoppedNurtureCount: nRes.rows.length,
      });
    }
  }

  async onOwnershipReclaimedToPool(
    ctx: AuthContext,
    input: { readonly leadId: string; readonly reason: string },
  ): Promise<void> {
    const nRes = await this.db.query<{ id: string }>(
      `UPDATE lead_nurture_enrollment
          SET disposition='paused', stop_reason='OWNERSHIP_RECLAIMED_TO_POOL', updated_by=$3, updated_at=now()
        WHERE workspace_id=$1 AND lead_id=$2::uuid AND ${ACTIVE_NURTURE}
        RETURNING id`,
      [ctx.workspaceId, input.leadId, ctx.userId],
    );
    if (nRes.rows.length > 0) {
      await this.audit(ctx, 'lead', input.leadId, 'lifecycle.nurture_paused_by_reclaim', {
        reason: input.reason,
        pausedNurtureCount: nRes.rows.length,
      });
    }
  }
}
