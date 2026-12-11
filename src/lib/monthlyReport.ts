// Stage 5 pure logic: customer-wise monthly milk report and the every-date ledger. No database, no React.
// Consumption = DELIVERED records only (see billing.consumptionLines). Bills are shown next to it but are never its source.
import { cleanName, consumptionLines, consumptionSummary, dayCounts, eachDateOf, type BillingMethod, type Item, type Period, type Rec, type Unit } from './billing.ts';
import type { Status } from './logic.ts';

export interface RecC extends Rec { customerId: string }
export interface PlanQ { productId: string; productName: string; unit: Unit; dailyQty: number; startDate: string; endDate: string | null; active: boolean }
export interface ReportCustomer { id: string; name: string; cycle: 'daily' | 'monthly'; method: BillingMethod; active: boolean; plans: PlanQ[] }
export interface ReportBill { customerId: string; id: string; totalPaise: number; paidPaise: number; status: 'ACTIVE' | 'VOID' }
export interface ProductQty { productId: string; productName: string; unit: Unit; qty: number }
export interface ReportRow {
  customerId: string; name: string; cycle: 'daily' | 'monthly'; method: BillingMethod; active: boolean;
  products: ProductQty[]; looseMl: number; packets: number; deliveredDays: number; absentDays: number; skipDays: number;
  zeroConsumption: boolean; billId: string | null; billTotalPaise: number | null; paidPaise: number | null; outstandingPaise: number | null;
}

/** A plan covers part of the month only inside its own effective dates. Inactive + no end date = no valid period (never treated as active for history). */
export const planOverlaps = (p: PlanQ, per: Period): boolean => p.startDate <= per.end && (p.endDate === null ? p.active : p.endDate >= per.start);

/** One row per customer who had an applicable plan OR any delivery record in the month (zero-consumption customers are kept). Bills only decorate the row. */
export function reportRows(a: { customers: ReportCustomer[]; recs: RecC[]; items: Item[]; bills: ReportBill[]; period: Period; today: string; overallBalance?: Record<string, number> }): ReportRow[] {
  const out: ReportRow[] = [];
  for (const c of a.customers) {
    const recs = a.recs.filter(r => r.customerId === c.id && r.date >= a.period.start && r.date <= a.period.end);
    if (recs.length === 0 && !c.plans.some(p => planOverlaps(p, a.period))) continue;
    const ids = new Set(recs.map(r => r.id)); const lines = consumptionLines(recs, a.items.filter(i => ids.has(i.deliveryId)), a.period); const cs = consumptionSummary(lines);
    const d = dayCounts(recs, a.period, a.today); const bill = a.bills.find(b => b.customerId === c.id && b.status === 'ACTIVE') ?? null;
    out.push({ customerId: c.id, name: c.name, cycle: c.cycle, method: c.method, active: c.active, products: cs.perProduct, looseMl: cs.looseMl, packets: cs.packets,
      deliveredDays: d.delivered, absentDays: d.absent, skipDays: d.skips, zeroConsumption: cs.perProduct.length === 0,
      billId: bill?.id ?? null, billTotalPaise: bill?.totalPaise ?? null, paidPaise: bill?.paidPaise ?? null,
      outstandingPaise: bill ? bill.totalPaise - bill.paidPaise : c.cycle === 'daily' ? (a.overallBalance?.[c.id] ?? 0) : null });
  }
  return out.sort((x, y) => x.name.localeCompare(y.name));
}
export function filterReport(rows: ReportRow[], cycle: 'all' | 'monthly' | 'daily', q: string): ReportRow[] {
  const s = q.trim().toLowerCase(); return rows.filter(r => (cycle === 'all' || r.cycle === cycle) && (!s || r.name.toLowerCase().includes(s)));
}
/** Month totals. Loose ml and packets are separate totals; a product is never added to a different product or unit. */
export function reportSummary(rows: ReportRow[]) {
  const m = new Map<string, ProductQty>();
  for (const r of rows) for (const p of r.products) { const k = `${p.productId}|${p.unit}`; const e = m.get(k) ?? { ...p, qty: 0 }; e.qty += p.qty; m.set(k, e); }
  const products = [...m.values()].sort((a, b) => a.productName.localeCompare(b.productName));
  const sum = (f: (r: ReportRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  return { customersListed: rows.length, customersServed: rows.filter(r => r.deliveredDays > 0).length, zeroConsumption: rows.filter(r => r.zeroConsumption).length, products,
    looseMl: products.filter(p => p.unit === 'ml').reduce((s, p) => s + p.qty, 0), packets: products.filter(p => p.unit === 'packet').reduce((s, p) => s + p.qty, 0),
    deliveredDays: sum(r => r.deliveredDays), absentDays: sum(r => r.absentDays), skipDays: sum(r => r.skipDays) };
}

// ---------- every-date ledger ----------
export interface LedgerRow { date: string; day: number; kind: Status | 'NO_RECORD' | 'NOT_SCHEDULED' | 'UPCOMING' | 'PAUSED'; planned: ProductQty[]; actual: ProductQty[]; workerName: string | null; deliveredAt: string | null; note: string | null }
/** One row for EVERY date of the month. Planned comes from the delivery items (what was planned that day) or, with no record, from plans valid on that date.
 *  Actual is filled only for DELIVERED records. Future dates never show actual quantities. */
export function monthLedger(a: { period: Period; recs: Rec[]; items: Item[]; plans: PlanQ[]; pausedFrom: string | null; today: string }): LedgerRow[] {
  const byDate = new Map(a.recs.map(r => [r.date, r]));
  return eachDateOf(a.period).map(date => {
    const r = byDate.get(date); const day = Number(date.slice(8, 10));
    const its = r ? a.items.filter(i => i.deliveryId === r.id) : [];
    const q = (f: (i: Item) => number): ProductQty[] => its.map(i => ({ productId: i.productId, productName: cleanName(i.productName), unit: i.unit, qty: f(i) })).filter(x => x.qty > 0);
    if (r) return { date, day, kind: r.status, planned: q(i => i.plannedQty), actual: r.status === 'DELIVERED' && date <= a.today ? q(i => i.actualQty) : [], workerName: r.workerName ?? null, deliveredAt: r.deliveredAt ?? null, note: r.note ?? null };
    const valid = a.plans.filter(p => p.startDate <= date && (p.endDate === null ? p.active : date <= p.endDate));
    const kind: LedgerRow['kind'] = a.pausedFrom && date >= a.pausedFrom ? 'PAUSED' : valid.length === 0 ? 'NOT_SCHEDULED' : date > a.today ? 'UPCOMING' : 'NO_RECORD';
    return { date, day, kind, planned: kind === 'PAUSED' || kind === 'NOT_SCHEDULED' ? [] : valid.map(p => ({ productId: p.productId, productName: cleanName(p.productName), unit: p.unit, qty: p.dailyQty })), actual: [], workerName: null, deliveredAt: null, note: null };
  });
}
