import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildW1CommercePayload,
  canConvertW1Quote,
  canManageW1Commerce,
  formatW1Money,
} from './w1-commerce-contract.ts';

test('W1 commerce RBAC permits admin/manager/sales and denies viewer', () => {
  assert.equal(canManageW1Commerce('admin'), true);
  assert.equal(canManageW1Commerce('manager'), true);
  assert.equal(canManageW1Commerce('sales'), true);
  assert.equal(canManageW1Commerce('viewer'), false);
  assert.equal(canManageW1Commerce(undefined), false);
});

test('W1 quote conversion requires accepted status and unexpired validUntil', () => {
  const now = Date.parse('2026-12-14T12:00:00.000Z');
  assert.equal(canConvertW1Quote('draft', null, now), false);
  assert.equal(canConvertW1Quote('issued', null, now), false);
  assert.equal(canConvertW1Quote('superseded', null, now), false);
  assert.equal(canConvertW1Quote('cancelled', null, now), false);
  assert.equal(canConvertW1Quote('converted', null, now), false);
  assert.equal(canConvertW1Quote('accepted', null, now), true);
  assert.equal(canConvertW1Quote('accepted', '2026-12-20T00:00:00.000Z', now), true);
  assert.equal(canConvertW1Quote('accepted', '2026-12-01T00:00:00.000Z', now), false);
});

test('W1 payload builder enforces active products, single currency, exact totals, and currency formatting', () => {
  const catalog = new Map([
    ['p1', { id: 'p1', code: 'SKU-VND', name: 'IELTS', priceMinor: 2_000_000, currency: 'VND', active: true }],
    ['p2', { id: 'p2', code: 'SKU-USD', name: 'Global', priceMinor: 5000, currency: 'USD', active: true }],
    ['p3', { id: 'p3', code: 'SKU-OFF', name: 'Old', priceMinor: 100_000, currency: 'VND', active: false }],
  ]);

  const ok = buildW1CommercePayload({
    customerId: 'cust-1',
    lines: [{ productId: 'p1', quantity: 2, discountMinor: 100_000 }],
    catalogById: catalog,
    orderDiscountMinor: 200_000,
    notes: 'Direct walk-in',
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.currency, 'VND');
    assert.equal(ok.previewTotalMinor, 3_700_000);
    assert.equal(ok.body.customerId, 'cust-1');
  }

  const mixed = buildW1CommercePayload({
    customerId: 'cust-1',
    lines: [
      { productId: 'p1', quantity: 1, discountMinor: 0 },
      { productId: 'p2', quantity: 1, discountMinor: 0 },
    ],
    catalogById: catalog,
    orderDiscountMinor: 0,
  });
  assert.equal(mixed.ok, false);

  const inactive = buildW1CommercePayload({
    customerId: 'cust-1',
    lines: [{ productId: 'p3', quantity: 1, discountMinor: 0 }],
    catalogById: catalog,
    orderDiscountMinor: 0,
  });
  assert.equal(inactive.ok, false);

  assert.match(formatW1Money(3_700_000, 'VND'), /VND$/);
  assert.equal(formatW1Money(5050, 'USD'), '50.50 USD');
});
