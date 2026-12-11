// Stage 5 pure logic: monthly consumption, calendar, billing, payments, bill WhatsApp text.
// Quantities: integer ml (loose) / integer packets. Money: integer paise. No floating point in any money or quantity calculation.
// The same rules are enforced in SQL (003_monthly_billing.sql); the database is authoritative when a bill is generated.
import { eachDate } from './dashboard.ts';
import type { Lang, Status } from './logic.ts';

export type Unit = 'ml' | 'packet';
export type BillingMethod = 'actual' | 'fixed';
export interface Rec { id: string; date: string; status: Status; workerName?: string | null; deliveredAt?: string | null; note?: string | null }
export interface Item { deliveryId: string; productId: string; productName: string; unit: Unit; packetMl?: number | null; plannedQty: number; actualQty: number; ratePaise: number }
export interface Plan { productId: string; startDate: string; endDate: string | null; active: boolean }
export interface Period { year: number; month: number; start: string; end: string; days: number }

const int = (n: number, what: string) => { if (!Number.isInteger(n) || n < 0) throw new Error(`${what} must be a non-negative integer`); return n; };
const pad = (n: number) => String(n).padStart(2, '0');
export const cleanName = (n: string) => n.replace(/^Demo: /, '');

// ---------- periods ----------
export function monthPeriod(year: number, month: number): Period {
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) throw new Error('Invalid month');
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { year, month, start: `${year}-${pad(month)}-01`, end: `${year}-${pad(month)}-${pad(days)}`, days };
}
export const shiftMonth = (year: number, month: number, by: number) => { const i = year * 12 + (month - 1) + by; return { year: Math.floor(i / 12), month: (i % 12) + 1 }; };
export const periodOf = (date: string) => ({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) });
export const isFutureMonth = (year: number, month: number, today: string) => { const t = periodOf(today); return year * 12 + month > t.year * 12 + t.month; };
export const monthLabel = (year: number, month: number, lang: Lang = 'en') =>
  new Intl.DateTimeFormat(`${lang}-IN-u-nu-latn`, { timeZone: 'UTC', month: 'long', year: 'numeric' })   // Latin digits in every language, matching the rupee amounts
    .format(new Date(Date.UTC(year, month - 1, 1)));
const inPeriod = (d: string, p: Period) => d >= p.start && d <= p.end;
export const eachDateOf = (p: Period): string[] => eachDate(p.start, p.end);

// ---------- money ----------
/** Integer amount for a summed quantity: loose milk price is per litre and qty is ml, rounded half-up ONCE per product+rate group. Packets: qty x price. */
export function amountFor(qty: number, ratePaise: number, unit: Unit): number {
  int(qty, 'quantity'); int(ratePaise, 'rate');
  return unit === 'ml' ? Math.floor((qty * ratePaise + 500) / 1000) : qty * ratePaise;
}
/** Indian grouping, e.g. 220000 paise -> ₹2,200 ; 125050 -> ₹1,250.50. Display only. */
export function formatRupees(paise: number): string {
  const neg = paise < 0; const a = Math.abs(paise); const r = Math.trunc(a / 100), p = a % 100;
  const s = new Intl.NumberFormat('en-IN').format(r) + (p ? `.${pad(p)}` : '');
  return `${neg ? '-' : ''}₹${s}`;
}

