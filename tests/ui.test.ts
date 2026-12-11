import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import * as U from '../src/lib/ui.ts'; import * as D from '../src/lib/dashboard.ts'; import { uiRows, uiTranslations, registerUiTranslations } from '../src/lib/i18n-ui.ts';
test('greeting by hour', () => assert.deepEqual([0, 11, 12, 16, 17, 23].map(U.greetingKey), ['morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening']));
test('IST hour is read on the Asia/Kolkata clock', () => { assert.equal(U.istHour(new Date('2026-12-09T00:00:00Z')), 5); assert.equal(U.istHour(new Date('2026-12-08T18:30:00Z')), 0); });
test('mobile display drops +91 only for Indian numbers', () => { assert.equal(U.formatMobile('+919876543210'), '9876543210'); assert.equal(U.formatMobile('+14155550123'), '14155550123'); });
test('short quantities never mix litres and packets', () => {
  assert.deepEqual([U.formatQtyShort(1000, 'ml'), U.formatQtyShort(500, 'ml'), U.formatQtyShort(1500, 'ml'), U.formatQtyShort(250, 'ml'), U.formatQtyShort(1, 'packet'), U.formatQtyShort(2, 'packet'), U.formatQtyShort(2, 'packet', 'hi')],
    ['1 L', '500 ml', '1.5 L', '250 ml', '1 packet', '2 packets', '2 पैकेट']);
});
test('quantity input text round-trips with storage units', () => { assert.equal(U.qtyToInput(1500, 'ml'), '1.5'); assert.equal(U.qtyToInput(3, 'packet'), '3'); });
test('long date is formatted from the date string (no browser timezone drift)', () => assert.match(U.longDate('2026-12-09'), /9 December 2026/));
test('every UI string exists in en, hi and mr, is non-empty, and keeps its {{placeholders}}', () => {
  const ph = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort().join();
  for (const r of uiRows) { assert.ok(r[1] && r[2] && r[3], r[0]); assert.equal(ph(r[2]), ph(r[1]), r[0]); assert.equal(ph(r[3]), ph(r[1]), r[0]); }
  assert.equal(new Set(uiRows.map(r => r[0])).size, uiRows.length);   // no duplicate keys
});
test('UI registration needs an initialised registry and registers all three languages', () => {
  const calls: unknown[][] = []; let ready = false; const reg = { addResourceBundle: (...a: unknown[]) => { if (!ready) throw new Error('before init'); calls.push(a); } };
  assert.throws(() => registerUiTranslations(reg)); ready = true; registerUiTranslations(reg); assert.deepEqual(calls.map(c => c[0]), ['en', 'hi', 'mr']); assert.ok(uiTranslations.mr.ui);
});
test('stockByProduct: per-product, separate units, only delivered deducted', () => {
  const P: D.ProductRow[] = [{ id: 'cow', name: 'Cow', unit: 'ml' }, { id: 'pk', name: 'Pk', unit: 'packet' }, { id: 'none', name: 'Unused', unit: 'ml' }];
  const it = (o: Partial<D.ItemRow>): D.ItemRow => ({ product_id: 'cow', customer_id: 'c', delivery_date: 'd', status: 'DELIVERED', planned_qty: 1000, actual_qty: 1000, rate_paise: 6000, unit: 'ml', ...o });
  const s = D.stockByProduct(P, [{ entry_date: 'd', product_id: 'cow', opening_qty: 0, loaded_qty: 50000, wastage_qty: 0, approved_negative: false }, { entry_date: 'd', product_id: 'pk', opening_qty: 0, loaded_qty: 50, wastage_qty: 0, approved_negative: false }],
    [it({ actual_qty: 35000 }), it({ status: 'ABSENT', actual_qty: 0 }), it({ product_id: 'pk', unit: 'packet', actual_qty: 30 })]);
  assert.deepEqual(s.map(x => [x.product.id, x.loaded, x.delivered, x.remaining]), [['cow', 50000, 35000, 15000], ['pk', 50, 30, 20]]);
});
// ---- static guards for the mobile redesign (source-text checks, NOT a rendered layout test) ----
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
test('static: no wide tables in pages; buttons >= 48px; bottom nav respects safe area; viewport-fit=cover', () => {
  for (const f of ['Dashboard', 'Deliveries', 'Customers', 'Stock', 'Products', 'Messages']) assert.ok(!/<table/i.test(src(`src/pages/${f}.tsx`)), f);
  assert.match(src('src/index.css'), /\.btn\s*\{[^}]*min-h-\[48px\]/); assert.match(src('src/index.css'), /safe-area-inset-bottom/);
  assert.match(src('src/components/Layout.tsx'), /pb-safe/); assert.match(src('index.html'), /viewport-fit=cover/);
});
test('static: Dashboard no longer imports charts or demo controls; demo lives on its own owner-only page', () => {
  const d = src('src/pages/Dashboard.tsx'); assert.ok(!/recharts/.test(d) && !/loadDemo|removeDemo/.test(d));
  assert.match(src('src/pages/DemoData.tsx'), /role !== 'owner'/); assert.match(src('src/main.tsx'), /path="\/demo"/);
});
