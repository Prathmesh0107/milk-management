import { useCallback, useEffect, useState } from 'react'; import { useTranslation } from 'react-i18next';
import { supabase, todayIST } from '../lib/supabase'; import { useAuth } from '../lib/auth'; import { toStoredQty } from '../lib/logic'; import * as D from '../lib/dashboard';
import { ITEM_SEL, toItem, type RawItem } from '../lib/balances'; import { fetchAll } from '../lib/fetchAll'; import { formatQtyShort, longDate, qtyToInput, uiLang } from '../lib/ui'; import { ErrorBox, Field } from '../components/ui';
interface Entry extends D.StockRow { id: string; worker_id: string | null; notes: string | null }
interface Worker { user_id: string; full_name: string }
interface Form { product_id: string; worker_id: string; opening: string; loaded: string; wastage: string; notes: string; approved: boolean }
const blank: Form = { product_id: '', worker_id: '', opening: '0', loaded: '', wastage: '0', notes: '', approved: false };
const nice = (n: string) => n.replace('Demo: ', '');
export default function Stock() {
  const { t, i18n } = useTranslation(); const { businessId, role, session } = useAuth(); const lang = uiLang(i18n.language); const canEdit = role !== 'worker';
  const [date, setDate] = useState(todayIST()); const [products, setProducts] = useState<(D.ProductRow & { active: boolean })[]>([]); const [entries, setEntries] = useState<Entry[]>([]); const [items, setItems] = useState<D.ItemRow[]>([]);
  const [workers, setWorkers] = useState<Worker[]>([]); const [f, setF] = useState<Form>(blank); const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try {
      const [p, e, raw, w] = await Promise.all([supabase.from('products').select('id,name,unit,active').order('name'),
        fetchAll<Entry>((a, b) => supabase.from('stock_entries').select('id,entry_date,product_id,worker_id,opening_qty,loaded_qty,wastage_qty,approved_negative,notes').eq('entry_date', date).order('id').range(a, b)),
        fetchAll<RawItem>((a, b) => supabase.from('delivery_items').select(ITEM_SEL).eq('delivery_records.delivery_date', date).order('id').range(a, b)),
        supabase.from('business_members').select('user_id,full_name').eq('active', true)]);
      if (p.error) throw new Error(p.error.message);
      setProducts((p.data ?? []) as (D.ProductRow & { active: boolean })[]); setEntries(e); setItems(raw.map(toItem)); setWorkers((w.data ?? []) as Worker[]);
    } catch (x) { setErr((x as Error).message); }
  }, [date]);
  useEffect(() => { void load(); }, [load]);
  const sel = products.find(p => p.id === f.product_id); const existing = sel ? entries.find(e => e.product_id === sel.id && (e.worker_id ?? '') === f.worker_id) : undefined;
  function pick(patch: Partial<Form>) {   // choosing a product/worker that already has an entry today loads it for correction
    const next = { ...f, ...patch }; const p = products.find(x => x.id === next.product_id);
    if (p && ('product_id' in patch || 'worker_id' in patch)) {
      const ex = entries.find(e => e.product_id === p.id && (e.worker_id ?? '') === next.worker_id);
      Object.assign(next, ex ? { opening: qtyToInput(ex.opening_qty, p.unit), loaded: qtyToInput(ex.loaded_qty, p.unit), wastage: qtyToInput(ex.wastage_qty, p.unit), notes: ex.notes ?? '', approved: ex.approved_negative }
        : { opening: '0', loaded: '', wastage: '0', notes: '', approved: false });
    }
    setF(next);
  }
  async function save() {
    setErr('');
    try {
      if (!sel) throw new Error(t('ui.stk.eProduct'));
      const row = { opening_qty: toStoredQty(Number(f.opening || 0), sel.unit), loaded_qty: toStoredQty(Number(f.loaded || 0), sel.unit), wastage_qty: toStoredQty(Number(f.wastage || 0), sel.unit),
        approved_negative: role === 'owner' && f.approved, notes: f.notes || null };
      const { error } = existing ? await supabase.from('stock_entries').update(row).eq('id', existing.id)
        : await supabase.from('stock_entries').insert({ ...row, business_id: businessId, entry_date: date, product_id: sel.id, worker_id: f.worker_id || null, created_by: session!.user.id });
      if (error) throw new Error(error.message); setF(blank); void load();
    } catch (e) { setErr((e as Error).message); }
  }
  const all = D.stockByProduct(products, entries, items); const section = (unit: 'ml' | 'packet', title: string) => {
    const list = all.filter(s => s.product.unit === unit);
    return (<section className="space-y-3"><h2 className="text-xl font-semibold">{title}</h2>{list.length === 0 && <p className="card text-neutral-600">{t('ui.home.noStock')}</p>}
      {list.map(s => { const f2 = (n: number) => formatQtyShort(n, unit, lang); const m = (l: string, v: string, strong = false) => <div className="min-w-0"><dt className="text-sm text-neutral-600">{l}</dt><dd className={strong ? 'text-xl font-bold text-brand-dark' : 'text-lg font-semibold'}>{v}</dd></div>;
        return (<article key={s.product.id} className="card" data-testid="stock-row"><h3 className="text-lg font-semibold">{nice(s.product.name)}</h3>
          <dl className="mt-2 grid grid-cols-2 gap-3">{m(t('stock.available'), f2(s.available))}{m(t('stock.delivered'), f2(s.delivered))}{m(t('stock.wastage'), f2(s.wastage))}
            <div className={`min-w-0 rounded-xl px-2 py-1 ${s.remaining < 0 ? 'bg-red-50' : 'bg-green-50'}`}><dt className="text-sm text-neutral-600">{t('stock.remaining')}</dt><dd className={`text-xl font-bold ${s.remaining < 0 ? 'text-red-600' : 'text-brand-dark'}`}>{f2(s.remaining)}</dd></div></dl>
          {s.overdrawn && <p className="mt-2 text-sm text-red-700">⚠ {t('ui.stk.overdraw')}</p>}</article>); })}</section>); };
  return (<div className="space-y-4"><h1 className="text-2xl font-bold">{t('ui.nav.stock')}</h1>
    <input type="date" className="input" aria-label={longDate(date, lang)} value={date} onChange={e => e.target.value && setDate(e.target.value)} /><p className="text-sm text-neutral-600">{longDate(date, lang)}</p>
    {err && <ErrorBox>{err}</ErrorBox>}{products.length === 0 && <p className="card text-neutral-600">{t('ui.stk.none')}</p>}
    {section('ml', t('ui.stk.loose'))}{section('packet', t('ui.stk.packets'))}<p className="text-sm text-neutral-600">{t('ui.stk.rule')}</p>
    {canEdit ? <section className="card space-y-3"><h2 className="text-xl font-semibold">{t('ui.stk.entry', { date })}</h2>
      <Field label={t('ui.stk.product')}><select className="input" value={f.product_id} onChange={e => pick({ product_id: e.target.value })}><option value="">—</option>{products.filter(p => p.active).map(p => <option key={p.id} value={p.id}>{nice(p.name)}</option>)}</select></Field>
      <Field label={t('ui.stk.worker')}><select className="input" value={f.worker_id} onChange={e => pick({ worker_id: e.target.value })}><option value="">{t('ui.stk.noWorker')}</option>{workers.map(w => <option key={w.user_id} value={w.user_id}>{w.full_name}</option>)}</select></Field>
      {([['opening', 'ui.stk.opening'], ['loaded', 'ui.stk.loaded'], ['wastage', 'ui.stk.wastage']] as const).map(([k, l]) => <Field key={k} label={`${t(l)} (${sel?.unit === 'packet' ? t('ui.stk.hintP') : t('ui.stk.hintL')})`}>
        <input className="input" type="number" inputMode={sel?.unit === 'packet' ? 'numeric' : 'decimal'} min={0} step={sel?.unit === 'packet' ? 1 : 0.1} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} /></Field>)}
      <Field label={t('ui.stk.notes')}><input className="input" value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></Field>
      {role === 'owner' && <label className="flex min-h-[48px] items-center gap-3 text-sm"><input type="checkbox" className="h-5 w-5" checked={f.approved} onChange={e => setF({ ...f, approved: e.target.checked })} />{t('ui.stk.approve')}</label>}
      <button className="btn-primary w-full" onClick={() => void save()}>{existing ? t('ui.stk.update') : t('ui.stk.save')}</button></section> : <p className="card">{t('ui.stk.managersOnly')}</p>}</div>);
}
