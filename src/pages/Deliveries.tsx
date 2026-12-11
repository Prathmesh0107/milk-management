import { useCallback, useEffect, useMemo, useState } from 'react'; import { useTranslation } from 'react-i18next';
import { supabase, todayIST } from '../lib/supabase'; import { useAuth } from '../lib/auth';
import { buildMessageItems, assertStatus, normalizePhone, toStoredQty, type Lang } from '../lib/logic'; import { addDays } from '../lib/dashboard';
import { formatMobile, formatQtyShort, longDate, qtyToInput, uiLang } from '../lib/ui'; import { openWhatsApp, markSent, type WaLog } from '../lib/whatsapp';
import { ErrorBox, StatusBadge } from '../components/ui';
interface Item { id: string; planned_qty: number; actual_qty: number; rate_paise: number; unit: 'ml' | 'packet'; products: { name: string } }
interface Cust { name: string; phone: string; whatsapp: string; address: string; area: string | null; language: Lang }
interface Row { id: string; customer_id: string; demo_batch_id: string | null; status: string; customers: Cust; delivery_items: Item[]; whatsapp_logs: WaLog | WaLog[] | null }
const logOf = (r: Row): WaLog | null => (Array.isArray(r.whatsapp_logs) ? r.whatsapp_logs[0] ?? null : r.whatsapp_logs);
const nice = (n: string) => n.replace('Demo: ', '');

