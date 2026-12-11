import { useCallback, useEffect, useState } from 'react'; import { Link } from 'react-router-dom'; import { useTranslation } from 'react-i18next';
import { supabase, todayIST } from '../lib/supabase'; import { useAuth } from '../lib/auth'; import { fetchAll } from '../lib/fetchAll'; import { rupeesToPaise } from '../lib/logic';
import * as D from '../lib/dashboard'; import { ITEM_SEL, toItem, loadOutstanding, loadReversedPaymentIds, type RawItem } from '../lib/balances'; import { useOpenMore } from '../lib/more';
import { formatQtyShort, greetingKey, istHour, longDate, uiLang } from '../lib/ui'; import LanguageSelect from '../components/LanguageSelect'; import { ErrorBox, InfoBox } from '../components/ui';
interface Data { customers: (D.CustomerRow & { name: string })[]; products: D.ProductRow[]; recs: D.RecordRow[]; items: D.ItemRow[]; stock: D.StockRow[]; wa: D.WaRow[]; collected: number; outstanding: number | null; biz: string }
const Num = ({ label, value, tone = '' }: { label: string; value: string | number; tone?: string }) =>
  <div className="card min-w-0"><p className="text-sm text-neutral-600">{label}</p><p className={`mt-1 text-3xl font-bold ${tone}`}>{value}</p></div>;