// ---------- consumption ----------
export interface Line { productId: string; productName: string; unit: Unit; packetMl: number | null; qty: number; ratePaise: number; amountPaise: number }
const delivered = (recs: Rec[], p: Period) => recs.filter(r => r.status === 'DELIVERED' && inPeriod(r.date, p));
/** Only DELIVERED records with actual quantity. Grouped by product + the rate stored on the delivery (historical price), never today's price. */
export function consumptionLines(recs: Rec[], items: Item[], p: Period): Line[] {
  const ids = new Set(delivered(recs, p).map(r => r.id)); const by = new Map<string, Line>();
  for (const i of items) {
    if (!ids.has(i.deliveryId) || i.actualQty <= 0) continue;
    int(i.actualQty, 'quantity'); const k = `${i.productId}|${i.unit}|${i.ratePaise}`;
    const e = by.get(k) ?? { productId: i.productId, productName: cleanName(i.productName), unit: i.unit, packetMl: i.packetMl ?? null, qty: 0, ratePaise: i.ratePaise, amountPaise: 0 };
    e.qty += i.actualQty; by.set(k, e);
  }
  const out = [...by.values()]; out.forEach(l => { l.amountPaise = amountFor(l.qty, l.ratePaise, l.unit); });
  return out.sort((a, b) => a.productName.localeCompare(b.productName) || a.ratePaise - b.ratePaise);
}
export interface Consumption { perProduct: { productId: string; productName: string; unit: Unit; qty: number }[]; looseMl: number; packets: number }
/** Product-wise totals. Loose ml and packet counts are separate totals and are never added together. */
export function consumptionSummary(lines: Line[]): Consumption {
  const m = new Map<string, { productId: string; productName: string; unit: Unit; qty: number }>();
  for (const l of lines) { const k = `${l.productId}|${l.unit}`; const e = m.get(k) ?? { productId: l.productId, productName: l.productName, unit: l.unit, qty: 0 }; e.qty += l.qty; m.set(k, e); }
  const perProduct = [...m.values()].sort((a, b) => a.productName.localeCompare(b.productName));
  return { perProduct, looseMl: perProduct.filter(x => x.unit === 'ml').reduce((s, x) => s + x.qty, 0), packets: perProduct.filter(x => x.unit === 'packet').reduce((s, x) => s + x.qty, 0) };
}
/** Counts by status inside the month. A day with two products is ONE record, so it is one delivered day. Pending only counts up to today. */
export function dayCounts(recs: Rec[], p: Period, today: string) {
  const r = recs.filter(x => inPeriod(x.date, p)); const n = (s: Status) => r.filter(x => x.status === s).length;
  return { delivered: n('DELIVERED'), absent: n('ABSENT'), skips: n('CUSTOMER_SKIP'), paused: n('PAUSED'), notVisited: n('NOT_VISITED'), pending: r.filter(x => x.status === 'PENDING' && x.date <= today).length };
}

// ---------- subscription ----------
export interface SubRow { amountPaise: number; effectiveFrom: string; active: boolean; createdAt?: string }
/** Fee for a billing month. History wins when any rows exist (a newer inactive row ends it); no rows -> legacy customers.fixed_fee_paise. */
export function subscriptionFor(history: SubRow[], periodEnd: string, legacyFeePaise: number | null): number | null {
  if (history.length === 0) return legacyFeePaise && legacyFeePaise > 0 ? legacyFeePaise : null;
  const row = history.filter(h => h.effectiveFrom <= periodEnd)
    .sort((a, b) => (b.effectiveFrom.localeCompare(a.effectiveFrom)) || ((b.createdAt ?? '').localeCompare(a.createdAt ?? '')))[0];
  return row && row.active ? row.amountPaise : null;
}

// ---------- bill ----------
export interface BillCalc { method: BillingMethod; lines: Line[]; billedLines: Line[]; deliveredDays: number; absentDays: number; skipDays: number; pendingDays: number; subscriptionPaise: number | null; totalPaise: number }
/** Preview/bill figures. Actual: sum of product amounts. Fixed: the agreed fee, never reduced for absent/skip days; quantity lines are informational. */
export function computeBill(a: { method: BillingMethod; recs: Rec[]; items: Item[]; period: Period; today: string; subscriptionPaise?: number | null }): BillCalc {
  const lines = consumptionLines(a.recs, a.items, a.period); const c = dayCounts(a.recs, a.period, a.today);
  let total: number; let sub: number | null = null;
  if (a.method === 'actual') total = lines.reduce((s, l) => s + l.amountPaise, 0);
  else { if (!a.subscriptionPaise || a.subscriptionPaise <= 0) throw new Error('No monthly subscription amount is set for this month'); sub = int(a.subscriptionPaise, 'subscription'); total = sub; }
  return { method: a.method, lines, billedLines: a.method === 'actual' ? lines : [], deliveredDays: c.delivered, absentDays: c.absent, skipDays: c.skips, pendingDays: c.pending, subscriptionPaise: sub, totalPaise: total };
}
export const canGenerate = (calc: BillCalc) => calc.totalPaise > 0;

