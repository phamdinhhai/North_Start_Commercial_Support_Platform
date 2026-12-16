import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const dir = path.resolve(import.meta.dirname);
const terminologySrc = fs.readFileSync(path.join(dir, 'terminology.ts'), 'utf8');
const navigationSrc = fs.readFileSync(path.join(dir, 'navigation.ts'), 'utf8');
const componentsSrc = fs.readFileSync(path.join(dir, 'components.tsx'), 'utf8');

test('shared design system files stay well under the 500-line limit and avoid raw ADR/invariant strings', () => {
  for (const [name, src] of [
    ['terminology.ts', terminologySrc],
    ['navigation.ts', navigationSrc],
    ['components.tsx', componentsSrc],
  ]) {
    const lines = src.split('\n').length;
    assert.ok(lines < 500, `${name} must stay < 500 lines (got ${lines})`);
    assert.doesNotMatch(src, /\bADR-0\d{2}\b|\bI-0[1-9]\b|\bI-1[0-2]\b/, `${name} must not leak internal ADR/invariant labels`);
  }
});

test('terminology dictionary translates canonical statuses and UNKNOWN states into Vietnamese', () => {
  for (const expected of [
    'Mới tiếp nhận',
    'Đã tiếp nhận',
    'Đang liên hệ',
    'Đang chăm sóc',
    'Đã hoàn thành',
    'Thành công',
    'Không thành công',
    'Chưa đủ dữ liệu xác minh',
    'Chưa bật theo dõi SLA',
    'Chưa có kết nối',
    'Tỷ lệ chuyển đổi',
    'Phân bổ theo giai đoạn',
    'Biến động trạng thái',
    'Cơ hội còn mở',
  ]) {
    assert.ok(terminologySrc.includes(expected), `Missing Vietnamese term: ${expected}`);
  }
});

test('navigation matrix hides unauthorized destinations for Viewer and Sales while preserving Admin/Manager access', () => {
  assert.ok(navigationSrc.includes("to: '/reports'") && navigationSrc.includes('isVisible: isManagerOrAdmin'));
  assert.ok(navigationSrc.includes("to: '/operations'") && navigationSrc.includes('isVisible: isManagerOrAdmin'));
  assert.ok(navigationSrc.includes("to: '/integrations'") && navigationSrc.includes('isVisible: isManagerOrAdmin'));
  assert.ok(navigationSrc.includes("to: '/tasks'") && navigationSrc.includes('isVisible: isOperator'));
  assert.ok(navigationSrc.includes("to: '/pipeline'") && navigationSrc.includes('isVisible: isOperator'));
  assert.ok(navigationSrc.includes("to: '/products', label: 'Sản phẩm & Dịch vụ', group: 'sales', icon: 'products', isVisible: () => true"));
  assert.ok(navigationSrc.includes("to: '/customers'") && navigationSrc.includes('isVisible: isOperator'));
  assert.ok(navigationSrc.includes("to: '/ads'") && navigationSrc.includes('isVisible: canViewAdsOrRevenue'));
  assert.ok(navigationSrc.includes("to: '/intelligence', label: 'Doanh thu & Đối soát', group: 'intelligence', icon: 'intelligence', isVisible: isManagerOrAdmin"));
});
