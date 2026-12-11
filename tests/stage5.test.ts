import test from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import * as B from '../src/lib/billing.ts'; import type { Rec, Item } from '../src/lib/billing.ts';

const P = B.monthPeriod(2026, 12); const TODAY = '2026-12-31';
const COW = { productId: 'cow', productName: 'Cow Milk', unit: 'ml' as const }, BUF = { productId: 'buf', productName: 'Buffalo Milk', unit: 'ml' as const };
const PKT = { productId: 'pk', productName: 'Cow 500 ml packet', unit: 'packet' as const, packetMl: 500 };
const d = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;
const rec = (n: number, status: Rec['status']): Rec => ({ id: `r${n}`, date: d(n), status });
const it = (n: number, p: typeof COW | typeof PKT, qty: number, rate: number, planned = qty): Item => ({ deliveryId: `r${n}`, ...p, plannedQty: planned, actualQty: qty, ratePaise: rate });

// Rahul: cow 20 L (20 days x 1 L @ Rs60) + buffalo 12.5 L (25 x 500 ml @ Rs80 = 12.5 L)
function rahul() {
  const recs: Rec[] = [], items: Item[] = [];
  for (let n = 1; n <= 25; n++) { recs.push(rec(n, 'DELIVERED')); items.push(it(n, BUF, 500, 8000)); if (n <= 20) items.push(it(n, COW, 1000, 6000)); }
  return { recs, items };
}

