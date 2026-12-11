// Pure dashboard calculations. Quantities: integer ml (loose) / integer packets. Money: integer paise.
// Loose milk and packets are NEVER added together: every total is split by unit.
import { aggregateStock, lineAmount, type Status } from './logic.ts';

export type Unit = 'ml' | 'packet';
export interface CustomerRow { id: string; billing_cycle: 'daily' | 'monthly'; active: boolean }
export interface ProductRow { id: string; name: string; unit: Unit }
export interface RecordRow { id: string; customer_id: string; delivery_date: string; status: Status }
export interface ItemRow { product_id: string; customer_id: string; delivery_date: string; status: Status; planned_qty: number; actual_qty: number; rate_paise: number; unit: Unit }
export interface StockRow { entry_date: string; product_id: string; opening_qty: number; loaded_qty: number; wastage_qty: number; approved_negative: boolean }
export interface PaymentRow { customer_id: string; amount_paise: number; paid_on: string }
export interface BillRow { customer_id: string; total_paise: number }
export interface WaRow { status: 'PENDING' | 'OPENED' | 'SENT' }

// ---- dates (YYYY-MM-DD strings; "today" must come from the Asia/Kolkata calendar, never the browser's zone) ----
export function addDays(d: string, n: number): string {
  const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10);
}
export function eachDate(from: string, to: string): string[] {
  const out: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out;
}
export type Preset = 'today' | '7d' | '30d' | 'month' | 'custom';
export function dateRange(preset: Preset, today: string, custom?: { from: string; to: string }): { from: string; to: string } {
  switch (preset) {
    case 'today': return { from: today, to: today };
    case '7d': return { from: addDays(today, -6), to: today };
    case '30d': return { from: addDays(today, -29), to: today };
    case 'month': return { from: `${today.slice(0, 8)}01`, to: today };
    case 'custom':
      if (!custom || !/^\d{4}-\d{2}-\d{2}$/.test(custom.from) || !/^\d{4}-\d{2}-\d{2}$/.test(custom.to)) throw new Error('Choose both dates');
      if (custom.from > custom.to) throw new Error('Start date is after end date');
      return custom;
  }
}
export const inRange = (d: string, r: { from: string; to: string }) => d >= r.from && d <= r.to;

// ---- counts ----
export function customerTotals(cs: CustomerRow[]) {
  const a = cs.filter(c => c.active);
  return { active: a.length, monthly: a.filter(c => c.billing_cycle === 'monthly').length, daily: a.filter(c => c.billing_cycle === 'daily').length };
}
export function deliveryStats(recs: Pick<RecordRow, 'status'>[]) {
  const n = (s: Status) => recs.filter(r => r.status === s).length;
  const total = recs.length, paused = n('PAUSED'), scheduled = total - paused, delivered = n('DELIVERED');
  return { total, scheduled, delivered, pending: n('PENDING'), absent: n('ABSENT'), skipped: n('CUSTOMER_SKIP'), notVisited: n('NOT_VISITED'), paused,
    completionPct: scheduled > 0 ? Math.round(delivered / scheduled * 100) : 0 };
}
export const pendingWhatsApp = (logs: WaRow[]) => logs.filter(l => l.status !== 'SENT').length;
export const collections = (ps: PaymentRow[], date: string) => ps.filter(p => p.paid_on === date).reduce((s, p) => s + p.amount_paise, 0);

// ---- stock (delegates to aggregateStock/computeStock: one calculation system) ----
export interface UnitTotals { available: number; loaded: number; delivered: number; wastage: number; remaining: number; warnings: number }
const zero = (): UnitTotals => ({ available: 0, loaded: 0, delivered: 0, wastage: 0, remaining: 0, warnings: 0 });
export function stockSummary(products: ProductRow[], entries: StockRow[], items: ItemRow[]) {
  const out = { ml: zero(), packet: zero() };
  for (const p of products) {
    const es = entries.filter(e => e.product_id === p.id), its = items.filter(i => i.product_id === p.id);
    if (!es.length && !its.length) continue;
    const r = aggregateStock(es.map(e => ({ opening: e.opening_qty, loaded: e.loaded_qty, wastage: e.wastage_qty, approvedNegative: e.approved_negative })),
      its.map(i => ({ status: i.status, actualQty: i.actual_qty })));
    const t = out[p.unit];
    t.available += r.available; t.loaded += es.reduce((s, e) => s + e.loaded_qty, 0); t.delivered += r.delivered;
    t.wastage += r.wastage; t.remaining += r.remaining; if (r.error) t.warnings += 1;
  }
  return out;
}

