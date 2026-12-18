import { describe, expect, it } from 'vitest';
import {
  attributeExactScopedRevenue,
  canonicalNativeEventKey,
  computeExactDecimalAttribution,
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

  it('deduplicates same native event across multiple connections/routes without conflating different accountNamespaces (§7)', () => {
    const ctxConnA = { workspaceId: 'ws-1', accountNamespace: 'meta:act_1001', connectionId: 'conn-webhook-1', routeId: 'meta-webhook' };
    const ctxConnB = { workspaceId: 'ws-1', accountNamespace: 'meta:act_1001', connectionId: 'conn-sync-2', routeId: 'meta-sync-api' };
    const ctxOtherNs = { workspaceId: 'ws-1', accountNamespace: 'meta:act_2002', connectionId: 'conn-sync-3', routeId: 'meta-sync-api' };

    const viaConnA = normalizeScopedAttributionEvent({
      schemaVersion: '1.0.0', ...ctxConnA, provider: 'meta', eventId: 'native-ev-42',
      eventType: 'touchpoint', occurredAt: '2026-12-17T08:00:00Z', referenceId: 'REF-42', orderReference: 'REF-42',
    }, ctxConnA);
    const viaConnB = normalizeScopedAttributionEvent({
      schemaVersion: '1.0.0', ...ctxConnB, provider: 'meta', eventId: 'native-ev-42',
      eventType: 'touchpoint', occurredAt: '2026-12-17T15:00:00+07:00', referenceId: 'REF-42', orderReference: 'REF-42',
    }, ctxConnB);
    const otherNamespaceSameNativeId = normalizeScopedAttributionEvent({
      schemaVersion: '1.0.0', ...ctxOtherNs, provider: 'meta', eventId: 'native-ev-42',
      eventType: 'touchpoint', occurredAt: '2026-12-17T08:00:00Z', referenceId: 'REF-42', orderReference: 'REF-42',
    }, ctxOtherNs);

    // Canonical identity key excludes connectionId & routeId
    expect(canonicalNativeEventKey(viaConnA)).toBe('ws-1:meta:meta:act_1001:native-ev-42');
    expect(canonicalNativeEventKey(viaConnB)).toBe('ws-1:meta:meta:act_1001:native-ev-42');
    expect(canonicalNativeEventKey(otherNamespaceSameNativeId)).toBe('ws-1:meta:meta:act_2002:native-ev-42');

    // Same native event across 2 connections deduplicates to 1 (preserving both provenance entries), while other namespace stays distinct!
    const deduped = dedupeScopedAttributionEvents([viaConnA, viaConnB, otherNamespaceSameNativeId]);
    expect(deduped).toHaveLength(2);
    const mergedFirst = deduped.find((e) => e.accountNamespace === 'meta:act_1001')!;
    expect(mergedFirst.observedProvenance).toEqual([
      { connectionId: 'conn-webhook-1', routeId: 'meta-webhook' },
      { connectionId: 'conn-sync-2', routeId: 'meta-sync-api' },
    ]);

    // Conflicting content on same canonical native identity across different connections MUST fail-closed (409)
    const conflictingConnB = normalizeScopedAttributionEvent({
      schemaVersion: '1.0.0', ...ctxConnB, provider: 'meta', eventId: 'native-ev-42',
      eventType: 'touchpoint', occurredAt: '2026-12-17T08:00:00Z', referenceId: 'REF-TAMPERED', orderReference: 'REF-42',
    }, ctxConnB);
    expect(() => dedupeScopedAttributionEvents([viaConnA, conflictingConnB])).toThrow(/Conflicting duplicate event/);
  });

  it('enforces refund/return/cancellation offsets, payment uniqueness, cross-route touchpoint dedup, and evidence-only referrals/lead-forms', () => {
    const ctxRef = { workspaceId: 'ws-rev', accountNamespace: 'meta:act_500', connectionId: 'conn-1', routeId: 'meta-leadgen' };
    const leadFormEv = normalizeScopedAttributionEvent({
      schemaVersion: '1.0.0', ...ctxRef, eventId: 'lf-1', eventType: 'lead_form',
      occurredAt: '2026-12-17T07:00:00Z', referenceId: 'LF-1',
    }, ctxRef);
    const referralEv = normalizeScopedAttributionEvent({
      schemaVersion: '1.0.0', ...ctxRef, eventId: 'ref-1', eventType: 'referral',
      occurredAt: '2026-12-17T07:05:00Z', referenceId: 'REF-ONLY',
    }, ctxRef);
    expect(leadFormEv).toMatchObject({ evidenceClass: 'evidence_only', qualifiesAsLead: false, countsAsRealizedRevenue: false });
    expect(referralEv).toMatchObject({ evidenceClass: 'evidence_only', qualifiesAsLead: false, countsAsRealizedRevenue: false });

    const summary = computeExactDecimalAttribution({
      orders: [
        {
          // Corroborated 1000.50 minus corroborated partial refund 200.25 = 800.25 net eligible; duplicate paymentId deduped!
          workspaceId: 'ws-rev', accountNamespace: 'meta:act_500', canonicalOrderId: 'ord-partial-refund',
          sourceOrderReference: 'REF-A', occurredAt: '2026-12-17T10:00:00Z', currency: 'USD', eligibleNetRevenue: '1000.50',
          payments: [
            { paymentId: 'pay-1', entryKind: 'payment', verificationStatus: 'corroborated', amount: '1000.50', currency: 'USD', connectionId: 'conn-1' },
            { paymentId: 'pay-1', entryKind: 'payment', verificationStatus: 'corroborated', amount: '1000.50', currency: 'USD', connectionId: 'conn-2' },
            { paymentId: 'pay-unverified', entryKind: 'payment', verificationStatus: 'claimed', amount: '500.00', currency: 'USD' },
            { paymentId: 'ref-1', entryKind: 'refund', verificationStatus: 'corroborated', amount: '200.25', currency: 'USD' },
          ],
        },
        {
          // Cancelled order excluded cleanly with exact BigInt conservation
          workspaceId: 'ws-rev', accountNamespace: 'meta:act_500', canonicalOrderId: 'ord-cancelled',
          sourceOrderReference: 'REF-A', occurredAt: '2026-12-17T10:30:00Z', currency: 'USD', eligibleNetRevenue: '300.00',
          orderStatus: 'cancelled',
        },
        {
          // Only a native referral exists -> stays unattributed (referral is evidence_only, NEVER counts as realized attribution!)
          workspaceId: 'ws-rev', accountNamespace: 'meta:act_500', canonicalOrderId: 'ord-referral-only',
          sourceOrderReference: 'REF-ONLY', occurredAt: '2026-12-17T11:00:00Z', currency: 'USD', eligibleNetRevenue: '150.00',
        },
        {
          // Two distinct touchpoints tied at identical timestamp -> explicitly unattributed (ambiguous_evidence)
          workspaceId: 'ws-rev', accountNamespace: 'meta:act_500', canonicalOrderId: 'ord-ambiguous',
          sourceOrderReference: 'REF-TIE', occurredAt: '2026-12-17T12:00:00Z', currency: 'USD', eligibleNetRevenue: '50.00',
        },
      ],
      touchpoints: [
        // Same touchpoint observed over 2 different connections -> dedupes to 1, NO false ambiguity!
        { workspaceId: 'ws-rev', provider: 'meta', accountNamespace: 'meta:act_500', eventId: 'tp-a', orderReference: 'REF-A', occurredAt: '2026-12-17T09:00:00Z', currency: 'USD', connectionId: 'conn-1', routeId: 'webhook' },
        { workspaceId: 'ws-rev', provider: 'meta', accountNamespace: 'meta:act_500', eventId: 'tp-a', orderReference: 'REF-A', occurredAt: '2026-12-17T09:00:00Z', currency: 'USD', connectionId: 'conn-2', routeId: 'sync-api' },
        // Evidence-only referral & lead form
        { workspaceId: 'ws-rev', provider: 'meta', accountNamespace: 'meta:act_500', eventId: 'ref-only-1', orderReference: 'REF-ONLY', occurredAt: '2026-12-17T08:00:00Z', kind: 'referral', connectionId: 'conn-1' },
        { workspaceId: 'ws-rev', provider: 'meta', accountNamespace: 'meta:act_500', eventId: 'lf-only-1', orderReference: 'REF-ONLY', occurredAt: '2026-12-17T08:05:00Z', kind: 'lead_form', connectionId: 'conn-1' },
        // Distinct timestamp-tied touchpoints for REF-TIE
        { workspaceId: 'ws-rev', provider: 'meta', accountNamespace: 'meta:act_500', eventId: 'tp-tie-1', orderReference: 'REF-TIE', occurredAt: '2026-12-17T11:30:00Z', currency: 'USD' },
        { workspaceId: 'ws-rev', provider: 'meta', accountNamespace: 'meta:act_500', eventId: 'tp-tie-2', orderReference: 'REF-TIE', occurredAt: '2026-12-17T11:30:00Z', currency: 'USD' },
      ],
    });

    expect(summary.deduplicatedTouchpointCount).toBe(5); // 6 raw -> 5 canonical (tp-a deduped across conn-1 & conn-2!)
    expect(summary.evidenceOnlyRecords).toHaveLength(2);
    expect(summary.evidenceOnlyRecords.every((r) => r.evidenceClass === 'evidence_only' && !r.qualifiesAsLead && !r.countsAsRealizedRevenue)).toBe(true);
    expect(summary.results.find((r) => r.canonicalOrderId === 'ord-partial-refund')).toMatchObject({
      touchpointId: 'tp-a', allocatedRevenue: '800.25', unattributedRevenue: '0', evidence: 'exact_scoped_order_reference',
    });
    expect(summary.results.find((r) => r.canonicalOrderId === 'ord-cancelled')).toMatchObject({
      touchpointId: null, allocatedRevenue: '0', unattributedRevenue: '0', evidence: 'order_cancelled_or_returned',
    });
    expect(summary.results.find((r) => r.canonicalOrderId === 'ord-referral-only')).toMatchObject({
      touchpointId: null, allocatedRevenue: '0', unattributedRevenue: '150', evidence: 'unmatched',
    });
    expect(summary.results.find((r) => r.canonicalOrderId === 'ord-ambiguous')).toMatchObject({
      touchpointId: null, allocatedRevenue: '0', unattributedRevenue: '50', evidence: 'ambiguous_evidence',
    });

    // Exact BigInt conservation: allocated (800.25) + unattributed (200) === eligible (1000.25); gross (1500.50) - refund (200.25) - cancelled (300) === 1000.25
    expect(summary.totalsByCurrency.USD).toMatchObject({
      grossRevenue: '1500.5',
      refundOffsetRevenue: '200.25',
      cancelledExcludedRevenue: '300',
      eligibleRevenue: '1000.25',
      allocatedRevenue: '800.25',
      unattributedRevenue: '200',
      conservationVerified: true,
    });

    // Conflicting duplicate paymentId fails closed
    expect(() => computeExactDecimalAttribution({
      orders: [{
        workspaceId: 'ws-rev', accountNamespace: 'meta:act_500', canonicalOrderId: 'ord-bad-pay',
        sourceOrderReference: 'REF-BAD', occurredAt: '2026-12-17T10:00:00Z', currency: 'USD', eligibleNetRevenue: '100',
        payments: [
          { paymentId: 'pay-dup', entryKind: 'payment', verificationStatus: 'corroborated', amount: '100', currency: 'USD' },
          { paymentId: 'pay-dup', entryKind: 'payment', verificationStatus: 'corroborated', amount: '200', currency: 'USD' },
        ],
      }],
      touchpoints: [],
    })).toThrow(/Conflicting duplicate payment/);
  });
});
