import { useCallback, useEffect, useState } from 'react'; import { useTranslation } from 'react-i18next'; import { supabase } from '../lib/supabase'; import { useAuth } from '../lib/auth'; import { rupeesToPaise } from '../lib/logic';
import { ErrorBox, Field, Modal } from '../components/ui';
interface Prod { id: string; name: string; category: string | null; unit: 'ml' | 'packet'; packet_ml: number | null; price_paise: number; active: boolean; demo_batch_id: string | null }
const blank = { name: '', category: '', unit: 'ml', packet_ml: '', price: '' };
export default function Products() {
  const { t } = useTranslation(); const { businessId, role } = useAuth(); const canEdit = role !== 'worker';
  const [rows, setRows] = useState<Prod[]>([]); const [f, setF] = useState(blank); const [editId, setEditId] = useState<string | null>(null); const [open, setOpen] = useState(false); const [err, setErr] = useState('');
  const load = useCallback(async () => { const { data, error } = await supabase.from('products').select('*').order('name'); if (error) setErr(error.message); else setRows((data ?? []) as Prod[]); }, []);
  useEffect(() => { void load(); }, [load]);
  async function save() {
    setErr('');
    try {
      if (!f.name.trim()) throw new Error(t('ui.prod.eName'));
      const packet = f.unit === 'packet' && f.packet_ml ? Number(f.packet_ml) : null; if (packet !== null && (!Number.isInteger(packet) || packet <= 0)) throw new Error(t('ui.prod.ePacket'));
      const row = { name: f.name.trim(), category: f.category || null, unit: f.unit, packet_ml: packet, price_paise: rupeesToPaise(Number(f.price)) };
      const { error } = editId ? await supabase.from('products').update(row).eq('id', editId) : await supabase.from('products').insert({ ...row, business_id: businessId });
      if (error) throw new Error(error.code === '23505' ? t('ui.prod.eDup') : error.message);
      setOpen(false); setEditId(null); void load();
    } catch (e) { setErr((e as Error).message); }
  }
  async function toggle(p: Prod) { const { error } = await supabase.from('products').update({ active: !p.active }).eq('id', p.id); if (error) setErr(error.message); void load(); }
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (<div className="space-y-4"><div className="flex items-center justify-between gap-2"><h1 className="text-2xl font-bold">{t('ui.nav.products')}</h1>
      {canEdit && <button className="btn-primary shrink-0" onClick={() => { setEditId(null); setF(blank); setErr(''); setOpen(true); }}>+ {t('add')}</button>}</div>
    {!canEdit && <p className="card text-sm">{t('ui.prod.managersOnly')}</p>}{err && !open && <ErrorBox>{err}</ErrorBox>}
    {rows.length === 0 && <p className="card text-center text-neutral-600">{t('ui.prod.empty')}</p>}
    {rows.map(p => (<article key={p.id} className={`card space-y-2 ${p.active ? '' : 'opacity-70'}`}>
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h2 className="text-lg font-semibold">{p.name.replace('Demo: ', '')}{p.demo_batch_id && <span className="ml-2 rounded bg-amber-100 px-1.5 text-xs text-amber-800">DEMO</span>}</h2>
        <p className="text-sm text-neutral-600">{p.unit === 'ml' ? t('ui.stk.loose') : `${t('ui.stk.packets')}${p.packet_ml ? ` · ${p.packet_ml} ml` : ''}`}</p></div>
        <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-medium ${p.active ? 'bg-green-100 text-green-800' : 'bg-neutral-100 text-neutral-600'}`}>{p.active ? t('ui.prod.active') : t('ui.prod.inactive')}</span></div>
      <p className="text-xl font-bold">₹{(p.price_paise / 100).toFixed(2)} <span className="text-base font-normal text-neutral-600">{p.unit === 'ml' ? t('ui.prod.perL') : t('ui.prod.perP')}</span></p>
      {canEdit && <div className="grid grid-cols-2 gap-2"><button className="btn-ghost" onClick={() => { setEditId(p.id); setErr(''); setOpen(true); setF({ name: p.name, category: p.category ?? '', unit: p.unit, packet_ml: p.packet_ml ? String(p.packet_ml) : '', price: String(p.price_paise / 100) }); }}>{t('edit')}</button>
        <button className="btn-ghost" onClick={() => void toggle(p)}>{p.active ? t('deactivate') : t('activate')}</button></div>}</article>))}
    {open && canEdit && <Modal title={editId ? t('ui.prod.editT') : t('ui.prod.newT')} onClose={() => setOpen(false)} footer={<div className="space-y-2">{err && <ErrorBox>{err}</ErrorBox>}<button className="btn-primary w-full" onClick={() => void save()}>{t('save')}</button></div>}>
      <Field label={t('ui.prod.name')}><input className="input" value={f.name} onChange={set('name')} /></Field><Field label={t('ui.prod.category')}><input className="input" value={f.category} onChange={set('category')} /></Field>
      <Field label={t('ui.prod.type')}><select className="input" value={f.unit} onChange={set('unit')}><option value="ml">{t('ui.stk.loose')}</option><option value="packet">{t('ui.stk.packets')}</option></select></Field>
      {f.unit === 'packet' && <Field label={t('ui.prod.packetMl')}><input className="input" type="number" inputMode="numeric" min={1} step={1} value={f.packet_ml} onChange={set('packet_ml')} /></Field>}
      <Field label={f.unit === 'ml' ? t('ui.prod.priceL') : t('ui.prod.priceP')}><input className="input" type="number" inputMode="decimal" min={0} step="0.01" value={f.price} onChange={set('price')} /></Field></Modal>}</div>);
}