// ---- sales (DELIVERED only) ----
export function productSales(items: ItemRow[], products: ProductRow[]) {
  const by = new Map<string, { product_id: string; name: string; unit: Unit; qty: number; amount_paise: number }>();
  for (const i of items) {
    if (i.status !== 'DELIVERED') continue;
    const p = products.find(x => x.id === i.product_id); if (!p) continue;
    const e = by.get(p.id) ?? { product_id: p.id, name: p.name, unit: p.unit, qty: 0, amount_paise: 0 };
    e.qty += i.actual_qty; e.amount_paise += lineAmount(i.actual_qty, i.rate_paise, i.unit); by.set(p.id, e);
  }
  return [...by.values()].sort((a, b) => b.amount_paise - a.amount_paise);
}
function revenueBy(items: ItemRow[], key: (d: string) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const i of items) if (i.status === 'DELIVERED') out[key(i.delivery_date)] = (out[key(i.delivery_date)] ?? 0) + lineAmount(i.actual_qty, i.rate_paise, i.unit);
  return out;
}
export const revenueByDay = (items: ItemRow[]) => revenueBy(items, d => d);
export const revenueByMonth = (items: ItemRow[]) => revenueBy(items, d => d.slice(0, 7));

// ---- outstanding: monthly bills + delivered value of daily customers - all payments (per customer, never negative) ----
export function outstandingBalances(a: { customers: CustomerRow[]; bills: BillRow[]; payments: PaymentRow[]; items: ItemRow[] }) {
  const bal = new Map<string, number>(); const add = (id: string, v: number) => bal.set(id, (bal.get(id) ?? 0) + v);
  const daily = new Set(a.customers.filter(c => c.billing_cycle === 'daily').map(c => c.id));
  a.bills.forEach(b => add(b.customer_id, b.total_paise));
  a.items.forEach(i => { if (i.status === 'DELIVERED' && daily.has(i.customer_id)) add(i.customer_id, lineAmount(i.actual_qty, i.rate_paise, i.unit)); });
  a.payments.forEach(p => add(p.customer_id, -p.amount_paise));
  const perCustomer: Record<string, number> = {}; let total = 0;
  for (const [id, v] of bal) { perCustomer[id] = Math.max(0, v); total += Math.max(0, v); }
  return { total, perCustomer };
}

// ---- per-day series for charts ----
export function dailySeries(dates: string[], recs: RecordRow[], items: ItemRow[], entries: StockRow[], products: ProductRow[]) {
  return dates.map(date => {
    const s = stockSummary(products, entries.filter(e => e.entry_date === date), items.filter(i => i.delivery_date === date));
    const st = deliveryStats(recs.filter(r => r.delivery_date === date));
    return { date, loadedMl: s.ml.loaded, deliveredMl: s.ml.delivered, remainingMl: s.ml.remaining, loadedPk: s.packet.loaded, deliveredPk: s.packet.delivered,
      remainingPk: s.packet.remaining, delivered: st.delivered, pending: st.pending, absent: st.absent, skipped: st.skipped, completionPct: st.completionPct,
      revenuePaise: revenueByDay(items.filter(i => i.delivery_date === date))[date] ?? 0 };
  });
}

// ---- per-product stock for the Home and Stock screens (same aggregateStock rules as stockSummary) ----
export interface ProductStock { product: ProductRow; available: number; loaded: number; delivered: number; wastage: number; remaining: number; overdrawn: boolean }
export function stockByProduct(products: ProductRow[], entries: StockRow[], items: ItemRow[]): ProductStock[] {
  const out: ProductStock[] = [];
  for (const p of products) {
    const es = entries.filter(e => e.product_id === p.id), its = items.filter(i => i.product_id === p.id);
    if (!es.length && !its.length) continue;
    const r = aggregateStock(es.map(e => ({ opening: e.opening_qty, loaded: e.loaded_qty, wastage: e.wastage_qty, approvedNegative: e.approved_negative })),
      its.map(i => ({ status: i.status, actualQty: i.actual_qty })));
    out.push({ product: p, available: r.available, loaded: es.reduce((s, e) => s + e.loaded_qty, 0), delivered: r.delivered, wastage: r.wastage, remaining: r.remaining, overdrawn: r.error !== null });
  }
  return out;
}
