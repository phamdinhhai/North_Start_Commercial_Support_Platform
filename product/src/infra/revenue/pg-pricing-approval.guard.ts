import type { LineItemDraftInput } from '../../domain/revenue/revenue-w1';
import {
  RevenueContinuityError,
  type PricingApprovalGuardPort,
} from '../../ports/revenue-continuity';
import type { EffectivePermissionEvaluator } from '../../ports/effective-permissions';
import { hasEffectiveCapability } from '../../domain/governance/enterprise-permission-bundles';
import { PgBusinessTargetResolver } from '../governance/pg-business-governance.store';
import type { PostgresService } from '../postgres/postgres.service';

/**
 * Command-boundary enforcement of workspace pricing caps & version-bound approvals
 * for Quotes and Orders (BG-14, BG-17, BG-19).
 *
 * Ensures a Sales actor cannot bypass UI pricing checks by calling Quote/Order HTTP endpoints
 * directly with a discount exceeding the active `sales_discount_cap` without a fresh,
 * non-stale `approved` `business_approval_request` matching the live entity version & digest.
 */
export class PgPricingApprovalGuard implements PricingApprovalGuardPort {
  private readonly resolver: PgBusinessTargetResolver;

  constructor(
    private readonly db: PostgresService,
    private readonly permissionEvaluator?: EffectivePermissionEvaluator,
  ) {
    this.resolver = new PgBusinessTargetResolver(db);
  }

