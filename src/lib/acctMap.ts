// Pure mappers for Stage 5 data (no Supabase import, so Node tests can load it).
import type { BillingMethod, Item, Unit } from './billing.ts'; import type { PlanQ, RecC, ReportCustomer } from './monthlyReport.ts'; import type { Status } from './logic.ts';

export interface RawRecord {
  id: string; customer_id: string; delivery_date: string; status: Status; delivered_at: string | null; note: string | null; worker_id: string | null;
  delivery_items: { product_id: string; planned_qty: number; actual_qty: number; rate_paise: number; unit: Unit; products: { name: string; packet_ml: number | null } | null }[];
}
export interface RawPlan { product_id: string; daily_qty: number; start_date: string; end_date: string | null; active: boolean; products: { name: string; unit: Unit } | null }
export interface RawCustomer {
  id: string; name: string; phone: string; whatsapp: string; language: 'en' | 'hi' | 'mr'; billing_cycle: 'daily' | 'monthly'; billing_method: BillingMethod;
  fixed_fee_paise: number | null; active: boolean; paused_from: string | null; demo_batch_id: string | null; customer_product_plans: RawPlan[];
}

/** Raw delivery rows -> pure records/items. Item ids are the delivery id (a delivery with two products stays ONE record = one delivered day). */
export function mapRecords(raw: RawRecord[], workers: Record<string, string> = {}): { recs: RecC[]; items: Item[] } {
  const recs: RecC[] = []; const items: Item[] = [];
  for (const r of raw) {
    recs.push({ id: r.id, customerId: r.customer_id, date: r.delivery_date, status: r.status, workerName: r.worker_id ? workers[r.worker_id] ?? null : null, deliveredAt: r.delivered_at, note: r.note });
    for (const i of r.delivery_items ?? []) items.push({ deliveryId: r.id, productId: i.product_id, productName: i.products?.name ?? '?', unit: i.unit, packetMl: i.products?.packet_ml ?? null, plannedQty: i.planned_qty, actualQty: i.actual_qty, ratePaise: i.rate_paise });
  }
  return { recs, items };
}
export const toPlans = (raw: RawPlan[]): PlanQ[] => raw.map(p => ({ productId: p.product_id, productName: p.products?.name ?? '?', unit: p.products?.unit ?? 'ml', dailyQty: p.daily_qty, startDate: p.start_date, endDate: p.end_date, active: p.active }));
export const toReportCustomer = (c: RawCustomer): ReportCustomer => ({ id: c.id, name: c.name, cycle: c.billing_cycle, method: c.billing_method, active: c.active, plans: toPlans(c.customer_product_plans ?? []) });

