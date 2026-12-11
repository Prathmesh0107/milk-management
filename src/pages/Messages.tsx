import { useCallback, useEffect, useState } from 'react'; import { useTranslation } from 'react-i18next'; import { supabase } from '../lib/supabase'; import { useAuth } from '../lib/auth'; import { normalizePhone } from '../lib/logic';
import { formatMobile, formatQtyShort, longDate, uiLang } from '../lib/ui'; import { openWhatsApp, markSent, type WaLog } from '../lib/whatsapp'; import { ErrorBox } from '../components/ui';
interface Row extends WaLog { language: string; customers: { name: string; whatsapp: string }; delivery_records: { delivery_date: string; delivery_items: { actual_qty: number; unit: 'ml' | 'packet'; products: { name: string } }[] } }
export default function Messages() {
  const { t, i18n } = useTranslation(); const { session } = useAuth(); const lang = uiLang(i18n.language); const [rows, setRows] = useState<Row[]>([]); const [err, setErr] = useState(''); const [tab, setTab] = useState<'pending' | 'sent'>('pending');
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('whatsapp_logs').select('id,status,message,language,customers(name,whatsapp),delivery_records(delivery_date,delivery_items(actual_qty,unit,products(name)))').not('delivery_id', 'is', null).order('created_at', { ascending: false });   // monthly-bill messages (bill_id) live on the customer account, not here
    if (error) setErr(error.message); else setRows((data ?? []) as unknown as Row[]);
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function act(r: Row, kind: 'open' | 'sent') { setErr(''); try { if (kind === 'open') await openWhatsApp(r, r.customers.whatsapp); else await markSent(r, session!.user.id); void load(); } catch (e) { setErr((e as Error).message); } }
  const pending = rows.filter(r => r.status !== 'SENT'); const shown = tab === 'pending' ? pending : rows.filter(r => r.status === 'SENT');
  const label = (s: string) => (s === 'PENDING' ? t('ui.msg.stPending') : s === 'OPENED' ? t('ui.msg.stOpened') : t('ui.msg.stSent'));
  return (<div className="space-y-4"><h1 className="text-2xl font-bold">{t('ui.msg.title')}</h1>
    {pending.length > 0 && <p className="rounded-xl bg-amber-50 p-3 text-amber-900" role="status">{t('pendingMsgs', { n: pending.length })}</p>}
    <div className="grid grid-cols-2 gap-2" role="group">{(['pending', 'sent'] as const).map(k => <button key={k} aria-pressed={tab === k} className={tab === k ? 'btn-primary' : 'btn-ghost'} onClick={() => setTab(k)}>{k === 'pending' ? `${t('ui.msg.pendingTab')} (${pending.length})` : t('ui.msg.sentTab')}</button>)}</div>
    {err && <ErrorBox>{err}</ErrorBox>}{shown.length === 0 && <p className="card text-center text-neutral-600">{t('ui.msg.empty')}</p>}
    {shown.map(r => { const ok = !!normalizePhone(r.customers.whatsapp ?? ''); const milk = r.delivery_records.delivery_items.filter(i => i.actual_qty > 0).map(i => `${i.products.name.replace('Demo: ', '')} ${formatQtyShort(i.actual_qty, i.unit, lang)}`).join(' + ');
      return (<article key={r.id} className="card space-y-2"><div className="flex items-start justify-between gap-2"><h2 className="text-lg font-semibold">{r.customers.name}</h2>
        <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-medium ${r.status === 'SENT' ? 'bg-green-100 text-green-800' : r.status === 'OPENED' ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'}`}>{label(r.status)}</span></div>
        <dl className="space-y-0.5 text-base"><div>{t('ui.msg.date')}: {longDate(r.delivery_records.delivery_date, lang)}</div><div>{t('ui.msg.milk')}: {milk || '—'}</div><div>{t('ui.msg.number')}: {formatMobile(r.customers.whatsapp)}</div></dl>
        {r.status !== 'SENT' && <div className="grid gap-2 pt-1"><button className="btn-primary min-h-[56px] w-full text-lg" disabled={!ok} onClick={() => void act(r, 'open')}>{t('sendWa')}</button>
          <button className="btn-ghost w-full" onClick={() => void act(r, 'sent')}>{t('markSent')}</button>{!ok && <p className="text-sm text-red-700">{t('noWa')}</p>}</div>}</article>); })}</div>);
}
