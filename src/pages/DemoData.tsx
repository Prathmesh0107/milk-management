import { useCallback, useEffect, useState } from 'react'; import { useTranslation } from 'react-i18next'; import { useAuth } from '../lib/auth';
import { loadDemo, removeDemo, hasActiveDemo } from '../lib/demo'; import { ErrorBox, InfoBox } from '../components/ui';
export default function DemoData() {
  const { t } = useTranslation(); const { businessId, role, session } = useAuth(); const [on, setOn] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [note, setNote] = useState('');
  const refresh = useCallback(async () => { if (businessId) setOn(await hasActiveDemo(businessId)); }, [businessId]);
  useEffect(() => { void refresh(); }, [refresh]);
  if (role !== 'owner') return <p className="card">{t('ui.demo.ownerOnly')}</p>;   // UI gate only; the RPCs enforce owner-only on the server
  async function run(kind: 'load' | 'remove') {
    if (!businessId) return; if (kind === 'remove' && !window.confirm(t('dash.demoConfirm'))) return;
    setBusy(true); setErr(''); setNote('');
    try {
      if (kind === 'load') await loadDemo(businessId, session!.user.id); else { const r = await removeDemo(businessId); if (!r.removed) throw new Error(r.reason ?? 'Nothing removed'); }
      setNote(kind === 'load' ? t('dash.demoOk') : t('dash.demoGone')); await refresh();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (<div className="space-y-4"><h1 className="text-2xl font-bold">{t('dash.demoTitle')}</h1>
    {on && <p className="inline-block rounded-full bg-amber-100 px-3 py-1 text-sm font-medium text-amber-800">{t('dash.demoOn')}</p>}
    <p className="text-neutral-700">{t('dash.demoText')}</p>{err && <ErrorBox>{err}</ErrorBox>}{note && <InfoBox>{note}</InfoBox>}
    <button className="btn-primary w-full" disabled={busy || on} onClick={() => void run('load')}>{t('dash.demoLoad')}</button>
    <button className="btn-ghost w-full" disabled={busy || !on} onClick={() => void run('remove')}>{t('dash.demoRemove')}</button></div>);
}
