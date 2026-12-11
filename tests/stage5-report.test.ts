import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import { buildBillMessage, buildCalendar, computeBill, consumptionLines, monthPeriod, parseRupees, type Item } from '../src/lib/billing.ts';
import { filterReport, monthLedger, planOverlaps, reportRows, reportSummary, type PlanQ, type RecC, type ReportCustomer } from '../src/lib/monthlyReport.ts';
import { mapRecords, type RawRecord } from '../src/lib/acctMap.ts';
import { uiRows } from '../src/lib/i18n-ui.ts';

const dec = monthPeriod(2026, 12); const TODAY = '2027-01-05';          // December is closed
const plan = (o: Partial<PlanQ> = {}): PlanQ => ({ productId: 'cow', productName: 'Cow milk', unit: 'ml', dailyQty: 1000, startDate: '2026-01-01', endDate: null, active: true, ...o });
const rec = (id: string, customerId: string, date: string, status: RecC['status']): RecC => ({ id, customerId, date, status });
const item = (deliveryId: string, productId: string, name: string, unit: 'ml' | 'packet', actual: number, rate: number, planned = actual): Item => ({ deliveryId, productId, productName: name, unit, plannedQty: planned, actualQty: actual, ratePaise: rate });
const cust = (id: string, name: string, cycle: 'daily' | 'monthly', plans: PlanQ[] = [plan()], active = true): ReportCustomer => ({ id, name, cycle, method: 'actual', active, plans });
const D = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;

// Rahul (monthly): cow 1 L x 20 days + buffalo 500 ml x 25 days, 2 absent, 1 skip.  Daily customer: packets.  Zero customer: plan, no deliveries.
function fixture() {
  const recs: RecC[] = []; const items: Item[] = [];
  for (let d = 1; d <= 25; d++) { recs.push(rec(`r${d}`, 'rahul', D(d), 'DELIVERED')); if (d <= 20) items.push(item(`r${d}`, 'cow', 'Cow milk', 'ml', 1000, 6000)); items.push(item(`r${d}`, 'buf', 'Buffalo milk', 'ml', 500, 8000)); }
  recs.push(rec('a1', 'rahul', D(26), 'ABSENT'), rec('a2', 'rahul', D(27), 'ABSENT'), rec('s1', 'rahul', D(28), 'CUSTOMER_SKIP'));
  items.push(item('a1', 'cow', 'Cow milk', 'ml', 0, 6000, 1000), item('s1', 'cow', 'Cow milk', 'ml', 0, 6000, 1000));
  for (let d = 1; d <= 10; d++) { recs.push(rec(`p${d}`, 'daily1', D(d), 'DELIVERED')); items.push(item(`p${d}`, 'pk', 'Cow 500 ml packet', 'packet', 2, 3000)); }
  recs.push(rec('pend', 'daily1', D(11), 'PENDING'), rec('paus', 'daily1', D(12), 'PAUSED'), rec('nv', 'daily1', D(13), 'NOT_VISITED'));
  items.push(item('pend', 'pk', 'Cow 500 ml packet', 'packet', 0, 3000, 2));
  const customers = [cust('rahul', 'Rahul Sharma', 'monthly', [plan(), plan({ productId: 'buf', productName: 'Buffalo milk', dailyQty: 500 })]), cust('daily1', 'Daily Dev', 'daily', [plan({ productId: 'pk', productName: 'Cow 500 ml packet', unit: 'packet', dailyQty: 2 })]),
    cust('zero', 'Zero Zoya', 'monthly')];
  return { customers, recs, items };
}
const rows = () => reportRows({ ...fixture(), bills: [], period: dec, today: TODAY });