// ---------- calendar ----------
export type CalKind = Status | 'NOT_SCHEDULED' | 'NO_RECORD' | 'UPCOMING';
export type Tone = 'green' | 'yellow' | 'blue' | 'grey' | 'neutral';
export interface CalDay { date: string; day: number; weekday: number; kind: CalKind; scheduled: boolean; tone: Tone; recordId: string | null }
const TONE: Record<CalKind, Tone> = { DELIVERED: 'green', ABSENT: 'yellow', CUSTOMER_SKIP: 'blue', PAUSED: 'grey', NOT_SCHEDULED: 'grey', PENDING: 'neutral', NOT_VISITED: 'neutral', NO_RECORD: 'neutral', UPCOMING: 'neutral' };
export const weekdayMon0 = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;   // Monday = 0
/** One entry per date of the month. Never invents delivery records: a date without a record is shown from the plan and pause settings only. */
export function buildCalendar(a: { period: Period; recs: Rec[]; plans: Plan[]; pausedFrom: string | null; today: string }): CalDay[] {
  const byDate = new Map(a.recs.map(r => [r.date, r]));
  // A plan covers a date only inside its own effective period. An inactive plan with NO end date has no valid period, so it never schedules history.
  const planned = (d: string) => a.plans.some(p => p.startDate <= d && (p.endDate === null ? p.active : d <= p.endDate));
  return eachDate(a.period.start, a.period.end).map(date => {
    const r = byDate.get(date); let kind: CalKind; let scheduled: boolean;
    if (r) { kind = r.status; scheduled = r.status !== 'PAUSED'; }
    else if (a.pausedFrom && date >= a.pausedFrom) { kind = 'PAUSED'; scheduled = false; }
    else if (planned(date)) { kind = date > a.today ? 'UPCOMING' : 'NO_RECORD'; scheduled = true; }
    else { kind = 'NOT_SCHEDULED'; scheduled = false; }
    return { date, day: Number(date.slice(8, 10)), weekday: weekdayMon0(date), kind, scheduled, tone: TONE[kind], recordId: r?.id ?? null };
  });
}
export function calendarSummary(days: CalDay[], today: string) {
  const n = (k: CalKind) => days.filter(d => d.kind === k && d.date <= today).length;
  return { scheduled: days.filter(d => d.scheduled).length, delivered: n('DELIVERED'), absent: n('ABSENT'), skips: n('CUSTOMER_SKIP'), pending: days.filter(d => d.kind === 'PENDING' && d.date <= today).length };
}
export interface DayDetail { date: string; kind: CalKind; plannedByProduct: { productName: string; unit: Unit; qty: number }[]; actualByProduct: { productName: string; unit: Unit; qty: number }[]; workerName: string | null; deliveredAt: string | null; note: string | null }
/** Planned and actual are listed per product; actual is 0 unless the record is DELIVERED. */
export function dayDetail(day: CalDay, rec: Rec | undefined, items: Item[]): DayDetail {
  const its = rec ? items.filter(i => i.deliveryId === rec.id) : [];
  const map = (f: (i: Item) => number) => its.map(i => ({ productName: cleanName(i.productName), unit: i.unit, qty: f(i) })).filter(x => x.qty > 0);
  return { date: day.date, kind: day.kind, plannedByProduct: map(i => i.plannedQty), actualByProduct: rec?.status === 'DELIVERED' ? map(i => i.actualQty) : [],
    workerName: rec?.workerName ?? null, deliveredAt: rec?.deliveredAt ?? null, note: rec?.note ?? null };
}