test('1 actual-consumption billing: Rs 2,200 example', () => {
  const { recs, items } = rahul(); const c = B.computeBill({ method: 'actual', recs, items, period: P, today: TODAY });
  assert.equal(c.totalPaise, 220000); assert.deepEqual(c.lines.map(l => [l.productName, l.qty, l.amountPaise]), [['Buffalo Milk', 12500, 100000], ['Cow Milk', 20000, 120000]]);
});
test('2 fixed subscription charges the agreed fee, not reduced by absent/skip', () => {
  const recs = [rec(1, 'DELIVERED'), rec(2, 'ABSENT'), rec(3, 'CUSTOMER_SKIP')]; const items = [it(1, COW, 1000, 6000)];
  const c = B.computeBill({ method: 'fixed', recs, items, period: P, today: TODAY, subscriptionPaise: 180000 });
  assert.equal(c.totalPaise, 180000); assert.equal(c.subscriptionPaise, 180000); assert.equal(c.billedLines.length, 0); assert.equal(c.lines.length, 1); assert.equal(c.absentDays, 1); assert.equal(c.skipDays, 1);
  assert.throws(() => B.computeBill({ method: 'fixed', recs, items, period: P, today: TODAY, subscriptionPaise: null }), /subscription/);
});
test('3-6 absent, skip, paused, pending, not-visited never billed', () => {
  const recs = [rec(1, 'DELIVERED'), rec(2, 'ABSENT'), rec(3, 'CUSTOMER_SKIP'), rec(4, 'PAUSED'), rec(5, 'PENDING'), rec(6, 'NOT_VISITED')];
  const items = [1, 2, 3, 4, 5, 6].map(n => it(n, COW, 1000, 6000));
  const c = B.computeBill({ method: 'actual', recs, items, period: P, today: TODAY }); assert.equal(c.totalPaise, 6000); assert.equal(c.lines[0].qty, 1000);
  assert.equal(c.deliveredDays, 1); assert.equal(c.pendingDays, 1);
});
test('7 multi-product + 8 loose conversion + 9 packets', () => {
  const recs = [rec(1, 'DELIVERED'), rec(2, 'DELIVERED')]; const items = [it(1, COW, 750, 6000), it(1, PKT, 2, 3000), it(2, COW, 750, 6000), it(2, BUF, 250, 8000)];
  const c = B.computeBill({ method: 'actual', recs, items, period: P, today: TODAY });
  assert.equal(c.lines.find(l => l.productId === 'cow')!.amountPaise, 9000);   // 1500 ml x 60/L
  assert.equal(c.lines.find(l => l.productId === 'buf')!.amountPaise, 2000);
  assert.equal(c.lines.find(l => l.productId === 'pk')!.amountPaise, 6000); assert.equal(c.lines.find(l => l.productId === 'pk')!.packetMl, 500);
  assert.equal(c.totalPaise, 17000); const s = B.consumptionSummary(c.lines); assert.equal(s.looseMl, 1750); assert.equal(s.packets, 2);   // never combined
});
test('amountFor rounds half-up once, integers only', () => {
  assert.equal(B.amountFor(1, 6000, 'ml'), 6); assert.equal(B.amountFor(1500, 1, 'ml'), 2); assert.equal(B.amountFor(1499, 1, 'ml'), 1); assert.throws(() => B.amountFor(1.5, 100, 'ml')); assert.throws(() => B.amountFor(1, -1, 'packet'));
});
test('10 unique delivered-day counting: two products on one day = one day', () => {
  const recs = [rec(1, 'DELIVERED')]; const items = [it(1, COW, 1000, 6000), it(1, BUF, 500, 8000)];
  assert.equal(B.dayCounts(recs, P, TODAY).delivered, 1); assert.equal(B.computeBill({ method: 'actual', recs, items, period: P, today: TODAY }).deliveredDays, 1);
});
test('15 historical rate snapshots: old rate kept as a separate line, today\'s price ignored', () => {
  const recs = [rec(1, 'DELIVERED'), rec(2, 'DELIVERED')]; const items = [it(1, COW, 1000, 6000), it(2, COW, 1000, 7000)];
  const c = B.computeBill({ method: 'actual', recs, items, period: P, today: TODAY }); assert.deepEqual(c.lines.map(l => [l.ratePaise, l.amountPaise]), [[6000, 6000], [7000, 7000]]); assert.equal(c.totalPaise, 13000);
});
test('records outside the month are ignored', () => {
  const recs: Rec[] = [{ id: 'x', date: '2026-11-30', status: 'DELIVERED' }, { id: 'y', date: '2027-01-01', status: 'DELIVERED' }, rec(1, 'DELIVERED')];
  const items: Item[] = [{ ...it(1, COW, 1000, 6000), deliveryId: 'x' }, { ...it(1, COW, 1000, 6000), deliveryId: 'y' }, it(1, COW, 1000, 6000)];
  assert.equal(B.computeBill({ method: 'actual', recs, items, period: P, today: TODAY }).totalPaise, 6000);
});
test('16 subscription changes affect only later months', () => {
  const h = [{ amountPaise: 180000, effectiveFrom: '2026-01-01', active: true }, { amountPaise: 200000, effectiveFrom: '2027-01-01', active: true }];
  assert.equal(B.subscriptionFor(h, '2026-12-31', null), 180000); assert.equal(B.subscriptionFor(h, '2027-01-31', null), 200000);
  assert.equal(B.subscriptionFor([...h, { amountPaise: 200000, effectiveFrom: '2027-03-01', active: false }], '2027-03-31', null), null);
  assert.equal(B.subscriptionFor([], '2026-12-31', 150000), 150000); assert.equal(B.subscriptionFor(h, '2025-12-31', 150000), null);
});
test('11-13 partial payments, paid, outstanding', () => {
  let b = B.billBalance(220000, [{ id: '1', amountPaise: 100000 }]); assert.deepEqual([b.paidPaise, b.balancePaise, b.status], [100000, 120000, 'PARTIAL']);
  b = B.billBalance(220000, [{ id: '1', amountPaise: 100000 }, { id: '2', amountPaise: 70000 }]); assert.equal(b.balancePaise, 50000);
  b = B.billBalance(220000, [{ id: '1', amountPaise: 100000 }, { id: '2', amountPaise: 70000 }, { id: '3', amountPaise: 50000 }]); assert.deepEqual([b.balancePaise, b.status], [0, 'PAID']);
  assert.equal(B.billBalance(220000, []).status, 'UNPAID');
  b = B.billBalance(220000, [{ id: '1', amountPaise: 100000, reversed: true }]); assert.deepEqual([b.paidPaise, b.status], [0, 'UNPAID']);   // reversal restores the balance
});
test('payment validation: no zero, negative, fractional or excess', () => {
  for (const bad of [0, -5, 1.5, NaN]) assert.throws(() => B.validatePayment(bad, 1000)); assert.throws(() => B.validatePayment(1001, 1000), /more than/); assert.equal(B.validatePayment(1000, 1000), 1000);
});
test('18 payment idempotency: same key never creates a second payment', () => {
  const saved = new Map(); const a = B.submitOnce(saved, 'k1', 50000, 120000); const b = B.submitOnce(saved, 'k1', 50000, 70000);
  assert.equal(a.duplicate, false); assert.equal(b.duplicate, true); assert.equal(saved.size, 1); assert.equal(b.payment.id, a.payment.id); assert.throws(() => B.submitOnce(saved, ' ', 1, 1));
});
test('customer ledger: totals and previous unpaid, void bills ignored', () => {
  const l = B.customerLedger([{ month: '2026-10-01', totalPaise: 100000, paidPaise: 40000, status: 'ACTIVE' }, { month: '2026-11-01', totalPaise: 90000, paidPaise: 90000, status: 'ACTIVE' },
    { month: '2026-12-01', totalPaise: 220000, paidPaise: 100000, status: 'ACTIVE' }, { month: '2026-12-01', totalPaise: 5000, paidPaise: 0, status: 'VOID' }], '2026-12-01');
  assert.deepEqual(l, { billed: 410000, paid: 230000, outstanding: 180000, previousUnpaid: 60000 });
});
test('19 calendar accuracy: statuses, paused, not scheduled, no fake records', () => {
  const recs = [rec(1, 'DELIVERED'), rec(2, 'ABSENT'), rec(3, 'CUSTOMER_SKIP'), rec(4, 'PAUSED'), rec(5, 'PENDING'), rec(6, 'NOT_VISITED')];
  const plans = [{ productId: 'cow', startDate: '2026-12-02', endDate: null, active: true }];
  const cal = B.buildCalendar({ period: P, recs, plans, pausedFrom: '2026-12-20', today: '2026-12-15' });
  assert.equal(cal.length, 31); const k = (n: number) => cal[n - 1];
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => k(n).tone), ['green', 'yellow', 'blue', 'grey', 'neutral', 'neutral']);
  assert.equal(k(7).kind, 'NO_RECORD'); assert.equal(k(15).kind, 'NO_RECORD'); assert.equal(k(16).kind, 'UPCOMING'); assert.equal(k(20).kind, 'PAUSED'); assert.equal(k(20).scheduled, false);
  assert.equal(B.calendarSummary(cal, '2026-12-15').delivered, 1); assert.equal(recs.length, 6);   // input untouched, nothing invented
  const early = B.buildCalendar({ period: P, recs: [], plans, pausedFrom: null, today: TODAY }); assert.equal(early[0].kind, 'NOT_SCHEDULED'); assert.equal(early[0].scheduled, false);
  assert.equal(B.calendarSummary(early, TODAY).delivered, 0); assert.equal(early.filter(x => x.scheduled).length, 30);
  assert.equal(B.weekdayMon0('2026-12-01'), 1);   // Tuesday
});
test('day detail: planned vs actual per product; absent has no actual', () => {
  const recs: Rec[] = [{ ...rec(1, 'DELIVERED'), workerName: 'Ravi', deliveredAt: '2026-12-01T01:00:00Z', note: 'ok' }, rec(2, 'ABSENT')]; const items = [it(1, COW, 1500, 6000, 1000), it(2, COW, 0, 6000, 1000)];
  const cal = B.buildCalendar({ period: P, recs, plans: [], pausedFrom: null, today: TODAY });
  const a = B.dayDetail(cal[0], recs[0], items); assert.equal(a.actualByProduct[0].qty, 1500); assert.equal(a.plannedByProduct[0].qty, 1000); assert.equal(a.workerName, 'Ravi');
  const b = B.dayDetail(cal[1], recs[1], items); assert.deepEqual(b.actualByProduct, []); assert.equal(b.plannedByProduct[0].qty, 1000);
});
test('accounts list: generated vs estimated, summary uses generated bills only', () => {
  const { recs, items } = rahul(); const base = { recs, items, period: P, today: TODAY };
  const r1 = B.accountRow({ customerId: 'a', name: 'Rahul', method: 'actual', ...base, bill: { id: 'b1', totalPaise: 220000, paidPaise: 100000, status: 'ACTIVE' } });
  const r2 = B.accountRow({ customerId: 'b', name: 'Amit', method: 'fixed', recs: [], items: [], period: P, today: TODAY, subscriptionPaise: 180000 });
  assert.deepEqual([r1.status, r1.outstandingPaise, r1.estimated, r1.ml, r1.deliveredDays], ['PARTIAL', 120000, false, 32500, 25]);
  assert.deepEqual([r2.status, r2.totalPaise, r2.estimated], ['NOT_GENERATED', 180000, true]);
  assert.deepEqual(B.accountsSummary([r1, r2]), { customers: 2, generated: 1, pending: 1, billed: 220000, collected: 100000, outstanding: 120000 });
  assert.equal(B.filterAccounts([r1, r2], 'ami', 'all').length, 1); assert.equal(B.filterAccounts([r1, r2], '', 'fixed')[0].name, 'Amit');
  const r3 = B.accountRow({ customerId: 'c', name: 'X', method: 'actual', ...base, bill: { id: 'b3', totalPaise: 1, paidPaise: 0, status: 'VOID' } }); assert.equal(r3.status, 'NOT_GENERATED');
});
test('period helpers', () => {
  assert.deepEqual(B.shiftMonth(2026, 12, 1), { year: 2027, month: 1 }); assert.deepEqual(B.shiftMonth(2026, 1, -1), { year: 2025, month: 12 });
  assert.equal(B.monthPeriod(2028, 2).days, 29); assert.equal(B.isFutureMonth(2027, 1, '2026-12-09'), true); assert.equal(B.isFutureMonth(2026, 12, '2026-12-09'), false); assert.throws(() => B.monthPeriod(2026, 13));
  assert.equal(B.monthLabel(2026, 12, 'en'), 'December 2026');
});
test('Indian currency formatting', () => {
  assert.equal(B.formatRupees(220000), '₹2,200'); assert.equal(B.formatRupees(12345678), '₹1,23,456.78'); assert.equal(B.formatRupees(5), '₹0.05'); assert.equal(B.formatRupees(0), '₹0');
});
const msgData = { customerName: 'Rahul', year: 2026, month: 12, method: 'actual' as const, items: [{ name: 'Cow Milk', qty: 20000, unit: 'ml' as const }, { name: 'Buffalo Milk', qty: 12500, unit: 'ml' as const }], subscriptionPaise: null, totalPaise: 220000, paidPaise: 100000, balancePaise: 120000 };
test('20 WhatsApp bill message: English matches the specification example', () => {
  assert.equal(B.buildBillMessage(msgData, 'en'), 'Namaste Rahul ji! 🙏\n\nYour milk bill for December 2026.\n\nCow Milk: 20 Litres.\nBuffalo Milk: 12.5 Litres.\n\nTotal Bill: ₹2,200.\nAmount Paid: ₹1,000.\nRemaining Balance: ₹1,200.\n\nThank you!');
});
test('20 WhatsApp bill message: Hindi and Marathi', () => {
  const hi = B.buildBillMessage(msgData, 'hi'), mr = B.buildBillMessage(msgData, 'mr');
  assert.match(hi, /^नमस्ते Rahul जी! 🙏/); assert.match(hi, /कुल बिल: ₹2,200\./); assert.match(hi, /बाकी राशि: ₹1,200\./); assert.match(hi, /12\.5 लीटर/); assert.match(hi, /धन्यवाद!$/);
  assert.match(mr, /^नमस्कार Rahul जी! 🙏/); assert.match(mr, /एकूण बिल: ₹2,200\./); assert.match(mr, /उर्वरित रक्कम: ₹1,200\./); assert.match(mr, /12\.5 लिटर/); assert.match(mr, /धन्यवाद!$/);
  assert.match(hi, /दिसंबर 2026|दिसम्बर 2026/); assert.match(mr, /डिसेंबर 2026/);
});
test('WhatsApp bill message: fixed subscription, packets, singular units', () => {
  const m = B.buildBillMessage({ ...msgData, method: 'fixed', subscriptionPaise: 180000, items: [{ name: 'Demo: Cow packet', qty: 1, unit: 'packet' }, { name: 'Cow Milk', qty: 1000, unit: 'ml' }], totalPaise: 180000, paidPaise: 0, balancePaise: 180000 }, 'en');
  assert.match(m, /Cow packet: 1 packet\./); assert.match(m, /Cow Milk: 1 Litre\./); assert.match(m, /Monthly subscription: ₹1,800\./); assert.match(m, /Remaining Balance: ₹1,800\./); assert.doesNotMatch(m, /Demo:/);
});