function StockCard({ s, lang }: { s: D.ProductStock; lang: 'en' | 'hi' | 'mr' }) {
  const { t } = useTranslation(); const u = s.product.unit; const f = (n: number) => formatQtyShort(n, u, lang);
  const row = (l: string, v: string) => <div className="flex items-baseline justify-between gap-3"><dt className="text-neutral-600">{l}</dt><dd className="text-lg font-semibold">{v}</dd></div>;
  return (<div className="card"><p className="text-lg font-semibold">{s.product.name.replace('Demo: ', '')}</p>
    <dl className="mt-2 space-y-1">{row(t('ui.home.loaded'), f(s.loaded))}{row(t('ui.home.delivered'), f(s.delivered))}</dl>
    <div className="mt-2 flex items-baseline justify-between gap-3 rounded-xl bg-green-50 px-3 py-2"><span className="font-medium text-brand-dark">{t('ui.home.remaining')}</span>
      <span className={`text-2xl font-bold ${s.remaining < 0 ? 'text-red-600' : 'text-brand-dark'}`}>{f(s.remaining)}</span></div>
    {s.overdrawn && <p className="mt-2 text-sm text-red-700">⚠ {t('ui.home.stockWarn')}</p>}</div>);
}
export default function Dashboard() {
  const { t, i18n } = useTranslation(); const { businessId, role, session, name } = useAuth(); const openMore = useOpenMore(); const canMoney = role !== 'worker';
  const today = todayIST(); const lang = uiLang(i18n.language); const [data, setData] = useState<Data | null>(null); const [err, setErr] = useState(''); const [note, setNote] = useState('');
  const [payOpen, setPayOpen] = useState(false); const [pay, setPay] = useState({ customer: '', amount: '', method: 'cash' }); const [payKey, setPayKey] = useState(() => crypto.randomUUID());
  const money = (paise: number) => new Intl.NumberFormat(lang === 'en' ? 'en-IN' : `${lang}-IN`, { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(paise / 100);
  const load = useCallback(async () => {
    if (!businessId) return; setErr('');
    try {
      const [customers, products, recs, raw, stock, wa, pays, biz] = await Promise.all([
        fetchAll<D.CustomerRow & { name: string }>((f, e) => supabase.from('customers').select('id,name,billing_cycle,active').order('id').range(f, e)),
        fetchAll<D.ProductRow>((f, e) => supabase.from('products').select('id,name,unit').order('id').range(f, e)),
        fetchAll<D.RecordRow>((f, e) => supabase.from('delivery_records').select('id,customer_id,delivery_date,status').eq('delivery_date', today).order('id').range(f, e)),
        fetchAll<RawItem>((f, e) => supabase.from('delivery_items').select(ITEM_SEL).eq('delivery_records.delivery_date', today).order('id').range(f, e)),
        fetchAll<D.StockRow>((f, e) => supabase.from('stock_entries').select('entry_date,product_id,opening_qty,loaded_qty,wastage_qty,approved_negative').eq('entry_date', today).order('id').range(f, e)),
        fetchAll<D.WaRow>((f, e) => supabase.from('whatsapp_logs').select('id,status').not('delivery_id', 'is', null).neq('status', 'SENT').order('id').range(f, e)),
        fetchAll<D.PaymentRow>((f, e) => supabase.from('payments').select('id,customer_id,amount_paise,paid_on').eq('paid_on', today).order('id').range(f, e)),
        supabase.from('businesses').select('name').eq('id', businessId).maybeSingle()]);
      const outstanding = canMoney ? (await loadOutstanding()).total : null;
      const reversed = await loadReversedPaymentIds();   // a reversed payment is not money collected
      setData({ customers, products, recs, items: raw.map(toItem), stock, wa, collected: D.collections(pays.filter(p => !reversed.has((p as unknown as { id: string }).id)), today), outstanding, biz: (biz.data as { name: string } | null)?.name ?? '' });
    } catch (e) { setErr((e as Error).message); }
  }, [businessId, today, canMoney]);
  useEffect(() => { void load(); }, [load]);
  async function recordPayment() {
    setErr(''); setNote('');
    try {
      if (!pay.customer) throw new Error(t('ui.cust.eProduct')); const amount = rupeesToPaise(Number(pay.amount)); if (amount <= 0) throw new Error(t('dash.amount'));
      const { error } = await supabase.from('payments').insert({ business_id: businessId, customer_id: pay.customer, amount_paise: amount, method: pay.method, paid_on: todayIST(), idempotency_key: payKey, recorded_by: session!.user.id });
      if (error) throw new Error(error.message);
      setPay({ customer: '', amount: '', method: 'cash' }); setPayKey(crypto.randomUUID()); setPayOpen(false); setNote(t('dash.paySaved')); void load();
    } catch (e) { setErr((e as Error).message); }
  }
  const stats = data ? D.deliveryStats(data.recs) : null; const stocks = data ? D.stockByProduct(data.products, data.stock, data.items) : [];
  const waN = data ? D.pendingWhatsApp(data.wa) : 0;
  const todo = stats ? [stats.pending > 0 && t('ui.home.leftN', { n: stats.pending }), stats.absent > 0 && t('ui.home.absentN', { n: stats.absent }), waN > 0 && t('ui.home.waN', { n: waN })].filter((x): x is string => !!x) : [];
  return (<div className="space-y-5">
    <header className="flex items-start justify-between gap-3"><div className="min-w-0"><h1 className="truncate text-2xl font-bold">{data?.biz || t('ui.nav.home')}</h1>
      <p className="text-lg font-medium text-brand-dark">{t(`ui.home.${greetingKey(istHour())}`)}</p><p className="text-sm text-neutral-600">{t('ui.home.overview')} · {longDate(today, lang)}</p></div>
      <div className="flex shrink-0 items-center gap-2"><LanguageSelect className="hidden min-[400px]:block" />
        <button className="btn-ghost h-12 w-12 rounded-full p-0 font-semibold" aria-label={t('ui.account')} onClick={openMore}>{(name || '?').slice(0, 1).toUpperCase()}</button></div></header>
    {err && <ErrorBox>{err}</ErrorBox>}{note && <InfoBox>{note}</InfoBox>}
    {!data ? <p className="card text-center text-neutral-600">{t('ui.loading')}</p> : <>
      <section className="grid grid-cols-2 gap-3"><Num label={t('ui.home.customers')} value={D.customerTotals(data.customers).active} />
        <Num label={t('ui.home.done')} value={`${stats!.delivered}/${stats!.scheduled}`} tone="text-brand-dark" />
        <Num label={t('ui.home.left')} value={stats!.pending} tone={stats!.pending ? 'text-amber-700' : ''} /><Num label={t('ui.home.wa')} value={waN} tone={waN ? 'text-amber-700' : ''} /></section>
      <section className="space-y-3"><h2 className="text-xl font-semibold">{t('ui.home.stockTitle')}</h2>
        {stocks.length === 0 ? <div className="card space-y-3 text-neutral-600"><p>{t('ui.home.noStock')}</p>{canMoney && <Link to="/stock" className="btn-primary w-full">{t('ui.home.aStock')}</Link>}</div>
          : stocks.length > 4 ? stocks.map(s => <details key={s.product.id} className="card"><summary className="flex min-h-[48px] cursor-pointer items-center justify-between gap-3 text-lg font-semibold">
              <span className="min-w-0 truncate">{s.product.name.replace('Demo: ', '')}</span><span className="shrink-0 text-brand-dark">{formatQtyShort(s.remaining, s.product.unit, lang)}</span></summary><div className="pt-2"><StockCard s={s} lang={lang} /></div></details>)
          : stocks.map(s => <StockCard key={s.product.id} s={s} lang={lang} />)}</section>
      <section className="card space-y-2"><h2 className="text-xl font-semibold">{t('ui.home.pendingTitle')}</h2>
        {todo.length === 0 ? <p className="text-brand-dark">✓ {t('ui.home.allDone')}</p> : <ul className="space-y-1 text-lg">{todo.map(x => <li key={x}>• {x}</li>)}</ul>}</section>
      <section className="space-y-2"><h2 className="text-xl font-semibold">{t('ui.home.quick')}</h2>
        <Link to="/deliveries" className="btn-primary w-full text-lg">{t('ui.home.aDeliveries')}</Link>
        {canMoney && <><Link to="/stock" className="btn-ghost w-full">{t('ui.home.aStock')}</Link><Link to="/customers" className="btn-ghost w-full">{t('ui.home.aCustomer')}</Link></>}
        <Link to="/whatsapp" className="btn-ghost w-full">{t('ui.home.aWa')}</Link></section>
      {canMoney && data.outstanding !== null && <section className="space-y-3"><h2 className="text-xl font-semibold">{t('ui.home.money')}</h2>
        <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2"><Num label={t('ui.home.collection')} value={money(data.collected)} tone="text-brand-dark" /><Num label={t('ui.home.outstanding')} value={money(data.outstanding)} tone="text-red-700" /></div>
        <button className="btn-ghost w-full" onClick={() => setPayOpen(!payOpen)}>{t('ui.home.pay')}</button>
        {payOpen && <div className="card space-y-3"><select className="input" value={pay.customer} onChange={e => setPay({ ...pay, customer: e.target.value })}><option value="">{t('dash.customer')}…</option>{data.customers.filter(c => c.active).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <input className="input" type="number" inputMode="decimal" min={0} step="0.01" placeholder={t('dash.amount')} value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value })} />
          <select className="input" value={pay.method} onChange={e => setPay({ ...pay, method: e.target.value })}><option value="cash">{t('dash.cash')}</option><option value="upi">{t('dash.upi')}</option><option value="other">{t('dash.other')}</option></select>
          <button className="btn-primary w-full" onClick={() => void recordPayment()}>{t('save')}</button></div>}</section>}</>}</div>);
}