// ---------- payments ----------
export type PayStatus = 'NOT_GENERATED' | 'UNPAID' | 'PARTIAL' | 'PAID' | 'VOID';
export interface Pay { id: string; amountPaise: number; reversed?: boolean }
export function billBalance(totalPaise: number, payments: Pay[]) {
  int(totalPaise, 'total'); const paid = payments.filter(p => !p.reversed).reduce((s, p) => s + int(p.amountPaise, 'payment'), 0);
  return { paidPaise: paid, balancePaise: totalPaise - paid, status: payStatus(totalPaise, paid) };
}
export const payStatus = (total: number, paid: number): 'UNPAID' | 'PARTIAL' | 'PAID' => (paid <= 0 ? 'UNPAID' : paid >= total ? 'PAID' : 'PARTIAL');
/** Throws for zero/negative/fractional amounts and for amounts above the outstanding balance (no customer-credit mechanism exists). */
export function validatePayment(amountPaise: number, balancePaise: number): number {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new Error('Payment must be more than zero');
  if (amountPaise > balancePaise) throw new Error('Payment is more than the outstanding balance');
  return amountPaise;
}
/** Idempotent submit: the same key never creates a second payment (mirrors record_payment + unique(business_id, idempotency_key)). */
export function submitOnce(saved: Map<string, Pay>, key: string, amountPaise: number, balancePaise: number): { payment: Pay; duplicate: boolean } {
  if (!key.trim()) throw new Error('A request key is required');
  const old = saved.get(key); if (old) return { payment: old, duplicate: true };
  validatePayment(amountPaise, balancePaise); const p = { id: `p${saved.size + 1}`, amountPaise }; saved.set(key, p); return { payment: p, duplicate: false };
}
export interface BillSummary { month: string; totalPaise: number; paidPaise: number; status: string }
/** Customer ledger across bills: totals plus the unpaid balance carried from months BEFORE the selected one. */
export function customerLedger(bills: BillSummary[], selectedMonth: string) {
  const live = bills.filter(b => b.status !== 'VOID'); const bal = (b: BillSummary) => b.totalPaise - b.paidPaise;
  return { billed: live.reduce((s, b) => s + b.totalPaise, 0), paid: live.reduce((s, b) => s + b.paidPaise, 0), outstanding: live.reduce((s, b) => s + bal(b), 0),
    previousUnpaid: live.filter(b => b.month < selectedMonth).reduce((s, b) => s + bal(b), 0) };
}

// ---------- Monthly Accounts list ----------
export interface AccountRow { customerId: string; name: string; method: BillingMethod; deliveredDays: number; ml: number; packets: number; totalPaise: number; estimated: boolean; paidPaise: number; outstandingPaise: number; status: PayStatus; billId: string | null }
export function accountRow(a: { customerId: string; name: string; method: BillingMethod; recs: Rec[]; items: Item[]; period: Period; today: string; subscriptionPaise?: number | null;
  bill?: { id: string; totalPaise: number; paidPaise: number; status: 'ACTIVE' | 'VOID' } | null }): AccountRow {
  const lines = consumptionLines(a.recs, a.items, a.period); const cs = consumptionSummary(lines); const days = dayCounts(a.recs, a.period, a.today).delivered;
  const base = { customerId: a.customerId, name: a.name, method: a.method, deliveredDays: days, ml: cs.looseMl, packets: cs.packets };
  if (a.bill && a.bill.status === 'ACTIVE') return { ...base, totalPaise: a.bill.totalPaise, estimated: false, paidPaise: a.bill.paidPaise, outstandingPaise: a.bill.totalPaise - a.bill.paidPaise, status: payStatus(a.bill.totalPaise, a.bill.paidPaise), billId: a.bill.id };
  const est = a.method === 'actual' ? lines.reduce((s, l) => s + l.amountPaise, 0) : (a.subscriptionPaise ?? 0);
  return { ...base, totalPaise: est, estimated: true, paidPaise: 0, outstandingPaise: 0, status: 'NOT_GENERATED', billId: null };
}
/** Totals come from generated bills only; estimates are never added to "billed" or "outstanding". */
export function accountsSummary(rows: AccountRow[]) {
  const gen = rows.filter(r => r.status !== 'NOT_GENERATED');
  return { customers: rows.length, generated: gen.length, pending: rows.length - gen.length, billed: gen.reduce((s, r) => s + r.totalPaise, 0), collected: gen.reduce((s, r) => s + r.paidPaise, 0), outstanding: gen.reduce((s, r) => s + r.outstandingPaise, 0) };
}
export function filterAccounts(rows: AccountRow[], q: string, method: BillingMethod | 'all'): AccountRow[] {
  const s = q.trim().toLowerCase(); return rows.filter(r => (method === 'all' || r.method === method) && (!s || r.name.toLowerCase().includes(s)));
}

