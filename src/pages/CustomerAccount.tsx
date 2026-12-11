import { useCallback, useEffect, useMemo, useState } from 'react'; import { Link, useParams, useSearchParams } from 'react-router-dom'; import { useTranslation } from 'react-i18next';
import { ArrowLeft, ChevronLeft, ChevronRight, MessageCircle } from 'lucide-react';
import { todayIST } from '../lib/supabase'; import { useAuth } from '../lib/auth'; import { normalizePhone, waLink } from '../lib/logic'; import { markSent, markOpened } from '../lib/whatsapp';
import { buildBillMessage, buildCalendar, customerLedger, formatRupees, monthLabel, monthPeriod, parseRupees, payStatus, shiftMonth, validatePayment, weekdayMon0 } from '../lib/billing';
import { monthLedger, type LedgerRow } from '../lib/monthlyReport';
import { createBillLog, generateBill, loadAccount, previewBill, recordPayment, reversePayment, toPlans, type BillPreview, type BillRow } from '../lib/acctData';
import { formatMobile, formatQtyShort, longDate, uiLang } from '../lib/ui'; import { ErrorBox, Field, InfoBox, StatusBadge } from '../components/ui';

type Account = Awaited<ReturnType<typeof loadAccount>>;
const TONE: Record<string, string> = { green: 'bg-green-100 text-green-900', yellow: 'bg-amber-100 text-amber-900', blue: 'bg-blue-100 text-blue-900', grey: 'bg-neutral-200 text-neutral-500', neutral: 'bg-white text-neutral-700 border border-neutral-200' };
const KIND_TONE: Record<string, string> = { DELIVERED: 'green', ABSENT: 'yellow', CUSTOMER_SKIP: 'blue', PAUSED: 'grey', NOT_SCHEDULED: 'grey' };
const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `k${Date.now()}${Math.random().toString(36).slice(2)}`);