// ---------- SQL text checks (static: the migration has NOT been executed against a live database) ----------
const sql = readFileSync(new URL('../supabase/migrations/003_monthly_billing.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
const has = (re: RegExp) => assert.match(sql, re);
test('SQL 14/17 duplicate bill prevention: partial unique index, row lock, unique_violation backstop', () => {
  has(/create unique index monthly_bills_one_active on monthly_bills\(business_id, customer_id, bill_month\) where status = 'ACTIVE'/); has(/perform 1 from customers where id = p_customer for update/); has(/exception when unique_violation/); has(/already_exists/);
});
test('SQL bills frozen, deleted only for demo, void is the only change', () => {
  has(/create trigger t_mb_freeze before update or delete on monthly_bills/); has(/create trigger t_mbi_freeze before update or delete on monthly_bill_items/); has(/old\.status = 'ACTIVE' and new\.status = 'VOID'/);
  has(/drop policy if exists monthly_bills_i/); has(/drop policy if exists monthly_bill_items_u/); has(/old\.demo_batch_id is not null/);
});
test('SQL payments: append-only, guard, idempotency, reversals, no excess', () => {
  has(/create trigger t_py_append\s+before update or delete on payments/); has(/create trigger t_py_guard before insert on payments/); has(/Payment is more than the outstanding balance/);
  has(/select \* into b from monthly_bills where id = p_bill for update/); has(/idempotency_key = p_key/); has(/payment_id uuid not null unique references payments/); has(/p_amount_paise <= 0/);
});
test('SQL billing uses only DELIVERED actual quantity, frozen delivery rates, integer maths', () => {
  has(/r\.status = 'DELIVERED'/); has(/i\.actual_qty > 0/); has(/i\.rate_paise/); has(/\+ 500\) \/ 1000/); assert.doesNotMatch(sql, /\bfloat\b|\breal\b|double precision/i);
  has(/group by i\.product_id, p\.name, i\.unit, p\.packet_ml, i\.rate_paise/);
});
test('SQL RLS and privileges: new tables protected, internal function not callable, view uses security_invoker', () => {
  has(/alter table payment_reversals enable row level security/); has(/alter table customer_subscriptions enable row level security/); has(/security_invoker = true/);
  has(/revoke all on function _compute_bill\(uuid, date\) from public, anon, authenticated/); assert.doesNotMatch(sql, /disable row level security/i); assert.doesNotMatch(sql, /service_role/i);
});
test('SQL whatsapp_logs: nullable bill reference, exactly one target, delivery tracking untouched', () => {
  has(/alter table whatsapp_logs alter column delivery_id drop not null/); has(/add column bill_id uuid references monthly_bills\(id\)/); has(/check \(\(delivery_id is not null\) <> \(bill_id is not null\)\)/);
});
test('SQL demo compatibility: snapshot triggers fill new columns; no new NOT NULL column without a default', () => {
  has(/t_mb_snapshot before insert on monthly_bills/); has(/t_mbi_snapshot before insert on monthly_bill_items/);
  const adds = [...sql.matchAll(/add column\s+(\w+)\s+([^,;]*)/gi)].map(m => m[2]);
  for (const a of adds) if (/not null/i.test(a)) assert.match(a, /default/i, `column definition needs a default: ${a}`);
});
