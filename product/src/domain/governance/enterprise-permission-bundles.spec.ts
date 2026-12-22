import { describe, it, expect } from 'vitest';
import {
  hasEffectiveCapability,
  PERMISSION_BUNDLE_CATALOG,
  resolveEffectivePermissions,
} from './enterprise-permission-bundles';

describe('P04 ADR-006 Functional Permission Bundles', () => {
  it('restricts marketing_manager under manager ceiling and denies sales discount/reclaim/payment corroboration', () => {
    const evalRes = resolveEffectivePermissions({
      baseRole: 'manager',
      activeBundles: ['marketing_manager'],
    });
    expect(hasEffectiveCapability(evalRes, 'ads:read')).toBe(true);
    expect(hasEffectiveCapability(evalRes, 'ads:optimization_manage')).toBe(true);
    expect(hasEffectiveCapability(evalRes, 'revenue:read')).toBe(true);
    // Explicitly denied for Marketing
    expect(hasEffectiveCapability(evalRes, 'sales:discount_approve')).toBe(false);
    expect(hasEffectiveCapability(evalRes, 'crm:lead_reclaim')).toBe(false);
    expect(hasEffectiveCapability(evalRes, 'pricing:policy_write')).toBe(false);
    expect(hasEffectiveCapability(evalRes, 'revenue:payment_corroborate')).toBe(false);
    expect(hasEffectiveCapability(evalRes, 'kill_switch:manage')).toBe(false);
  });

  it('restricts cskh_agent under sales ceiling and denies quotes, orders, payments, and lead claim', () => {
    const evalRes = resolveEffectivePermissions({
      baseRole: 'sales',
      activeBundles: ['cskh_agent'],
    });
    expect(hasEffectiveCapability(evalRes, 'inbox:read_assigned')).toBe(true);
    expect(hasEffectiveCapability(evalRes, 'service:case_write')).toBe(true);
    expect(hasEffectiveCapability(evalRes, 'service:consent_manage')).toBe(true);
    // Explicitly denied for CSKH
    expect(hasEffectiveCapability(evalRes, 'sales:quote_order_write')).toBe(false);
    expect(hasEffectiveCapability(evalRes, 'revenue:payment_record')).toBe(false);
    expect(hasEffectiveCapability(evalRes, 'crm:lead_claim')).toBe(false);
    expect(hasEffectiveCapability(evalRes, 'crm:outcome_mutate')).toBe(false);
  });

  it('NEVER escalates above ADR-006 canonical base role ceiling even if admin bundle is delegated', () => {
    const evalRes = resolveEffectivePermissions({
      baseRole: 'viewer',
      activeBundles: [],
      delegatedBundles: ['workspace_admin'],
    });
    expect(evalRes.ceilingRestricted).toBe(true);
    expect(hasEffectiveCapability(evalRes, 'workspace:admin')).toBe(false);
    expect(hasEffectiveCapability(evalRes, 'membership:manage')).toBe(false);
    expect(hasEffectiveCapability(evalRes, 'kill_switch:manage')).toBe(false);
    expect(hasEffectiveCapability(evalRes, 'revenue:payment_corroborate')).toBe(false);
    expect(hasEffectiveCapability(evalRes, 'revenue:read')).toBe(true);
  });

  it('enforces explicit deny over allow when multiple bundles combine', () => {
    const evalRes = resolveEffectivePermissions({
      baseRole: 'manager',
      activeBundles: ['sales_manager', 'marketing_manager'],
    });
    expect(hasEffectiveCapability(evalRes, 'sales:discount_approve')).toBe(false);
    expect(hasEffectiveCapability(evalRes, 'ads:optimization_manage')).toBe(true);
  });

  it('exposes complete enterprise bundle catalog', () => {
    expect(PERMISSION_BUNDLE_CATALOG.map((b) => b.key)).toEqual(expect.arrayContaining([
      'workspace_admin', 'sales_manager', 'marketing_manager', 'ops_manager',
      'finance_reviewer', 'sales_rep', 'cskh_agent', 'executive_viewer',
    ]));
  });

  it('Wave J: applies per-user capabilityGrants strictly within ADR-006 ceiling and explicit capabilityDenies always win', () => {
    // Sales rep granted service:case_write (within sales ceiling) + workspace:admin (above ceiling -> blocked)
    // and explicitly denied sales:quote_order_write (overrides bundle allowance!)
    const evalRes = resolveEffectivePermissions({
      baseRole: 'sales',
      activeBundles: ['sales_rep'],
      capabilityGrants: ['service:case_write', 'workspace:admin'],
      capabilityDenies: ['sales:quote_order_write'],
    });
    expect(evalRes.ceilingRestricted).toBe(true);
    expect(hasEffectiveCapability(evalRes, 'service:case_write')).toBe(true);
    expect(hasEffectiveCapability(evalRes, 'workspace:admin')).toBe(false);
    expect(hasEffectiveCapability(evalRes, 'sales:quote_order_write')).toBe(false);
    expect(evalRes.deniedCapabilities).toContain('sales:quote_order_write');
  });
});
