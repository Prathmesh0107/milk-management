// Stage 5 data access. Reads use RLS-protected tables/views; every write goes through a database function (bill generation, payments, reversals).
// Money is integer paise everywhere. Nothing here calculates a bill: the database does that, and the UI only shows what it returns.
import { supabase } from './supabase'; import { fetchAll } from './fetchAll';
import type { BillingMethod, Period, Unit } from './billing';
import type { ReportBill } from './monthlyReport';

const REC_SEL = 'id,customer_id,delivery_date,status,delivered_at,note,worker_id,delivery_items(product_id,planned_qty,actual_qty,rate_paise,unit,products(name,packet_ml))';
const CUST_SEL = 'id,name,phone,whatsapp,language,billing_cycle,billing_method,fixed_fee_paise,active,paused_from,demo_batch_id,customer_product_plans(product_id,daily_qty,start_date,end_date,active,products(name,unit))';

export * from './acctMap';
import { mapRecords, toReportCustomer, type RawCustomer, type RawRecord } from './acctMap';

async function workerNames(): Promise<Record<string, string>> {
  const { data } = await supabase.from('business_members').select('user_id,full_name');
  return Object.fromEntries(((data ?? []) as { user_id: string; full_name: string }[]).map(m => [m.user_id, m.full_name]));
}

/** Everything the Monthly Reports list needs for one month. */
export async function loadReportMonth(p: Period) {
  const [customers, raw, bills, workers] = await Promise.all([
    fetchAll<RawCustomer>((f, e) => supabase.from('customers').select(CUST_SEL).order('id').range(f, e)),
    fetchAll<RawRecord>((f, e) => supabase.from('delivery_records').select(REC_SEL).gte('delivery_date', p.start).lte('delivery_date', p.end).order('id').range(f, e)),
    fetchAll<{ bill_id: string; customer_id: string; total_paise: number; paid_paise: number; status: 'ACTIVE' | 'VOID' }>((f, e) =>
      supabase.from('monthly_bill_balances').select('bill_id,customer_id,total_paise,paid_paise,status').eq('bill_month', p.start).eq('status', 'ACTIVE').order('bill_id').range(f, e)),
    workerNames()]);
  const { recs, items } = mapRecords(raw, workers);
  const rb: ReportBill[] = bills.map(b => ({ customerId: b.customer_id, id: b.bill_id, totalPaise: b.total_paise, paidPaise: b.paid_paise, status: b.status }));
  return { customers: customers.map(toReportCustomer), recs, items, bills: rb };
}

export interface BillItemRow { id: string; product_id: string; product_name: string | null; qty: number; unit: Unit; rate_paise: number; amount_paise: number; billed: boolean; packet_ml: number | null }
export interface BillRow {
  id: string; bill_month: string; method: BillingMethod; total_paise: number; status: 'ACTIVE' | 'VOID'; customer_name: string | null; subscription_paise: number | null;
  delivered_days: number | null; absent_days: number | null; skip_days: number | null; created_at: string; monthly_bill_items: BillItemRow[];
}
export interface PaymentRow { id: string; bill_id: string | null; amount_paise: number; method: 'cash' | 'upi' | 'other'; paid_on: string; reference: string | null; notes: string | null; created_at: string; reversed: boolean; reason: string | null }
export interface BillPreview {
  customer_name: string; billing_method: BillingMethod; bill_month: string; delivered_days: number; absent_days: number; skip_days: number; pending_days: number; subscription_paise: number | null;
  lines: { product_id: string; product_name: string; unit: Unit; packet_ml: number | null; qty: number; rate_paise: number; amount_paise: number }[];
  total_paise: number; period_closed: boolean; is_estimate: boolean; existing_bill_id: string | null;
}
export interface WaBillLog { id: string; bill_id: string; status: 'PENDING' | 'OPENED' | 'SENT'; message: string; created_at: string }

/** One customer, one month: records, plans, the bill of that month, every bill (for earlier unpaid balances), payments with reversal flags, bill WhatsApp messages. */
export async function loadAccount(customerId: string, p: Period) {
  const [cust, raw, bills, pays, revs, logs, workers] = await Promise.all([
    supabase.from('customers').select(CUST_SEL).eq('id', customerId).maybeSingle(),
    fetchAll<RawRecord>((f, e) => supabase.from('delivery_records').select(REC_SEL).eq('customer_id', customerId).gte('delivery_date', p.start).lte('delivery_date', p.end).order('delivery_date').range(f, e)),
    fetchAll<BillRow>((f, e) => supabase.from('monthly_bills').select('id,bill_month,method,total_paise,status,customer_name,subscription_paise,delivered_days,absent_days,skip_days,created_at,monthly_bill_items(id,product_id,product_name,qty,unit,rate_paise,amount_paise,billed,packet_ml)').eq('customer_id', customerId).order('bill_month').range(f, e)),
    fetchAll<Omit<PaymentRow, 'reversed' | 'reason'>>((f, e) => supabase.from('payments').select('id,bill_id,amount_paise,method,paid_on,reference,notes,created_at').eq('customer_id', customerId).order('created_at').range(f, e)),
    fetchAll<{ payment_id: string; reason: string }>((f, e) => supabase.from('payment_reversals').select('payment_id,reason').order('id').range(f, e)),
    fetchAll<WaBillLog>((f, e) => supabase.from('whatsapp_logs').select('id,bill_id,status,message,created_at').eq('customer_id', customerId).not('bill_id', 'is', null).order('created_at', { ascending: false }).range(f, e)),
    workerNames()]);
  if (cust.error) throw new Error(cust.error.message);
  const rev = new Map(revs.map(r => [r.payment_id, r.reason]));
  const payments: PaymentRow[] = pays.map(x => ({ ...x, reversed: rev.has(x.id), reason: rev.get(x.id) ?? null }));
  return { customer: cust.data as unknown as RawCustomer | null, ...mapRecords(raw, workers), bills, payments, logs };
}

const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => { const { data, error } = await supabase.rpc(fn, args); if (error) throw new Error(error.message); return data as T; };
export const previewBill = (customer: string, p: Period) => rpc<BillPreview>('preview_monthly_bill', { p_customer: customer, p_year: p.year, p_month: p.month });
export const generateBill = (customer: string, p: Period) => rpc<{ created: boolean; already_exists: boolean; bill_id: string }>('generate_monthly_bill', { p_customer: customer, p_year: p.year, p_month: p.month });
export const recordPayment = (a: { billId: string; amountPaise: number; method: 'cash' | 'upi' | 'other'; paidOn: string; reference: string; key: string }) =>
  rpc<{ payment_id: string; duplicate: boolean; paid_paise: number; balance_paise: number }>('record_payment', { p_bill: a.billId, p_amount_paise: a.amountPaise, p_method: a.method, p_paid_on: a.paidOn, p_reference: a.reference || null, p_notes: null, p_key: a.key });
export const reversePayment = (paymentId: string, reason: string) => rpc<{ reversal_id: string }>('reverse_payment', { p_payment: paymentId, p_reason: reason });

/** Saves the exact message text (built from the saved bill + payments) as a PENDING log; WhatsApp is opened separately and never marks it SENT. */
export async function createBillLog(a: { businessId: string; billId: string; customerId: string; language: 'en' | 'hi' | 'mr'; message: string }): Promise<WaBillLog> {
  const { data, error } = await supabase.from('whatsapp_logs').insert({ business_id: a.businessId, bill_id: a.billId, customer_id: a.customerId, language: a.language, message: a.message, status: 'PENDING' }).select('id,bill_id,status,message,created_at').single();
  if (error) throw new Error(error.message); return data as WaBillLog;
}
