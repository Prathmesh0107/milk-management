import test from 'node:test';
import assert from 'node:assert/strict';
import { monthBounds, summarizeCustomerMonth, type RegisterDelivery } from '../src/lib/customerRegister.ts';

const records: RegisterDelivery[] = [
  { id: 'd1', delivery_date: '2026-12-01', status: 'DELIVERED', items: [
    { product_id: 'cow', product_name: 'Cow milk', unit: 'ml', planned_qty: 1000, actual_qty: 1000, rate_paise: 6000 },
    { product_id: 'buffalo', product_name: 'Buffalo milk', unit: 'ml', planned_qty: 500, actual_qty: 500, rate_paise: 8000 },
  ] },
  { id: 'd2', delivery_date: '2026-12-02', status: 'ABSENT', items: [
    { product_id: 'cow', product_name: 'Cow milk', unit: 'ml', planned_qty: 1000, actual_qty: 0, rate_paise: 6000 },
  ] },
  { id: 'd3', delivery_date: '2026-12-03', status: 'CUSTOMER_SKIP', items: [
    { product_id: 'cow', product_name: 'Cow milk', unit: 'ml', planned_qty: 1000, actual_qty: 0, rate_paise: 6000 },
  ] },
  { id: 'd4', delivery_date: '2026-12-04', status: 'PENDING', items: [
    { product_id: 'cow', product_name: 'Cow milk', unit: 'ml', planned_qty: 1000, actual_qty: 0, rate_paise: 6000 },
  ] },
  { id: 'd5', delivery_date: '2026-12-05', status: 'DELIVERED', items: [
    { product_id: 'pack', product_name: 'Cow milk packet', unit: 'packet', planned_qty: 2, actual_qty: 2, rate_paise: 3000 },
    { product_id: 'cow', product_name: 'Cow milk', unit: 'ml', planned_qty: 1000, actual_qty: 1000, rate_paise: 6000 },
  ] },
];

test('customer register counts delivery dates once, not once per product', () => {
  const result = summarizeCustomerMonth(records);
  assert.equal(result.deliveredDays, 2);
  assert.equal(result.absentDays, 1);
  assert.equal(result.skippedDays, 1);
  assert.equal(result.pendingDays, 1);
  assert.equal(result.recordedDays, 5);
});

test('customer register counts actual delivered quantities only and keeps packets separate', () => {
  const result = summarizeCustomerMonth(records);
  const cow = result.products.find(p => p.product_id === 'cow');
  const buffalo = result.products.find(p => p.product_id === 'buffalo');
  const packets = result.products.find(p => p.product_id === 'pack');
  assert.equal(cow?.actual_qty, 2000);
  assert.equal(cow?.amount_paise, 12000);
  assert.equal(buffalo?.actual_qty, 500);
  assert.equal(buffalo?.amount_paise, 4000);
  assert.equal(packets?.actual_qty, 2);
  assert.equal(packets?.amount_paise, 6000);
});

test('customer register returns no product totals for absent, skipped or pending records', () => {
  const result = summarizeCustomerMonth(records.slice(1, 4));
  assert.deepEqual(result.products, []);
});

test('month bounds handles February leap years and month end', () => {
  assert.deepEqual(monthBounds('2028-02'), { start: '2028-02-01', end: '2028-02-29' });
  assert.deepEqual(monthBounds('2026-12'), { start: '2026-12-01', end: '2026-12-31' });
  assert.throws(() => monthBounds('2026-13'));
});