/** One customer, one month: calendar + every-date ledger (actual deliveries), the monthly bill (estimate until the month closes) and the khata of payments. */
export default function CustomerAccount() {
  const { customerId = '' } = useParams(); const [sp, setSp] = useSearchParams(); const { t, i18n } = useTranslation(); const lang = uiLang(i18n.language);
  const { businessId, session } = useAuth(); const today = todayIST(); const now = { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
  const y = Number(sp.get('y')) || now.year; const m = Number(sp.get('m')) || now.month; const period = useMemo(() => { try { return monthPeriod(y, m); } catch { return monthPeriod(now.year, now.month); } }, [y, m, now.year, now.month]);
  const [acct, setAcct] = useState<Account | null>(null); const [preview, setPreview] = useState<BillPreview | null>(null); const [previewErr, setPreviewErr] = useState(''); const [err, setErr] = useState(''); const [note, setNote] = useState('');
  const [day, setDay] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [amt, setAmt] = useState(''); const [method, setMethod] = useState<'cash' | 'upi' | 'other'>('cash'); const [paidOn, setPaidOn] = useState(today); const [ref, setRef] = useState(''); const [key, setKey] = useState(newKey());
  const [revId, setRevId] = useState<string | null>(null); const [why, setWhy] = useState('');
  const money = formatRupees;

  const load = useCallback(async () => {
    setErr(''); setPreview(null); setPreviewErr('');
    try {
      const a = await loadAccount(customerId, period); setAcct(a);
      if (a.customer?.billing_cycle === 'monthly' && !a.bills.some(b => b.bill_month === period.start && b.status === 'ACTIVE')) {
        try { setPreview(await previewBill(customerId, period)); } catch (e) { setPreviewErr((e as Error).message); }
      }
    } catch (e) { setErr((e as Error).message); }
  }, [customerId, period]);
  useEffect(() => { void load(); }, [load]);

  const c = acct?.customer ?? null; const plans = useMemo(() => toPlans(c?.customer_product_plans ?? []), [c]);
  const cal = useMemo(() => buildCalendar({ period, recs: acct?.recs ?? [], plans, pausedFrom: c?.paused_from ?? null, today }), [acct, c, plans, period, today]);
  const ledger = useMemo(() => monthLedger({ period, recs: acct?.recs ?? [], items: acct?.items ?? [], plans, pausedFrom: c?.paused_from ?? null, today }), [acct, c, plans, period, today]);
  const bill: BillRow | null = acct?.bills.find(b => b.bill_month === period.start && b.status === 'ACTIVE') ?? null;
  const billPays = (acct?.payments ?? []).filter(p => bill && p.bill_id === bill.id); const paid = billPays.filter(p => !p.reversed).reduce((s, p) => s + p.amount_paise, 0);
  const balance = bill ? bill.total_paise - paid : 0;
  const summaries = (acct?.bills ?? []).filter(b => b.status === 'ACTIVE').map(b => ({ month: b.bill_month, totalPaise: b.total_paise, status: b.status, paidPaise: (acct?.payments ?? []).filter(p => p.bill_id === b.id && !p.reversed).reduce((s, p) => s + p.amount_paise, 0) }));
  const ledgerTotals = customerLedger(summaries, period.start);
  const otherPays = (acct?.payments ?? []).filter(p => p.bill_id === null);
  const counts = useMemo(() => ({ d: ledger.filter(r => r.kind === 'DELIVERED').length, a: ledger.filter(r => r.kind === 'ABSENT').length, s: ledger.filter(r => r.kind === 'CUSTOMER_SKIP').length }), [ledger]);
  const sel: LedgerRow | undefined = ledger.find(r => r.date === day);
  const setMonth = (by: number) => { const n = shiftMonth(period.year, period.month, by); setSp({ y: String(n.year), m: String(n.month) }); setDay(null); setNote(''); };
  const qty = (x: { qty: number; unit: 'ml' | 'packet' }) => formatQtyShort(x.qty, x.unit, lang); const nm = (s: string) => s.replace(/^Demo: /, '');
  const kindLabel = (k: string) => (k === 'NO_RECORD' ? t('ui.acct.noRecord') : k === 'NOT_SCHEDULED' ? t('ui.acct.notScheduled') : k === 'UPCOMING' ? t('ui.acct.upcoming') : t(`status.${k}`));

  async function run(fn: () => Promise<void>) { setErr(''); setNote(''); setBusy(true); try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } }
  const doGenerate = () => run(async () => { const r = await generateBill(customerId, period); setNote(r.created ? t('ui.acct.generated') : t('ui.acct.exists')); await load(); });
  const doPay = () => run(async () => {
    if (!bill) return; const paise = parseRupees(amt);
    try { if (paise === null) throw new Error('bad'); validatePayment(paise, balance); } catch { throw new Error(t('ui.acct.badAmount', { max: money(balance) })); }
    const r = await recordPayment({ billId: bill.id, amountPaise: paise, method, paidOn, reference: ref.trim(), key });
    setNote(r.duplicate ? t('ui.acct.payDupe') : t('ui.acct.paySaved')); setAmt(''); setRef(''); setKey(newKey()); await load();
  });
  const doReverse = () => run(async () => { if (!revId || !why.trim()) return; await reversePayment(revId, why.trim()); setRevId(null); setWhy(''); await load(); });

  // ---- bill WhatsApp: the text is built from the SAVED bill and the SAVED payments only ----
  const msg = useMemo(() => (bill && c ? buildBillMessage({ customerName: c.name, year: period.year, month: period.month, method: bill.method,
    items: bill.monthly_bill_items.filter(i => i.qty > 0).map(i => ({ name: i.product_name ?? '?', qty: i.qty, unit: i.unit })), subscriptionPaise: bill.subscription_paise, totalPaise: bill.total_paise, paidPaise: paid, balancePaise: balance }, c.language) : ''), [bill, c, period, paid, balance]);
  const log = (acct?.logs ?? []).find(l => l.bill_id === bill?.id && l.message === msg) ?? null; const number = c ? normalizePhone(c.whatsapp ?? '') : null;
  const doWhatsApp = () => { if (!bill || !c || !number || !businessId) return; setErr(''); setNote('');
    window.open(waLink(number, msg), '_blank', 'noopener');                       // open inside the tap; status below becomes OPENED, never SENT
    void run(async () => { const l = log ?? await createBillLog({ businessId, billId: bill.id, customerId: c.id, language: c.language, message: msg }); await markOpened({ id: l.id, status: l.status, message: l.message }); await load(); }); };
  const doSent = () => run(async () => { if (!log) return; await markSent({ id: log.id, status: log.status, message: log.message }, session!.user.id); await load(); });

  const first = weekdayMon0(period.start); const wd = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(lang === 'en' ? 'en-IN' : `${lang}-IN`, { weekday: 'narrow', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + i))));
  const period2 = `${longDate(period.start, lang).replace(/^[^,]*, /, '')} – ${longDate(period.end, lang).replace(/^[^,]*, /, '')}`;
  const lineRows = (ls: { name: string; qty: number; unit: 'ml' | 'packet'; rate: number; amount: number | null }[]) => ls.map((l, i) => (
    <div key={i} className="flex items-start justify-between gap-3 border-b border-neutral-100 py-2 last:border-0"><div className="min-w-0"><p className="font-medium">{nm(l.name)}</p><p className="text-sm text-neutral-600">{qty(l)} × {money(l.rate)}{l.unit === 'ml' ? '/L' : '/pkt'}</p></div>{l.amount !== null && <strong className="shrink-0 text-lg">{money(l.amount)}</strong>}</div>));

  if (err && !acct) return <div className="space-y-3"><Link className="btn-ghost" to="/reports"><ArrowLeft size={18} aria-hidden />{t('ui.acct.back')}</Link><ErrorBox>{err}</ErrorBox></div>;
  if (!acct) return <p className="card text-center text-neutral-600">{t('ui.rep.loading')}</p>;
  if (!c) return <div className="space-y-3"><Link className="btn-ghost" to="/reports"><ArrowLeft size={18} aria-hidden />{t('ui.acct.back')}</Link><ErrorBox>{t('ui.acct.loadFail')}</ErrorBox></div>;
  const isMonthly = c.billing_cycle === 'monthly'; const blocked = preview ? preview.is_estimate || preview.pending_days > 0 || preview.total_paise <= 0 : true;

  return (<div className="space-y-4">
    <Link className="btn-ghost min-h-[44px] px-3" to="/reports"><ArrowLeft size={18} aria-hidden />{t('ui.acct.back')}</Link>
    <section className="card space-y-1"><h1 className="break-words text-2xl font-bold">{c.name}</h1>
      <p className="text-sm text-neutral-600">{isMonthly ? t('ui.cust.monthlyC') : t('ui.cust.dailyC')} · {c.billing_method === 'fixed' ? t('ui.acct.mFixed') : t('ui.acct.mActual')} · {formatMobile(c.phone)}</p>
      <Link className="text-sm font-medium text-brand-dark underline" to="/customers">{t('ui.nav.customers')}</Link></section>
    <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2">
      <button className="btn-ghost min-h-[48px] px-3" aria-label={t('ui.rep.prev')} onClick={() => setMonth(-1)}><ChevronLeft size={22} aria-hidden /></button>
      <p className="text-center text-lg font-semibold" aria-live="polite">{monthLabel(period.year, period.month, lang)}</p>
      <button className="btn-ghost min-h-[48px] px-3" aria-label={t('ui.rep.next')} onClick={() => setMonth(1)}><ChevronRight size={22} aria-hidden /></button></div>
    {err && <ErrorBox>{err}</ErrorBox>}{note && <InfoBox>{note}</InfoBox>}

    <div className="grid grid-cols-3 gap-2"><div className="card p-3"><p className="text-xs text-neutral-600">{t('ui.rep.dDays')}</p><p className="text-3xl font-bold text-green-700">{counts.d}</p></div>
      <div className="card p-3"><p className="text-xs text-neutral-600">{t('ui.rep.aDays')}</p><p className="text-3xl font-bold text-amber-700">{counts.a}</p></div>
      <div className="card p-3"><p className="text-xs text-neutral-600">{t('ui.rep.sDays')}</p><p className="text-3xl font-bold text-blue-700">{counts.s}</p></div></div>

    <section className="card space-y-2" aria-label={t('ui.acct.calendar')}><h2 className="font-semibold">{t('ui.acct.calendar')}</h2>
      <div className="grid grid-cols-7 gap-1 text-center text-xs text-neutral-500">{wd.map((w, i) => <span key={i}>{w}</span>)}</div>
      <div className="grid grid-cols-7 gap-1">{Array.from({ length: first }, (_, i) => <span key={`b${i}`} />)}{cal.map(d => (
        <button key={d.date} type="button" aria-label={`${d.day}: ${kindLabel(d.kind)}`} aria-pressed={day === d.date} onClick={() => setDay(d.date)}
          className={`min-h-[44px] rounded-lg text-base font-semibold ${TONE[d.tone]} ${day === d.date ? 'ring-2 ring-brand-dark' : ''}`}>{d.day}</button>))}</div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-neutral-600"><span className="text-green-800">■ {t('status.DELIVERED')}</span><span className="text-amber-800">■ {t('status.ABSENT')}</span><span className="text-blue-800">■ {t('status.CUSTOMER_SKIP')}</span></div></section>

    {sel && <section className="card space-y-2 ring-2 ring-brand/40" aria-label={t('ui.acct.dayDetail')}>
      <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">{longDate(sel.date, lang)}</h2><span className="shrink-0 rounded-full bg-neutral-100 px-3 py-1 text-sm">{kindLabel(sel.kind)}</span></div>
      {sel.planned.length > 0 && <p className="text-sm text-neutral-600">{t('ui.acct.planned')}: {sel.planned.map(p => `${nm(p.productName)} ${qty(p)}`).join(' · ')}</p>}
      {sel.actual.length > 0 && <p className="text-base">{t('ui.acct.actual')}: <strong>{sel.actual.map(p => `${nm(p.productName)} ${qty(p)}`).join(' · ')}</strong></p>}
      {sel.deliveredAt && <p className="text-sm text-neutral-600">{t('ui.cust.deliveryTime')}: {new Intl.DateTimeFormat(lang === 'en' ? 'en-IN' : `${lang}-IN`, { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(sel.deliveredAt))}</p>}
      {sel.workerName && <p className="text-sm text-neutral-600">{t('ui.cust.deliveryWorker')}: {sel.workerName}</p>}
      {sel.note && <p className="rounded-lg bg-neutral-50 p-2 text-sm">{t('ui.cust.deliveryNote')}: {sel.note}</p>}</section>}

    <section className="space-y-2"><h2 className="font-semibold">{t('ui.acct.ledger')}</h2>
      <div className="card divide-y divide-neutral-100 p-0">{ledger.map(r => { const shown = r.actual.length ? r.actual : r.planned; return (
        <button key={r.date} type="button" onClick={() => setDay(r.date)} className="flex min-h-[52px] w-full items-center gap-3 px-3 py-2 text-left active:bg-neutral-50">
          <span className="w-8 shrink-0 text-lg font-bold tabular-nums">{r.day}</span>
          <span className={`min-w-0 flex-1 text-sm ${r.actual.length ? 'text-neutral-900' : 'text-neutral-500'}`}>{shown.length ? shown.map(p => `${nm(p.productName)} ${qty(p)}`).join(' · ') : '—'}</span>
          {['DELIVERED', 'ABSENT', 'CUSTOMER_SKIP', 'PAUSED', 'NOT_VISITED', 'PENDING'].includes(r.kind) ? <StatusBadge status={r.kind} /> : <span className="shrink-0 text-xs text-neutral-500">{kindLabel(r.kind)}</span>}</button>); })}</div></section>

    <section className="card space-y-3" aria-label={t('ui.acct.billTitle')}><h2 className="text-lg font-semibold">{t('ui.acct.billTitle')} — {monthLabel(period.year, period.month, lang)}</h2>
      {!isMonthly && <p className="text-sm text-neutral-700">{t('ui.acct.dailyNoBill')}</p>}
      {isMonthly && bill && (<>
        <p className="text-sm text-neutral-600">{t('ui.acct.method')}: {bill.method === 'fixed' ? t('ui.acct.mFixed') : t('ui.acct.mActual')} · {t('ui.acct.period')}: {period2}</p>
        <div>{lineRows(bill.monthly_bill_items.filter(i => i.qty > 0).map(i => ({ name: i.product_name ?? '?', qty: i.qty, unit: i.unit, rate: i.rate_paise, amount: bill.method === 'actual' ? i.amount_paise : null })))}</div>
        {bill.method === 'fixed' && bill.subscription_paise !== null && <div className="flex justify-between"><span>{t('ui.acct.sub')}</span><strong>{money(bill.subscription_paise)}</strong></div>}
        <div className="flex items-center justify-between border-t border-neutral-200 pt-2"><span className="text-lg">{t('ui.acct.total')}</span><strong className="text-3xl text-brand-dark">{money(bill.total_paise)}</strong></div>
        <p className="text-xs text-neutral-500">{t('ui.acct.frozen')}</p></>)}
      {isMonthly && !bill && previewErr && <ErrorBox>{/No monthly subscription/.test(previewErr) ? t('ui.acct.noSub') : previewErr}</ErrorBox>}
      {isMonthly && !bill && preview && (<>
        {preview.is_estimate && <div className="rounded-xl bg-amber-50 p-3 text-amber-900" role="status"><strong>{t('ui.acct.estimate')}</strong> — {t('ui.acct.estNote')}</div>}
        <p className="text-sm text-neutral-600">{t('ui.acct.method')}: {preview.billing_method === 'fixed' ? t('ui.acct.mFixed') : t('ui.acct.mActual')} · {t('ui.acct.period')}: {period2}</p>
        <div>{lineRows(preview.lines.map(l => ({ name: l.product_name, qty: l.qty, unit: l.unit, rate: l.rate_paise, amount: preview.billing_method === 'actual' ? l.amount_paise : null })))}</div>
        {preview.billing_method === 'fixed' && preview.subscription_paise !== null && <div className="flex justify-between"><span>{t('ui.acct.sub')}</span><strong>{money(preview.subscription_paise)}</strong></div>}
        <div className="flex items-center justify-between border-t border-neutral-200 pt-2"><span className="text-lg">{t('ui.acct.total')}{preview.is_estimate ? ` (${t('ui.acct.estimate')})` : ''}</span><strong className="text-3xl">{money(preview.total_paise)}</strong></div>
        {!preview.is_estimate && preview.pending_days > 0 && <ErrorBox>{t('ui.acct.pendingBlock', { n: preview.pending_days })}</ErrorBox>}
        {!preview.is_estimate && preview.total_paise <= 0 && <p className="text-sm text-neutral-600">{t('ui.acct.nothing')}</p>}
        <button className="btn-primary min-h-[56px] w-full text-lg" disabled={busy || blocked} onClick={() => void doGenerate()}>{busy ? t('ui.acct.generating') : t('ui.acct.generate')}</button></>)}
    </section>

    {isMonthly && bill && (<section className="card space-y-3" aria-label={t('ui.acct.khata')}><h2 className="text-lg font-semibold">{t('ui.acct.khata')}</h2>
      <div className="grid grid-cols-3 gap-2 text-center"><div><p className="text-xs text-neutral-600">{t('ui.acct.billed')}</p><p className="text-xl font-bold">{money(bill.total_paise)}</p></div>
        <div><p className="text-xs text-neutral-600">{t('ui.acct.paidTotal')}</p><p className="text-xl font-bold text-green-700">{money(paid)}</p></div>
        <div><p className="text-xs text-neutral-600">{t('ui.acct.outstanding')}</p><p className={`text-xl font-bold ${balance > 0 ? 'text-red-700' : 'text-green-700'}`}>{money(balance)}</p></div></div>
      <p className="text-center text-sm font-medium" data-testid="pay-status">{t(`ui.acct.s${payStatus(bill.total_paise, paid)}`)}</p>
      {ledgerTotals.previousUnpaid > 0 && <p className="rounded-xl bg-red-50 p-3 text-red-800">{t('ui.acct.prevUnpaid')}: <strong>{money(ledgerTotals.previousUnpaid)}</strong></p>}
      <h3 className="text-sm font-semibold">{t('ui.acct.statement')}</h3>
      {billPays.length === 0 ? <p className="text-sm text-neutral-600">{t('ui.acct.noPays')}</p> : <ul className="divide-y divide-neutral-100">{billPays.map((p, i) => (
        <li key={p.id} className="space-y-1 py-2"><div className="flex items-center justify-between gap-2"><span className={p.reversed ? 'text-neutral-400 line-through' : ''}>#{i + 1} · {longDate(p.paid_on, lang)}</span><strong className={p.reversed ? 'text-neutral-400 line-through' : ''}>{money(p.amount_paise)}</strong></div>
          <p className="text-sm text-neutral-600">{t(`ui.acct.${p.method}`)}{p.reference ? ` · ${p.reference}` : ''}{p.reversed ? ` · ${t('ui.acct.reversed')}: ${p.reason ?? ''}` : ''}</p>
          {!p.reversed && (revId === p.id ? <div className="space-y-2"><Field label={t('ui.acct.reverseWhy')}><input className="input" value={why} onChange={e => setWhy(e.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-2"><button className="btn-ghost" onClick={() => { setRevId(null); setWhy(''); }}>{t('ui.close')}</button><button className="btn-primary" disabled={busy || !why.trim()} onClick={() => void doReverse()}>{t('ui.acct.reverse')}</button></div></div>
            : <button className="btn-ghost min-h-[44px] px-3 text-sm" onClick={() => setRevId(p.id)}>{t('ui.acct.reverse')}</button>)}</li>))}</ul>}
      {balance > 0 && <div className="space-y-3 border-t border-neutral-200 pt-3"><h3 className="font-semibold">{t('ui.acct.addPay')}</h3>
        <Field label={t('ui.acct.amount')}><input className="input text-xl" inputMode="decimal" value={amt} onChange={e => setAmt(e.target.value)} /></Field>
        <button type="button" className="btn-ghost w-full" onClick={() => setAmt(String(balance / 100))}>{t('ui.acct.payFull')}: {money(balance)}</button>
        <div className="grid grid-cols-3 gap-2" role="group">{(['cash', 'upi', 'other'] as const).map(k => <button key={k} aria-pressed={method === k} className={method === k ? 'btn-primary' : 'btn-ghost'} onClick={() => setMethod(k)}>{t(`ui.acct.${k}`)}</button>)}</div>
        <Field label={t('ui.acct.payDate')}><input className="input" type="date" max={today} value={paidOn} onChange={e => setPaidOn(e.target.value)} /></Field>
        <Field label={t('ui.acct.ref')}><input className="input" value={ref} onChange={e => setRef(e.target.value)} /></Field>
        <button className="btn-primary min-h-[56px] w-full text-lg" disabled={busy || !amt} onClick={() => void doPay()}>{t('ui.acct.savePay')}</button></div>}
      <div className="space-y-2 border-t border-neutral-200 pt-3">
        <button className="btn-primary min-h-[56px] w-full text-lg" disabled={busy || !number} onClick={doWhatsApp}><MessageCircle size={22} aria-hidden />{t('ui.acct.wa')}</button>
        {!number && <p className="text-sm text-red-700">{t('ui.acct.waNoNumber')}</p>}
        {log && <p className="text-center text-sm text-neutral-700" data-testid="wa-state">{log.status === 'SENT' ? t('ui.acct.waDone') : log.status === 'OPENED' ? t('ui.acct.waOpened') : t('ui.acct.waPending')}</p>}
        {log && log.status !== 'SENT' && <button className="btn-ghost w-full" disabled={busy} onClick={() => void doSent()}>{t('ui.acct.waSent')}</button>}</div>
    </section>)}

    {otherPays.length > 0 && <section className="card space-y-2"><h3 className="text-sm font-semibold">{t('ui.acct.otherPays')}</h3><ul className="divide-y divide-neutral-100">{otherPays.map(p => (
      <li key={p.id} className="flex items-center justify-between gap-2 py-2"><span className={p.reversed ? 'text-neutral-400 line-through' : ''}>{longDate(p.paid_on, lang)} · {t(`ui.acct.${p.method}`)}</span><strong className={p.reversed ? 'text-neutral-400 line-through' : ''}>{money(p.amount_paise)}</strong></li>))}</ul></section>}
  </div>);
}
