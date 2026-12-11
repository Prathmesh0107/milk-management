import { useCallback, useEffect, useMemo, useState } from 'react'; import { Link } from 'react-router-dom'; import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { todayIST } from '../lib/supabase'; import { loadOutstanding } from '../lib/balances'; import { loadReportMonth } from '../lib/acctData';
import { formatRupees, monthLabel, monthPeriod, periodOf, shiftMonth } from '../lib/billing'; import { filterReport, reportRows, reportSummary } from '../lib/monthlyReport';
import { formatQtyShort, uiLang } from '../lib/ui'; import { ErrorBox } from '../components/ui';

type Cycle = 'all' | 'monthly' | 'daily';
/** Monthly Reports: customer-wise milk actually delivered in a month. Works with or without bills; a bill never changes the milk figures. */
export default function Reports() {
  const { t, i18n } = useTranslation(); const lang = uiLang(i18n.language); const today = todayIST();
  const [ym, setYm] = useState(periodOf(today)); const [cycle, setCycle] = useState<Cycle>('all'); const [q, setQ] = useState('');
  const [data, setData] = useState<Awaited<ReturnType<typeof loadReportMonth>> | null>(null); const [bal, setBal] = useState<Record<string, number>>({}); const [err, setErr] = useState('');
  const period = useMemo(() => monthPeriod(ym.year, ym.month), [ym]);
  const load = useCallback(async () => {
    setErr(''); setData(null);
    try { const [d, o] = await Promise.all([loadReportMonth(period), loadOutstanding()]); setData(d); setBal(o.perCustomer); } catch (e) { setErr((e as Error).message); }
  }, [period]);
  useEffect(() => { void load(); }, [load]);
  const all = useMemo(() => (data ? reportRows({ ...data, period, today, overallBalance: bal }) : []), [data, period, today, bal]);
  const rows = useMemo(() => filterReport(all, cycle, q), [all, cycle, q]); const sum = useMemo(() => reportSummary(rows), [rows]);
  const go = (by: number) => setYm(shiftMonth(ym.year, ym.month, by));
  const chips: [Cycle, string][] = [['all', t('ui.all')], ['monthly', t('ui.cust.fMonthly')], ['daily', t('ui.cust.fDaily')]];
  return (<div className="space-y-4">
    <h1 className="text-2xl font-bold">{t('ui.rep.title')}</h1>
    <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2">
      <button className="btn-ghost min-h-[48px] px-3" aria-label={t('ui.rep.prev')} onClick={() => go(-1)}><ChevronLeft size={22} aria-hidden /></button>
      <p className="text-center text-lg font-semibold" aria-live="polite">{monthLabel(ym.year, ym.month, lang)}</p>
      <button className="btn-ghost min-h-[48px] px-3" aria-label={t('ui.rep.next')} onClick={() => go(1)}><ChevronRight size={22} aria-hidden /></button></div>
    <div className="flex flex-wrap gap-2" role="group">{chips.map(([k, label]) => <button key={k} className={`${cycle === k ? 'btn-primary' : 'btn-ghost'} min-h-[44px] px-3`} aria-pressed={cycle === k} onClick={() => setCycle(k)}>{label}</button>)}</div>
    <input className="input" inputMode="search" placeholder={t('ui.rep.search')} value={q} onChange={e => setQ(e.target.value)} />
    {err && <ErrorBox>{err}</ErrorBox>}
    {!data && !err && <p className="card text-center text-neutral-600">{t('ui.rep.loading')}</p>}
    {data && (<>
      <section className="card space-y-3" aria-label={t('ui.rep.milkTotal')}>
        <div className="grid grid-cols-2 gap-3"><div><p className="text-xs text-neutral-600">{t('ui.rep.served')}</p><p className="text-3xl font-bold text-brand-dark">{sum.customersServed}</p></div>
          <div><p className="text-xs text-neutral-600">{t('ui.rep.listed')}</p><p className="text-3xl font-bold">{sum.customersListed}</p></div></div>
        <div className="space-y-1 border-t border-neutral-100 pt-2"><h2 className="text-sm font-semibold">{t('ui.rep.milkTotal')}</h2>
          {sum.products.length === 0 ? <p className="text-sm text-neutral-600">{t('ui.rep.noMilk')}</p> : sum.products.map(p => <div key={`${p.productId}|${p.unit}`} className="flex items-center justify-between gap-3"><span className="min-w-0 text-base">{p.productName.replace(/^Demo: /, '')}</span><strong className="shrink-0 text-xl">{formatQtyShort(p.qty, p.unit, lang)}</strong></div>)}
          {sum.products.length > 0 && <div className="grid grid-cols-2 gap-2 pt-1 text-sm text-neutral-700"><span>{t('ui.rep.loose')}: <strong>{formatQtyShort(sum.looseMl, 'ml', lang)}</strong></span><span>{t('ui.rep.packets')}: <strong>{sum.packets}</strong></span></div>}</div>
        <div className="grid grid-cols-3 gap-2 border-t border-neutral-100 pt-2"><div><p className="text-xs text-neutral-600">{t('ui.rep.dDays')}</p><p className="text-2xl font-bold text-green-700">{sum.deliveredDays}</p></div>
          <div><p className="text-xs text-neutral-600">{t('ui.rep.aDays')}</p><p className="text-2xl font-bold text-amber-700">{sum.absentDays}</p></div>
          <div><p className="text-xs text-neutral-600">{t('ui.rep.sDays')}</p><p className="text-2xl font-bold text-blue-700">{sum.skipDays}</p></div></div></section>
      {rows.length === 0 && <p className="card text-center text-neutral-600">{t('ui.rep.empty')}</p>}
      <ul className="space-y-2">{rows.map((r, i) => (<li key={r.customerId}><Link to={`/reports/${r.customerId}?y=${ym.year}&m=${ym.month}`} className="card block space-y-2 active:bg-neutral-50" aria-label={`${t('ui.rep.open')}: ${r.name}`}>
        <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="text-lg font-semibold"><span className="mr-2 text-sm font-normal text-neutral-400">{i + 1}</span>{r.name}</p>
          <p className="text-sm text-neutral-600">{r.cycle === 'monthly' ? t('ui.cust.monthlyC') : t('ui.cust.dailyC')}{r.active ? '' : ` · ${t('ui.cust.fInactive')}`}</p></div>
          <div className="shrink-0 text-right text-sm"><span className="text-green-700">{r.deliveredDays}</span> / <span className="text-amber-700">{r.absentDays}</span> / <span className="text-blue-700">{r.skipDays}</span></div></div>
        <p className="text-base">{r.zeroConsumption ? <span className="text-neutral-500">{t('ui.rep.noMilk')}</span> : r.products.map(p => `${p.productName.replace(/^Demo: /, '')} ${formatQtyShort(p.qty, p.unit, lang)}`).join(' · ')}</p>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-2 text-sm">
          {r.billTotalPaise !== null ? <><span>{t('ui.rep.bill')}: <strong>{formatRupees(r.billTotalPaise)}</strong></span><span>{t('ui.rep.paid')}: <strong>{formatRupees(r.paidPaise ?? 0)}</strong></span></> : r.cycle === 'monthly' ? <span className="text-neutral-500">{t('ui.rep.noBill')}</span> : <span />}
          {r.outstandingPaise !== null && <span className={r.outstandingPaise > 0 ? 'font-semibold text-red-700' : 'text-green-700'}>{t('ui.rep.due')}: {formatRupees(r.outstandingPaise)}</span>}</div>
      </Link></li>))}</ul></>)}
  </div>);
}
