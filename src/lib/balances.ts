import { supabase } from './supabase'; import { fetchAll } from './fetchAll'; import * as D from './dashboard'; import type { Status } from './logic';
export interface RawItem { product_id: string; planned_qty: number; actual_qty: number; rate_paise: number; unit: D.Unit; delivery_records: { delivery_date: string; status: Status; customer_id: string } }
export const ITEM_SEL = 'id,product_id,planned_qty,actual_qty,rate_paise,unit,delivery_records!inner(delivery_date,status,customer_id)';
export const toItem = (r: RawItem): D.ItemRow => ({ product_id: r.product_id, planned_qty: r.planned_qty, actual_qty: r.actual_qty, rate_paise: r.rate_paise, unit: r.unit,
  delivery_date: r.delivery_records.delivery_date, status: r.delivery_records.status, customer_id: r.delivery_records.customer_id });
/** Ids of payments that were reversed (append-only payment_reversals). Reversed payments never count as money received. */
export async function loadReversedPaymentIds(): Promise<Set<string>> {
  const rows = await fetchAll<{ payment_id: string }>((f, e) => supabase.from('payment_reversals').select('payment_id').order('id').range(f, e));
  return new Set(rows.map(r => r.payment_id));
}
/** Outstanding per customer (monthly bills + delivered value of daily customers - payments). */
export async function loadOutstanding() {
  const [customers, bills, payments, raw, reversed] = await Promise.all([
    fetchAll<D.CustomerRow>((f, e) => supabase.from('customers').select('id,billing_cycle,active').order('id').range(f, e)),
    fetchAll<D.BillRow>((f, e) => supabase.from('monthly_bills').select('customer_id,total_paise').eq('status', 'ACTIVE').order('id').range(f, e)),
    fetchAll<D.PaymentRow>((f, e) => supabase.from('payments').select('id,customer_id,amount_paise,paid_on').order('id').range(f, e)),
    fetchAll<RawItem>((f, e) => supabase.from('delivery_items').select(ITEM_SEL).eq('delivery_records.status', 'DELIVERED').order('id').range(f, e)),
    loadReversedPaymentIds()]);
  return D.outstandingBalances({ customers, bills, payments: payments.filter(p => !reversed.has((p as unknown as { id: string }).id)), items: raw.map(toItem) });
}