export default function Deliveries() {
  const { t, i18n } = useTranslation(); const { businessId, session } = useAuth(); const lang = uiLang(i18n.language);
  const [date, setDate] = useState(todayIST()); const [rows, setRows] = useState<Row[]>([]); const [q, setQ] = useState(''); const [status, setStatus] = useState(''); const [area, setArea] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [editing, setEditing] = useState<string | null>(null); const [qty, setQty] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('delivery_records')
      .select('id,customer_id,demo_batch_id,status,customers(name,phone,whatsapp,address,area,language),delivery_items(id,planned_qty,actual_qty,rate_paise,unit,products(name)),whatsapp_logs(id,status,message)')
      .eq('delivery_date', date).order('created_at');
    if (error) setErr(error.message); else setRows((data ?? []) as unknown as Row[]);
  }, [date]);
  useEffect(() => { setEditing(null); void load(); }, [load]);

  async function generate() {
    setBusy(true); setErr('');
    const { data: custs, error } = await supabase.from('customers').select('id,assigned_worker,paused_from').eq('active', true);
    const { data: plans } = await supabase.from('customer_product_plans').select('customer_id,product_id,daily_qty,price_paise,products(unit)').eq('active', true).lte('start_date', date).or(`end_date.is.null,end_date.gte.${date}`);
    if (error) { setErr(error.message); setBusy(false); return; }
    const withPlan = new Set((plans ?? []).map((p: { customer_id: string }) => p.customer_id));
    const eligible = (custs ?? []).filter((c: { id: string; paused_from: string | null }) => withPlan.has(c.id) && (!c.paused_from || c.paused_from > date));
    if (eligible.length === 0) { setErr(t('ui.del.noPlan')); setBusy(false); return; }
    const { data: created, error: e2 } = await supabase.from('delivery_records').upsert(
      eligible.map((c: { id: string; assigned_worker: string | null }) => ({ business_id: businessId, customer_id: c.id, delivery_date: date, worker_id: c.assigned_worker })),
      { onConflict: 'business_id,customer_id,delivery_date', ignoreDuplicates: true }).select('id,customer_id');   // existing records are never touched
    if (e2) { setErr(e2.message); setBusy(false); return; }
    const items = (created ?? []).flatMap((r: { id: string; customer_id: string }) => (plans ?? []).filter((p: { customer_id: string }) => p.customer_id === r.customer_id).map((p: { product_id: string; daily_qty: number; price_paise: number; products: { unit: string } | { unit: string }[] }) =>
      ({ business_id: businessId, delivery_id: r.id, product_id: p.product_id, planned_qty: p.daily_qty, actual_qty: 0, rate_paise: p.price_paise, unit: Array.isArray(p.products) ? p.products[0].unit : p.products.unit })));
    if (items.length) { const { error: e3 } = await supabase.from('delivery_items').insert(items); if (e3) setErr(e3.message); }
    setBusy(false); void load();
  }

  async function save(r: Row, st: 'DELIVERED' | 'ABSENT' | 'CUSTOMER_SKIP', actual: Record<string, number>) {
    try { assertStatus(st); } catch (e) { setErr((e as Error).message); return; }
    setBusy(true); setErr('');
    const { error } = await supabase.from('delivery_records').update({ status: st, marked_by: session!.user.id, delivered_at: st === 'DELIVERED' ? new Date().toISOString() : null, updated_at: new Date().toISOString() }).eq('id', r.id);
    if (error) { setErr(error.message); setBusy(false); return; }
    const finalQty = (i: Item) => (st === 'DELIVERED' ? actual[i.id] ?? i.planned_qty : 0);   // absent / skip never carry a delivered quantity, so stock is not touched
    for (const i of r.delivery_items) { const { error: ie } = await supabase.from('delivery_items').update({ actual_qty: finalQty(i) }).eq('id', i.id); if (ie) { setErr(ie.message); setBusy(false); return; } }
    if (st === 'DELIVERED') {   // message is built from the saved record and stays PENDING until the user confirms it was sent
      const { data: rec } = await supabase.from('delivery_records').select('delivered_at').eq('id', r.id).single();
      const l = r.customers.language ?? 'en';
      const message = buildMessageItems({ customerName: r.customers.name, deliveredAt: (rec as { delivered_at: string }).delivered_at, items: r.delivery_items.map(i => ({ name: i.products.name, qty: finalQty(i), unit: i.unit })) }, l);
      const { error: we } = await supabase.from('whatsapp_logs').upsert({ business_id: businessId, delivery_id: r.id, customer_id: r.customer_id, language: l, message, demo_batch_id: r.demo_batch_id ?? null }, { onConflict: 'delivery_id', ignoreDuplicates: true });
      if (we) setErr(we.message);
    }
    setEditing(null); setBusy(false); void load();
  }
  function startDeliver(r: Row) { setErr(''); setEditing(r.id); setQty(p => ({ ...p, ...Object.fromEntries(r.delivery_items.map(i => [i.id, qtyToInput(i.planned_qty, i.unit)])) })); }
  function confirmDeliver(r: Row) {
    const actual: Record<string, number> = {};
    try { for (const i of r.delivery_items) { const raw = (qty[i.id] ?? '').trim(); if (raw === '') throw new Error('empty'); actual[i.id] = toStoredQty(Number(raw), i.unit); } }
    catch { setErr(t('ui.del.badQty')); return; }
    void save(r, 'DELIVERED', actual);
  }
  function negative(r: Row, st: 'ABSENT' | 'CUSTOMER_SKIP') { if (window.confirm(t(st === 'ABSENT' ? 'ui.del.confirmAbsent' : 'ui.del.confirmSkip', { name: r.customers.name }))) void save(r, st, {}); }
  async function wa(r: Row, l: WaLog, kind: 'open' | 'sent') {
    setErr(''); try { if (kind === 'open') await openWhatsApp(l, r.customers.whatsapp); else await markSent(l, session!.user.id); void load(); } catch (e) { setErr((e as Error).message); }
  }

  const areas = useMemo(() => [...new Set(rows.map(r => r.customers.area).filter((a): a is string => !!a))].sort(), [rows]);
  const shown = rows.filter(r => (!status || r.status === status) && (!area || r.customers.area === area) && r.customers.name.toLowerCase().includes(q.trim().toLowerCase()));
  const done = rows.filter(r => r.status !== 'PENDING').length; const pct = rows.length ? Math.round(done / rows.length * 100) : 0;
  return (<div className="space-y-4">
    <h1 className="text-2xl font-bold">{t('nav.deliveries')}</h1>
    <div className="flex items-center gap-2"><button className="btn-ghost w-14 shrink-0 px-0 text-xl" aria-label={t('ui.del.prev')} onClick={() => setDate(addDays(date, -1))}>‹</button>
      <div className="min-w-0 flex-1"><input type="date" className="input text-center" aria-label={longDate(date, lang)} value={date} onChange={e => e.target.value && setDate(e.target.value)} /></div>
      <button className="btn-ghost w-14 shrink-0 px-0 text-xl" aria-label={t('ui.del.next')} onClick={() => setDate(addDays(date, 1))}>›</button></div>
    <p className="text-center text-sm text-neutral-600">{longDate(date, lang)}</p>
    <div className="card"><div className="mb-2 flex justify-between text-base font-medium"><span>{t('ui.del.progress', { done, total: rows.length })}</span><span>{pct}%</span></div>
      <div className="h-3 overflow-hidden rounded-full bg-neutral-200" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="h-3 bg-brand" style={{ width: `${pct}%` }} /></div></div>
    <button className="btn-primary w-full" disabled={busy} onClick={() => void generate()}>{t('generate')}</button>
    <div className="grid gap-2 sm:grid-cols-3"><input className="input" placeholder={t('ui.del.search')} value={q} onChange={e => setQ(e.target.value)} />
      <select className="input" aria-label={t('ui.del.allStatus')} value={status} onChange={e => setStatus(e.target.value)}><option value="">{t('ui.del.allStatus')}</option>{['PENDING', 'DELIVERED', 'ABSENT', 'CUSTOMER_SKIP', 'PAUSED', 'NOT_VISITED'].map(s => <option key={s} value={s}>{t(`status.${s}`)}</option>)}</select>
      {areas.length > 0 && <select className="input" aria-label={t('ui.del.allAreas')} value={area} onChange={e => setArea(e.target.value)}><option value="">{t('ui.del.allAreas')}</option>{areas.map(a => <option key={a} value={a}>{a}</option>)}</select>}</div>
    {err && <ErrorBox>{err}</ErrorBox>}
    {shown.length === 0 && <p className="card text-center text-neutral-600">{t('ui.del.empty')}</p>}
    {shown.map(r => { const l = logOf(r); const validWa = !!normalizePhone(r.customers.whatsapp ?? ''); const isEdit = editing === r.id; return (
      <article key={r.id} className="card space-y-3" data-testid="delivery">
        <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h2 className="text-lg font-semibold">{r.customers.name}</h2>
          <p className="text-sm text-neutral-600">{[r.customers.area, r.customers.address].filter(Boolean).join(' · ')}</p></div><StatusBadge status={r.status} /></div>
        <a className="inline-flex min-h-[44px] items-center text-base font-medium text-brand-dark underline" href={`tel:${r.customers.phone}`}>{t('ui.del.phone')}: {formatMobile(r.customers.phone)}</a>
        <ul className="space-y-1 text-base">{r.delivery_items.map(i => <li key={i.id}>{nice(i.products.name)} — <b>{formatQtyShort(r.status === 'DELIVERED' ? i.actual_qty : i.planned_qty, i.unit, lang)}</b></li>)}</ul>
        {r.status === 'PENDING' && !isEdit && <div className="grid grid-cols-3 gap-2">
          <button className="btn-primary min-h-[56px] px-1" disabled={busy} onClick={() => startDeliver(r)}>{t('delivered')}</button>
          <button className="btn-ghost min-h-[56px] border-amber-400 px-1 text-amber-800" disabled={busy} onClick={() => negative(r, 'ABSENT')}>{t('absent')}</button>
          <button className="btn-ghost min-h-[56px] border-blue-400 px-1 text-blue-800" disabled={busy} onClick={() => negative(r, 'CUSTOMER_SKIP')}>{t('skip')}</button></div>}
        {r.status === 'PENDING' && isEdit && <div className="space-y-3 rounded-xl bg-green-50 p-3">
          {r.delivery_items.map(i => <label key={i.id} className="block"><span className="mb-1 block text-sm font-medium">{nice(i.products.name)} — {i.unit === 'ml' ? t('ui.del.qtyL') : t('ui.del.qtyP')}</span>
            <input className="input" type="number" inputMode={i.unit === 'ml' ? 'decimal' : 'numeric'} min={0} step={i.unit === 'ml' ? '0.1' : '1'} value={qty[i.id] ?? ''} onChange={e => setQty({ ...qty, [i.id]: e.target.value })} /></label>)}
          <button className="btn-primary w-full" disabled={busy} onClick={() => confirmDeliver(r)}>{t('ui.del.confirm')}</button><button className="btn-ghost w-full" onClick={() => setEditing(null)}>{t('cancel')}</button></div>}
        {r.status === 'DELIVERED' && l && <div className="space-y-2 border-t border-neutral-200 pt-3"><p className="text-sm text-neutral-600">{t('ui.del.waReady')}</p>
          {l.status === 'SENT' ? <p className="font-medium text-brand-dark">{t('ui.del.sentOk')}</p> : <div className="grid gap-2">
            <button className="btn-primary w-full" disabled={!validWa} onClick={() => void wa(r, l, 'open')}>{t('sendWa')}</button>
            {l.status === 'OPENED' && <button className="btn-ghost w-full" onClick={() => void wa(r, l, 'sent')}>{t('markSent')}</button>}
            {!validWa && <p className="text-sm text-red-700">{t('noWa')}</p>}</div>}</div>}
      </article>); })}</div>);
}
