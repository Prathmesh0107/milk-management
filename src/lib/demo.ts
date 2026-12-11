import { supabase, todayIST } from './supabase'; import { fetchAll } from './fetchAll';
import { buildMessageItems, type Lang } from './logic'; import { demoWaStatus, daysBetween } from './demoLogic';
interface DemoRecord { id: string; customer_id: string; delivery_date: string; delivered_at: string; customers: { name: string; language: Lang };
  delivery_items: { actual_qty: number; unit: 'ml' | 'packet'; products: { name: string } }[] }
/** Adds WhatsApp rows for demo DELIVERED records using the real message builder. Safe to repeat (unique delivery_id, duplicates ignored). */
async function addDemoMessages(businessId: string, batchId: string, userId: string): Promise<number> {
  const recs = await fetchAll<DemoRecord>((f, t) => supabase.from('delivery_records')
    .select('id,customer_id,delivery_date,delivered_at,customers(name,language),delivery_items(actual_qty,unit,products(name))')
    .eq('demo_batch_id', batchId).eq('status', 'DELIVERED').order('delivery_date').order('id').range(f, t));
  const today = todayIST();
  const rows = recs.map((r, idx) => {
    const status = demoWaStatus(daysBetween(r.delivery_date, today), idx);
    return { business_id: businessId, delivery_id: r.id, customer_id: r.customer_id, language: r.customers.language, demo_batch_id: batchId, status,
      message: buildMessageItems({ customerName: r.customers.name, deliveredAt: r.delivered_at, items: r.delivery_items.map(i => ({ name: i.products.name, qty: i.actual_qty, unit: i.unit })) }, r.customers.language),
      opened_at: status === 'PENDING' ? null : r.delivered_at, sent_at: status === 'SENT' ? r.delivered_at : null, sent_by: status === 'SENT' ? userId : null };
  });
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase.from('whatsapp_logs').upsert(rows.slice(i, i + 200), { onConflict: 'delivery_id', ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  }
  return rows.length;
}
export async function loadDemo(businessId: string, userId: string) {
  const { data, error } = await supabase.rpc('load_demo_data', { p_business: businessId });
  if (error) throw new Error(error.message);
  const r = data as { created: boolean; batch_id: string };
  await addDemoMessages(businessId, r.batch_id, userId);   // also tops up if an earlier run stopped midway
  return r;
}
export async function removeDemo(businessId: string) {
  const { data, error } = await supabase.rpc('remove_demo_data', { p_business: businessId });
  if (error) throw new Error(error.message);
  return data as { removed: boolean; reason?: string };
}
export async function hasActiveDemo(businessId: string): Promise<boolean> {
  const { data } = await supabase.from('demo_batches').select('id').eq('business_id', businessId).is('removed_at', null).maybeSingle();
  return !!data;
}