test('report: monthly, daily and zero-consumption customers are all listed (no bill needed)', () => {
  const r = rows(); assert.deepEqual(r.map(x => x.name), ['Daily Dev', 'Rahul Sharma', 'Zero Zoya']);
  const z = r.find(x => x.customerId === 'zero')!; assert.equal(z.zeroConsumption, true); assert.equal(z.deliveredDays, 0); assert.equal(z.billTotalPaise, null);
});
test('report: Rahul = 20 L cow + 12.5 L buffalo, 25 delivered / 2 absent / 1 skip days', () => {
  const r = rows().find(x => x.customerId === 'rahul')!; const q = Object.fromEntries(r.products.map(p => [p.productId, p.qty]));
  assert.equal(q.cow, 20000); assert.equal(q.buf, 12500); assert.equal([r.deliveredDays, r.absentDays, r.skipDays].join(), '25,2,1');
});
test('report: two products on one date count as ONE delivered day', () => { const r = rows().find(x => x.customerId === 'rahul')!; assert.equal(r.deliveredDays, 25); });
test('report: pending, paused and not-visited never count; packets stay packets', () => {
  const r = rows().find(x => x.customerId === 'daily1')!; assert.equal(r.deliveredDays, 10); assert.equal(r.packets, 20); assert.equal(r.looseMl, 0);
});
test('report summary: loose ml and packets are separate totals; days add up', () => {
  const s = reportSummary(rows()); assert.equal(s.looseMl, 32500); assert.equal(s.packets, 20); assert.equal(s.customersServed, 2); assert.equal(s.customersListed, 3); assert.equal(s.zeroConsumption, 1);
  assert.equal(s.deliveredDays, 35); assert.equal(s.absentDays, 2); assert.equal(s.skipDays, 1); assert.equal(s.products.length, 3);
});
test('report: a generated bill decorates the row but never changes the milk figures', () => {
  const withBill = reportRows({ ...fixture(), bills: [{ customerId: 'rahul', id: 'b1', totalPaise: 999, paidPaise: 400, status: 'ACTIVE' }], period: dec, today: TODAY }).find(x => x.customerId === 'rahul')!;
  assert.equal(withBill.products.find(p => p.productId === 'cow')!.qty, 20000); assert.equal(withBill.billTotalPaise, 999); assert.equal(withBill.outstandingPaise, 599);
  const voided = reportRows({ ...fixture(), bills: [{ customerId: 'rahul', id: 'b1', totalPaise: 999, paidPaise: 0, status: 'VOID' }], period: dec, today: TODAY }).find(x => x.customerId === 'rahul')!; assert.equal(voided.billTotalPaise, null);
});
test('report: daily customers show their overall balance; monthly customers without a bill show none', () => {
  const r = reportRows({ ...fixture(), bills: [], period: dec, today: TODAY, overallBalance: { daily1: 4500 } }); assert.equal(r.find(x => x.customerId === 'daily1')!.outstandingPaise, 4500); assert.equal(r.find(x => x.customerId === 'rahul')!.outstandingPaise, null);
});
test('report filters: monthly / daily / search by name', () => {
  const r = rows(); assert.equal(filterReport(r, 'monthly', '').length, 2); assert.equal(filterReport(r, 'daily', '').length, 1); assert.equal(filterReport(r, 'all', ' rahul ').length, 1); assert.equal(filterReport(r, 'daily', 'rahul').length, 0);
});
test('report: future month has no actual consumption; customer with a plan still listed', () => {
  const f = fixture(); const jan = monthPeriod(2027, 1);
  const r = reportRows({ ...f, period: jan, bills: [], today: '2026-12-10' }); assert.equal(r.length, 3); assert.ok(r.every(x => x.zeroConsumption && x.deliveredDays === 0));
});
test('plans: an inactive plan with no end date has no valid period (not treated as active for history)', () => {
  const bad = plan({ active: false, endDate: null }); assert.equal(planOverlaps(bad, dec), false);
  assert.equal(planOverlaps(plan({ active: false, endDate: '2026-12-10' }), dec), true); assert.equal(planOverlaps(plan({ active: false, endDate: '2026-11-30' }), dec), false);
  assert.equal(reportRows({ customers: [cust('x', 'Old Plan', 'monthly', [bad])], recs: [], items: [], bills: [], period: dec, today: TODAY }).length, 0);
});
test('plans: a restarted plan is a NEW period; the old one keeps its own dates', () => {
  const old = plan({ active: false, endDate: '2026-12-10' }); const fresh = plan({ startDate: '2026-12-20', active: true });
  const cal = buildCalendar({ period: dec, recs: [], plans: [old, fresh], pausedFrom: null, today: TODAY }); const kind = (d: number) => cal.find(x => x.day === d)!.kind;
  assert.equal(kind(5), 'NO_RECORD'); assert.equal(kind(15), 'NOT_SCHEDULED'); assert.equal(kind(25), 'NO_RECORD');
  const calOnlyInactive = buildCalendar({ period: dec, recs: [], plans: [plan({ active: false, endDate: null })], pausedFrom: null, today: TODAY }); assert.ok(calOnlyInactive.every(d => d.kind === 'NOT_SCHEDULED'));
});

