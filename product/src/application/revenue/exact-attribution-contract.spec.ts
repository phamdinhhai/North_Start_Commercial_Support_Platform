import { describe, expect, it } from 'vitest';
import {
  attributeExactScopedRevenue,
  dedupeScopedAttributionEvents,
  ExactAttributionError,
  formatMicrosToDecimal,
  normalizeScopedAttributionEvent,
  parseExactDecimalToMicros,
} from './exact-attribution-contract';

describe('P03 Exact-Decimal Commercial Attribution Contract (BigInt, Namespace-Scoped, OPEN: MM-1)', () => {
  it('performs exact BigInt micro-unit arithmetic with ZERO floating-point drift', () => {
    const a = parseExactDecimalToMicros('0.1');
    const b = parseExactDecimalToMicros('0.2');
    expect(formatMicrosToDecimal(a + b)).toBe('0.3'); // JS Number(0.1) + Number(0.2) = 0.30000000000000004!

    const largeA = parseExactDecimalToMicros('123456789012345.123456');
    const largeB = parseExactDecimalToMicros('0.876544');
    expect(formatMicrosToDecimal(largeA + largeB)).toBe('123456789012346');

    // Rejects JS number floats and negative amounts fail-closed
    expect(() => parseExactDecimalToMicros(10.5 as unknown as string)).toThrow(ExactAttributionError);
    expect(() => parseExactDecimalToMicros('-100')).toThrow(ExactAttributionError);
    expect(() => parseExactDecimalToMicros('1.1234567')).toThrow(ExactAttributionError);
  });

  it('enforces workspace + accountNamespace scoping (NEVER globally scoped) and preserves explicit unattributedRevenue per currency', () => {
    const summary = attributeExactScopedRevenue({
      orders: [
        {
          workspaceId: 'ws-a', accountNamespace: 'meta:act_1001', canonicalOrderId: 'ord-1',
          sourceOrderReference: 'REF-100', occurredAt: '2026-12-17T10:00:00Z', currency: 'USD', eligibleNetRevenue: '0.1',
        },
        {
          workspaceId: 'ws-a', accountNamespace: 'meta:act_1001', canonicalOrderId: 'ord-2',
          sourceOrderReference: 'REF-200', occurredAt: '2026-12-17T11:00:00Z', currency: 'USD', eligibleNetRevenue: '0.2',
        },
        {
          // Same orderReference REF-100, but DIFFERENT accountNamespace -> MUST NOT cross-match!
          workspaceId: 'ws-a', accountNamespace: 'meta:act_9999', canonicalOrderId: 'ord-3',
          sourceOrderReference: 'REF-100', occurredAt: '2026-12-17T12:00:00Z', currency: 'USD', eligibleNetRevenue: '50.00',
        },
        {
          // Same orderReference REF-100, but DIFFERENT workspaceId -> MUST NOT cross-match!
          workspaceId: 'ws-b', accountNamespace: 'meta:act_1001', canonicalOrderId: 'ord-4',
          sourceOrderReference: 'REF-100', occurredAt: '2026-12-17T12:00:00Z', currency: 'VND', eligibleNetRevenue: '2500000',
        },
      ],
      touchpoints: [
        {
          workspaceId: 'ws-a', accountNamespace: 'meta:act_1001', eventId: 'tp-early',
          orderReference: 'REF-100', occurredAt: '2026-12-17T08:00:00Z', currency: 'USD',
        },
        {
          workspaceId: 'ws-a', accountNamespace: 'meta:act_1001', eventId: 'tp-latest',
          orderReference: 'REF-100', occurredAt: '2026-12-17T09:30:00Z', currency: 'USD',
        },
        {
          workspaceId: 'ws-a', accountNamespace: 'meta:act_1001', eventId: 'tp-200',
          orderReference: 'REF-200', occurredAt: '2026-12-17T10:59:59Z', currency: 'USD',
        },
      ],
    });

    expect(summary.mm1MultiTouchStatus).toBe('DEFERRED_OPEN_MM_1');
    expect(summary.results.find((r) => r.canonicalOrderId === 'ord-1')).toMatchObject({
      touchpointId: 'tp-latest', allocatedRevenue: '0.1', unattributedRevenue: '0', evidence: 'exact_scoped_order_reference',
    });
    expect(summary.results.find((r) => r.canonicalOrderId === 'ord-3')).toMatchObject({
      touchpointId: null, allocatedRevenue: '0', unattributedRevenue: '50', evidence: 'unmatched',
    });
    expect(summary.results.find((r) => r.canonicalOrderId === 'ord-4')).toMatchObject({
      touchpointId: null, allocatedRevenue: '0', unattributedRevenue: '2500000', currency: 'VND', evidence: 'unmatched',
    });

    // Exact per-currency conservation: allocated + unattributed === eligible (0.1 + 0.2 = 0.3 exact!)
    expect(summary.totalsByCurrency.USD).toMatchObject({
      currency: 'USD', eligibleRevenue: '50.3', allocatedRevenue: '0.3', unattributedRevenue: '50',
    });
    expect(summary.totalsByCurrency.USD.allocatedMicros + summary.totalsByCurrency.USD.unattributedMicros)
      .toBe(summary.totalsByCurrency.USD.eligibleMicros);
    expect(summary.totalsByCurrency.VND).toMatchObject({
      currency: 'VND', eligibleRevenue: '2500000', allocatedRevenue: '0', unattributedRevenue: '2500000',
    });
  });

  it('rejects post-order touchpoints as chronologically ineligible and refuses currency mismatches fail-closed', () => {
    const chrono = attributeExactScopedRevenue({
      orders: [{
        workspaceId: 'ws-1', accountNamespace: 'tiktok:7001', canonicalOrderId: 'ord-chrono',
        sourceOrderReference: 'ORD-77', occurredAt: '2026-12-17T10:00:00Z', currency: 'VND', eligibleNetRevenue: '1500000',
      }],
      touchpoints: [{
        workspaceId: 'ws-1', accountNamespace: 'tiktok:7001', eventId: 'tp-after',
        orderReference: 'ORD-77', occurredAt: '2026-12-17T10:00:01Z', currency: 'VND',
      }],
    });
    expect(chrono.results[0]).toMatchObject({
      touchpointId: null, allocatedRevenue: '0', unattributedRevenue: '1500000', evidence: 'chronologically_ineligible',
    });
    expect(chrono.totalsByCurrency.VND.unattributedRevenue).toBe('1500000');

    expect(() => attributeExactScopedRevenue({
      orders: [{
        workspaceId: 'ws-1', accountNamespace: 'meta:act_1', canonicalOrderId: 'ord-curr',
        sourceOrderReference: 'ORD-88', occurredAt: '2026-12-17T10:00:00Z', currency: 'VND', eligibleNetRevenue: '1000000',
      }],
      touchpoints: [{
        workspaceId: 'ws-1', accountNamespace: 'meta:act_1', eventId: 'tp-usd',
        orderReference: 'ORD-88', occurredAt: '2026-12-17T09:00:00Z', currency: 'USD',
      }],
    })).toThrow(/currency.*mismatches/i);
  });

  it('rejects conflicting duplicate events/orders, scope mismatches, and unsupported MM-1 multi-touch models', () => {
    const ctx = { workspaceId: 'ws-1', accountNamespace: 'meta:act_1', connectionId: 'conn-1' };
    const ev1 = normalizeScopedAttributionEvent({
      schemaVersion: '1.0.0', ...ctx, eventId: 'ev-1', eventType: 'order',
      occurredAt: '2026-12-17T09:00:00+07:00', referenceId: 'ref-1', currency: 'VND', amount: '500000',
    }, ctx);
    const ev1Dup = normalizeScopedAttributionEvent({
      schemaVersion: '1.0.0', ...ctx, eventId: 'ev-1', eventType: 'order',
      occurredAt: '2026-12-17T02:00:00.000Z', referenceId: 'ref-1', currency: 'VND', amount: '500000',
    }, ctx);
    const ev1Conflict = normalizeScopedAttributionEvent({
      schemaVersion: '1.0.0', ...ctx, eventId: 'ev-1', eventType: 'order',
      occurredAt: '2026-12-17T02:00:00.000Z', referenceId: 'ref-1', currency: 'VND', amount: '999999',
    }, ctx);

    expect(dedupeScopedAttributionEvents([ev1, ev1Dup])).toHaveLength(1);
    expect(() => dedupeScopedAttributionEvents([ev1, ev1Conflict])).toThrow(/Conflicting duplicate event/);

    // Scope mismatch fails closed
    expect(() => normalizeScopedAttributionEvent({
      schemaVersion: '1.0.0', workspaceId: 'ws-other', accountNamespace: 'meta:act_1', connectionId: 'conn-1',
      eventId: 'ev-2', eventType: 'touchpoint', occurredAt: '2026-12-17T09:00:00Z', referenceId: 'ref-2',
    }, ctx)).toThrow(/scope mismatch/i);

    // Conflicting duplicate canonicalOrderId fails closed
    expect(() => attributeExactScopedRevenue({
      orders: [
        { workspaceId: 'ws-1', accountNamespace: 'meta:act_1', canonicalOrderId: 'ord-dup', sourceOrderReference: 'R1', occurredAt: '2026-12-17T10:00:00Z', currency: 'VND', eligibleNetRevenue: '100' },
        { workspaceId: 'ws-1', accountNamespace: 'meta:act_1', canonicalOrderId: 'ord-dup', sourceOrderReference: 'R1', occurredAt: '2026-12-17T10:00:00Z', currency: 'VND', eligibleNetRevenue: '200' },
      ],
      touchpoints: [],
    })).toThrow(/Conflicting duplicate order/);

    // Multi-touch weighted models remain deferred under OPEN: MM-1
    expect(() => attributeExactScopedRevenue({
      orders: [], touchpoints: [], modelVersion: 'linear-multi-touch-v1',
    })).toThrow(/OPEN: MM-1/);
  });
});