  async enforceSalesDiscountCap(
    ctx: { readonly workspaceId: string; readonly userId: string; readonly role: string },
    input: {
      readonly leadId: string | null;
      readonly dealId: string | null;
      readonly quoteId?: string | null;
      readonly lines?: readonly LineItemDraftInput[];
      readonly grossAmountMinor?: number | null;
      readonly discountMinor: number;
      readonly subtotalOverrideMinor?: number | null;
    },
  ): Promise<void> {
    if (ctx.role === 'admin' || ctx.role === 'manager') {
      if (!this.permissionEvaluator) return;
      const evalRes = await this.permissionEvaluator.evaluate({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        role: ctx.role as 'admin' | 'manager',
        isDemo: false,
      });
      // P04: Only actors whose effective bundle includes sales:discount_approve bypass sales discount cap
      // (blocks marketing_manager, ops_manager, and finance_reviewer from bypassing cap!).
      if (hasEffectiveCapability(evalRes, 'sales:discount_approve')) return;
    }

    const capRes = await this.db.query<{ cap: string | null }>(
      `SELECT min(max_sales_discount_pct)::text AS cap
         FROM crm_pricing_policy
        WHERE workspace_id=$1
          AND policy_kind='sales_discount_cap'
          AND active=TRUE
          AND effective_from <= now()
          AND (effective_until IS NULL OR effective_until >= now())
          AND max_sales_discount_pct IS NOT NULL`,
      [ctx.workspaceId],
    );
    const capRaw = capRes.rows[0]?.cap;
    if (capRaw === null || capRaw === undefined) return;
    const maxSalesDiscountPct = Number(capRaw);
    if (!Number.isFinite(maxSalesDiscountPct)) return;

    let subtotalMinor = input.subtotalOverrideMinor ?? 0;
    let totalDiscountMinor = Math.max(0, input.discountMinor ?? 0);

    if (input.lines && input.lines.length > 0 && subtotalMinor <= 0) {
      const productIds = [...new Set(input.lines.map((l) => l.productId))];
      const priceRes = await this.db.query<{ id: string; price_minor: string; currency: string }>(
        `SELECT id::text AS id, price_minor::text AS price_minor, currency
           FROM crm_product_catalog
          WHERE workspace_id=$1 AND id = ANY($2::uuid[])`,
        [ctx.workspaceId, productIds],
      );
      const currencies = new Set(priceRes.rows.map((r) => String(r.currency ?? '').toUpperCase()).filter(Boolean));
      if (currencies.size > 1) {
        throw new RevenueContinuityError(
          'CURRENCY_MISMATCH',
          400,
          'Cannot evaluate sales discount cap across mixed product currencies.',
        );
      }
      const priceById = new Map(priceRes.rows.map((r) => [r.id, Number(r.price_minor)]));
      for (const line of input.lines) {
        const unit = priceById.get(line.productId);
        if (unit !== undefined) {
          subtotalMinor += unit * line.quantity;
          totalDiscountMinor += Math.max(0, line.discountMinor ?? 0);
        }
      }
    } else if (subtotalMinor <= 0 && typeof input.grossAmountMinor === 'number' && input.grossAmountMinor > 0) {
      subtotalMinor = input.grossAmountMinor + totalDiscountMinor;
    }

    if (subtotalMinor <= 0 || totalDiscountMinor <= 0) return;
    const effectiveDiscountPct = (totalDiscountMinor / subtotalMinor) * 100;
    if (effectiveDiscountPct <= maxSalesDiscountPct + 1e-6) return;

    const targets: Array<{ readonly entityType: string; readonly entityId: string }> = [];
    if (input.quoteId) targets.push({ entityType: 'crm_quote', entityId: input.quoteId });
    if (input.dealId) targets.push({ entityType: 'crm_deal', entityId: input.dealId });
    if (input.leadId) targets.push({ entityType: 'lead', entityId: input.leadId });

    let foundStale = false;
    let highestApprovedCapPct: number | null = null;
    for (const target of targets) {
      const approvals = await this.db.query<{
        id: string;
        target_entity_version: number;
        target_entity_digest: string;
        impact_preview_json: Record<string, unknown> | null;
      }>(
        `SELECT id, target_entity_version, target_entity_digest, impact_preview_json
           FROM business_approval_request
          WHERE workspace_id=$1
            AND approval_kind='discount_exception'
            AND target_entity_type=$2
            AND target_entity_id=$3
            AND status='approved'
          ORDER BY decided_at DESC NULLS LAST, created_at DESC
          LIMIT 5`,
        [ctx.workspaceId, target.entityType, target.entityId],
      );
      if (approvals.rows.length === 0) continue;

      const live = await this.resolver.resolve(ctx.workspaceId, target.entityType, target.entityId);
      for (const row of approvals.rows) {
        if (
          live &&
          live.version === Number(row.target_entity_version) &&
          live.digest === String(row.target_entity_digest)
        ) {
          const impact = row.impact_preview_json && typeof row.impact_preview_json === 'object' ? row.impact_preview_json : null;
          const capRaw = impact?.approvedMaxDiscountPct ?? impact?.requestedDiscountPct ?? impact?.maxDiscountPct;
          const approvedCapPct =
            typeof capRaw === 'number' && Number.isFinite(capRaw) && capRaw >= 0 && capRaw <= 100
              ? capRaw
              : null;
          if (approvedCapPct !== null && effectiveDiscountPct <= approvedCapPct + 1e-6) {
            return;
          }
          if (approvedCapPct !== null) {
            highestApprovedCapPct = highestApprovedCapPct === null ? approvedCapPct : Math.max(highestApprovedCapPct, approvedCapPct);
          }
          continue;
        }
        foundStale = true;
        await this.db.query(
          `UPDATE business_approval_request SET status='stale' WHERE workspace_id=$1 AND id=$2::uuid AND status='approved'`,
          [ctx.workspaceId, row.id],
        );
      }
    }

    if (highestApprovedCapPct !== null) {
      throw new RevenueContinuityError(
        'DISCOUNT_APPROVAL_REQUIRED',
        403,
        `Discount ${effectiveDiscountPct.toFixed(1)}% exceeds approved exception limit (${highestApprovedCapPct}%). New manager approval required.`,
        { effectiveDiscountPct: Number(effectiveDiscountPct.toFixed(2)), approvedMaxDiscountPct: highestApprovedCapPct, maxSalesDiscountPct },
      );
    }

    if (foundStale) {
      throw new RevenueContinuityError(
        'DISCOUNT_APPROVAL_STALE',
        409,
        `Approved discount exception is stale because the target entity changed (${effectiveDiscountPct.toFixed(1)}% exceeds ${maxSalesDiscountPct}% sales cap). Re-approval required.`,
        { effectiveDiscountPct: Number(effectiveDiscountPct.toFixed(2)), maxSalesDiscountPct },
      );
    }

    throw new RevenueContinuityError(
      'DISCOUNT_APPROVAL_REQUIRED',
      403,
      `Discount ${effectiveDiscountPct.toFixed(1)}% exceeds workspace sales cap (${maxSalesDiscountPct}%). A fresh manager discount_exception approval bound to the target quote, deal, or lead is required.`,
      { effectiveDiscountPct: Number(effectiveDiscountPct.toFixed(2)), maxSalesDiscountPct },
    );
  }
}