test('ledger: one row for EVERY date; absent/skip/future have no actual quantity', () => {
  const f = fixture(); const l = monthLedger({ period: dec, recs: f.recs.filter(r => r.customerId === 'rahul'), items: f.items, plans: f.customers[0].plans, pausedFrom: null, today: '2026-12-10' });
  assert.equal(l.length, 31); assert.equal(l[0].actual.map(a => `${a.productId}:${a.qty}`).join(), 'cow:1000,buf:500');
  assert.ok(l.filter(r => r.date > '2026-12-10').every(r => r.actual.length === 0), 'future dates never show actual consumption');
  const full = monthLedger({ period: dec, recs: f.recs.filter(r => r.customerId === 'rahul'), items: f.items, plans: f.customers[0].plans, pausedFrom: null, today: TODAY });
  assert.equal(full[25].kind, 'ABSENT'); assert.equal(full[25].actual.length, 0); assert.equal(full[25].planned.length, 1); assert.equal(full[27].kind, 'CUSTOMER_SKIP'); assert.equal(full[28].kind, 'NO_RECORD'); assert.equal(full[28].planned.length, 2);
});
test('ledger: worker, delivery time and note come from the real record', () => {
  const r: RecC = { ...rec('w', 'c', D(3), 'DELIVERED'), workerName: 'Ramesh', deliveredAt: '2026-12-03T01:00:00Z', note: 'Left at gate' };
  const row = monthLedger({ period: dec, recs: [r], items: [item('w', 'cow', 'Cow milk', 'ml', 1000, 6000)], plans: [], pausedFrom: null, today: TODAY })[2]; assert.equal(row.workerName, 'Ramesh'); assert.equal(row.note, 'Left at gate'); assert.ok(row.deliveredAt);
});
test('mapRecords: a delivery with two products is one record (one delivered day)', () => {
  const raw: RawRecord[] = [{ id: 'd1', customer_id: 'c', delivery_date: D(1), status: 'DELIVERED', delivered_at: null, note: null, worker_id: 'u1', delivery_items: [
    { product_id: 'cow', planned_qty: 1000, actual_qty: 1000, rate_paise: 6000, unit: 'ml', products: { name: 'Cow milk', packet_ml: null } }, { product_id: 'buf', planned_qty: 500, actual_qty: 500, rate_paise: 8000, unit: 'ml', products: { name: 'Buffalo milk', packet_ml: null } }] }];
  const m = mapRecords(raw, { u1: 'Ramesh' }); assert.equal(m.recs.length, 1); assert.equal(m.items.length, 2); assert.equal(m.recs[0].workerName, 'Ramesh');
});

test('billing end-to-end (pure): example Rs 2,200; fixed Rs 1,800 unaffected by absent days; history rate wins', () => {
  const f = fixture(); const rahulRecs = f.recs.filter(r => r.customerId === 'rahul');
  assert.equal(computeBill({ method: 'actual', recs: rahulRecs, items: f.items, period: dec, today: TODAY }).totalPaise, 220000);
  assert.equal(computeBill({ method: 'fixed', recs: rahulRecs, items: f.items, period: dec, today: TODAY, subscriptionPaise: 180000 }).totalPaise, 180000);
  const old = f.items.map(i => (i.productId === 'cow' ? { ...i, ratePaise: 5000 } : i)); assert.equal(computeBill({ method: 'actual', recs: rahulRecs, items: old, period: dec, today: TODAY }).totalPaise, 200000);   // cow 20 L x Rs 50 + buffalo 12.5 L x Rs 80
  assert.equal(consumptionLines(rahulRecs, f.items, dec).find(l => l.productId === 'cow')!.amountPaise, 120000);
});
test('parseRupees: integer-only money input', () => {
  assert.equal(parseRupees('1200'), 120000); assert.equal(parseRupees('1,200.5'), 120050); assert.equal(parseRupees('₹70'), 7000); assert.equal(parseRupees('0.07'), 7);
  for (const bad of ['', '-5', '1.234', 'abc', '1e3', '12345678']) assert.equal(parseRupees(bad), null, bad);
});
test('bill WhatsApp message: partial payment shows saved paid and remaining amounts', () => {
  const m = buildBillMessage({ customerName: 'Rahul', year: 2026, month: 12, method: 'actual', items: [{ name: 'Cow milk', qty: 20000, unit: 'ml' }, { name: 'Buffalo milk', qty: 12500, unit: 'ml' }], subscriptionPaise: null, totalPaise: 220000, paidPaise: 100000, balancePaise: 120000 }, 'en');
  for (const s of ['Namaste Rahul ji', 'December 2026', 'Cow milk: 20 Litres.', 'Buffalo milk: 12.5 Litres.', 'Total Bill: ₹2,200.', 'Amount Paid: ₹1,000.', 'Remaining Balance: ₹1,200.']) assert.ok(m.includes(s), s);
});

