import { useEffect, useState } from 'react'; import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'; import { useTranslation } from 'react-i18next';
import { BarChart3, Boxes, FlaskConical, Home, LogOut, MessageCircle, MoreHorizontal, Package, Truck, Users, type LucideIcon } from 'lucide-react';
import { supabase } from '../lib/supabase'; import { useAuth, type Role } from '../lib/auth'; import { MoreCtx } from '../lib/more'; import LanguageSelect from './LanguageSelect';
interface Item { to: string; icon: LucideIcon; k: string; roles: Role[] }
const ALL: Role[] = ['owner', 'admin', 'worker']; const MGR: Role[] = ['owner', 'admin'];   // UI convenience only - real access control is RLS
const MAIN: Item[] = [{ to: '/dashboard', icon: Home, k: 'home', roles: MGR }, { to: '/deliveries', icon: Truck, k: 'deliveries', roles: ALL },
  { to: '/customers', icon: Users, k: 'customers', roles: MGR }, { to: '/stock', icon: Boxes, k: 'stock', roles: MGR }];
const MORE: Item[] = [{ to: '/reports', icon: BarChart3, k: 'reports', roles: MGR }, { to: '/products', icon: Package, k: 'products', roles: MGR }, { to: '/whatsapp', icon: MessageCircle, k: 'whatsapp', roles: ALL }, { to: '/demo', icon: FlaskConical, k: 'demo', roles: ['owner'] }];

export default function Layout() {
  const { t, i18n } = useTranslation(); const { role, name, session } = useAuth(); const [open, setOpen] = useState(false); const { pathname } = useLocation();
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return; const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [open]);
  const ok = (i: Item) => role !== null && i.roles.includes(role); const main = MAIN.filter(ok), more = MORE.filter(ok);
  const side = ({ isActive }: { isActive: boolean }) => `flex min-h-[48px] items-center gap-3 rounded-xl px-3 text-base ${isActive ? 'bg-green-50 font-semibold text-brand-dark' : 'text-neutral-700 hover:bg-neutral-100'}`;
  const tab = (active: boolean) => `flex min-h-[60px] min-w-0 flex-col items-center justify-center gap-0.5 border-t-4 px-1 text-[13px] leading-tight ${active ? 'border-brand bg-green-50 font-semibold text-brand-dark' : 'border-transparent text-neutral-600'}`;
  const signOut = () => { void supabase.auth.signOut(); };
  const group = (title: string, items: Item[]) => items.length > 0 && (<div className="space-y-1"><p className="px-3 text-xs font-semibold uppercase tracking-wide text-neutral-500">{title}</p>
    {items.map(i => <NavLink key={i.to} to={i.to} className={side}><i.icon size={22} aria-hidden />{t(`ui.nav.${i.k}`)}</NavLink>)}</div>);
  return (<MoreCtx.Provider value={() => setOpen(true)}><div className="min-h-screen pt-safe md:flex">
    <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col gap-5 border-r border-neutral-200 bg-white p-4 md:flex">
      <p className="px-3 text-xl font-bold text-brand-dark">🥛 Milk Manager</p>
      <nav className="flex-1 space-y-5 overflow-y-auto" aria-label="Main">{group(t('ui.nav.daily'), main)}{group(t('ui.nav.manage'), more)}</nav>
      <div className="space-y-2 border-t border-neutral-200 pt-3"><p className="truncate px-1 text-sm text-neutral-600">{name} · {role ? t(`ui.role.${role}`) : ''}</p>
        <LanguageSelect className="w-full" /><button className="btn-ghost w-full justify-start" onClick={signOut}><LogOut size={20} aria-hidden />{t('ui.logout')}</button></div></aside>
    <div className="min-w-0 flex-1"><main className="mx-auto w-full max-w-3xl px-4 pb-nav pt-4 md:pb-8"><Outlet /></main></div>
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-neutral-200 bg-white pb-safe md:hidden">
      <div className="grid" style={{ gridTemplateColumns: `repeat(${main.length + 1}, minmax(0, 1fr))` }}>
        {main.map(i => <NavLink key={i.to} to={i.to} className={({ isActive }) => tab(isActive)}><i.icon size={24} aria-hidden /><span className="max-w-full truncate">{t(`ui.nav.${i.k}`)}</span></NavLink>)}
        <button type="button" className={tab(open)} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}><MoreHorizontal size={24} aria-hidden /><span>{t('ui.nav.more')}</span></button></div></nav>
    {open && (<div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label={t('ui.nav.more')}>
      <button className="absolute inset-0 bg-black/40" aria-label={t('ui.close')} onClick={() => setOpen(false)} />
      <div className="absolute inset-x-0 bottom-0 max-h-[85vh] space-y-4 overflow-y-auto rounded-t-2xl bg-white p-4 pb-safe md:inset-x-auto md:right-4 md:w-96 md:rounded-2xl">
        <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="text-sm text-neutral-500">{t('ui.account')}</p><p className="truncate text-lg font-semibold">{name}</p>
          <p className="truncate text-sm text-neutral-600">{role ? t(`ui.role.${role}`) : ''} · {session?.user.email}</p></div>
          <button className="btn-ghost shrink-0" onClick={() => setOpen(false)}>{t('ui.close')}</button></div>
        <div className="grid gap-2">{more.map(i => <Link key={i.to} to={i.to} className="btn-ghost justify-start"><i.icon size={22} aria-hidden />{t(`ui.nav.${i.k}`)}</Link>)}</div>
        <div><p className="mb-2 text-sm font-medium text-neutral-700">{t('ui.language')}</p><div className="grid grid-cols-3 gap-2">
          {([['en', 'English'], ['hi', 'हिन्दी'], ['mr', 'मराठी']] as const).map(([c, label]) => <button key={c} className={i18n.language === c ? 'btn-primary px-1' : 'btn-ghost px-1'}
            onClick={() => { void i18n.changeLanguage(c); localStorage.setItem('lang', c); }}>{label}</button>)}</div></div>
        <button className="btn-ghost w-full text-red-700" onClick={signOut}><LogOut size={20} aria-hidden />{t('ui.logout')}</button></div></div>)}
  </div></MoreCtx.Provider>);
}