// ---------- WhatsApp monthly bill message (all numbers come from the saved bill + payment records) ----------
export interface BillMsgData { customerName: string; year: number; month: number; method: BillingMethod; items: { name: string; qty: number; unit: Unit }[]; subscriptionPaise: number | null; totalPaise: number; paidPaise: number; balancePaise: number }
const U = {
  en: { l: ['Litre', 'Litres'], p: ['packet', 'packets'] }, hi: { l: ['लीटर', 'लीटर'], p: ['पैकेट', 'पैकेट'] }, mr: { l: ['लिटर', 'लिटर'], p: ['पॅकेट', 'पॅकेट'] } } as const;
export function billQty(qty: number, unit: Unit, lang: Lang): string {
  if (unit === 'packet') return `${qty} ${U[lang].p[qty === 1 ? 0 : 1]}`;
  const l = qty / 1000; const txt = Number.isInteger(l) ? String(l) : String(parseFloat(l.toFixed(3)));
  return `${txt} ${U[lang].l[l === 1 ? 0 : 1]}`;
}
const W = {
  en: { hi: (n: string) => `Namaste ${n} ji! 🙏`, intro: (m: string) => `Your milk bill for ${m}.`, sub: 'Monthly subscription', total: 'Total Bill', paid: 'Amount Paid', rem: 'Remaining Balance', bye: 'Thank you!' },
  hi: { hi: (n: string) => `नमस्ते ${n} जी! 🙏`, intro: (m: string) => `${m} का आपका दूध का बिल।`, sub: 'मासिक सदस्यता', total: 'कुल बिल', paid: 'चुकाई गई राशि', rem: 'बाकी राशि', bye: 'धन्यवाद!' },
  mr: { hi: (n: string) => `नमस्कार ${n} जी! 🙏`, intro: (m: string) => `${m} चे तुमचे दुधाचे बिल.`, sub: 'मासिक सदस्यता', total: 'एकूण बिल', paid: 'भरलेली रक्कम', rem: 'उर्वरित रक्कम', bye: 'धन्यवाद!' },
} as const;
export function buildBillMessage(d: BillMsgData, lang: Lang): string {
  const w = W[lang]; const qtyLines = d.items.filter(i => i.qty > 0).map(i => `${cleanName(i.name)}: ${billQty(i.qty, i.unit, lang)}.`);
  const money = [d.method === 'fixed' && d.subscriptionPaise != null ? `${w.sub}: ${formatRupees(d.subscriptionPaise)}.` : null,
    `${w.total}: ${formatRupees(d.totalPaise)}.`, `${w.paid}: ${formatRupees(d.paidPaise)}.`, `${w.rem}: ${formatRupees(d.balancePaise)}.`].filter((x): x is string => !!x);
  return [w.hi(d.customerName), w.intro(monthLabel(d.year, d.month, lang)), ...(qtyLines.length ? [qtyLines.join('\n')] : []), money.join('\n'), w.bye].join('\n\n');
}

// ---------- input parsing ----------
/** "1200", "1,200.50", "₹70" -> integer paise with NO floating point. Returns null for anything that is not a plain amount with at most 2 decimals. */
export function parseRupees(text: string): number | null {
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text.replace(/[₹,\s]/g, '')); if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
}