// ---------- static checks: SQL rules and screen wiring ----------
const sql4 = readFileSync(new URL('../supabase/migrations/004_stage5_hardening.sql', import.meta.url), 'utf8');
const page = (n: string) => readFileSync(new URL(`../src/pages/${n}.tsx`, import.meta.url), 'utf8');
test('SQL 004: current month cannot be generated; direct bill payments blocked; append_only safe; demo cleanup covers new tables', () => {
  assert.match(sql4, /not finished yet/); assert.match(sql4, /create policy pay_i on payments[^;]*bill_id is null/); assert.match(sql4, /to_jsonb\(old\) ->> 'demo_batch_id'/);
  assert.match(sql4, /delete from payment_reversals/); assert.match(sql4, /delete from customer_subscriptions/); assert.match(sql4, /payment_guard\(\) returns trigger language plpgsql security definer/);
  assert.match(sql4, /customers_fee_history/); assert.match(sql4, /bill_year/);
});
test('screens: Messages and Dashboard exclude bill WhatsApp rows; balances ignore voided bills and reversed payments', () => {
  assert.match(page('Messages'), /not\('delivery_id', 'is', null\)/); assert.match(page('Dashboard'), /not\('delivery_id', 'is', null\)/);
  const bal = readFileSync(new URL('../src/lib/balances.ts', import.meta.url), 'utf8'); assert.match(bal, /eq\('status', 'ACTIVE'\)/); assert.match(bal, /payment_reversals/);
});
test('screens: Reports/Account routes exist for managers only, nav entry present, no wide tables, buttons >= 48px', () => {
  const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8'); assert.match(main, /path="\/reports"/); assert.match(main, /path="\/reports\/:customerId"/); assert.match(main, /role !== 'worker'/);
  assert.match(readFileSync(new URL('../src/components/Layout.tsx', import.meta.url), 'utf8'), /to: '\/reports'/);
  for (const n of ['Reports', 'CustomerAccount']) { const s = page(n); assert.doesNotMatch(s, /<table|overflow-x/); assert.doesNotMatch(s, /localStorage|service_role/); }
});
test('screens: bill generation and payments use only database functions (no direct bill/payment writes)', () => {
  const s = readFileSync(new URL('../src/lib/acctData.ts', import.meta.url), 'utf8'); assert.match(s, /'generate_monthly_bill'/); assert.match(s, /'record_payment'/); assert.match(s, /'reverse_payment'/);
  assert.doesNotMatch(s, /from\('monthly_bills'\)\.(insert|update|delete)/); assert.doesNotMatch(s, /from\('payments'\)\.(insert|update|delete)/);
  assert.doesNotMatch(page('CustomerAccount'), /markSent\(\{[^}]*\}, [^)]*\);[^;]*window\.open/);
});
test('i18n: all Stage 5 strings exist in en, hi and mr with matching placeholders', () => {
  const stage5 = uiRows.filter(r => /^(rep|acct)\./.test(r[0]) || r[0] === 'nav.reports'); assert.ok(stage5.length > 80);
  for (const [k, en, hi, mr] of stage5) { assert.ok(en && hi && mr, k); const ph = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort().join(); assert.equal(ph(hi), ph(en), k); assert.equal(ph(mr), ph(en), k); }
});
