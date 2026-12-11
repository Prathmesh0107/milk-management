import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js'; import { supabase } from './supabase';
export type Role = 'owner'|'admin'|'worker';
interface Ctx { session: Session|null; loading: boolean; businessId: string|null; role: Role|null; name: string; refresh: () => Promise<void>; }
const C = createContext<Ctx | null>(null);
export function useAuth(): Ctx { const v = useContext(C); if (!v) throw new Error('useAuth must be used inside AuthProvider'); return v; }
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session|null>(null); const [loading, setLoading] = useState(true);
  const [m, setM] = useState<{business_id:string; role:Role; full_name:string}|null>(null);
  const loadMember = async (s: Session|null) => {
    if (!s) return setM(null);
    const { data } = await supabase.from('business_members').select('business_id, role, full_name').eq('user_id', s.user.id).eq('active', true).limit(1).maybeSingle();
    setM(data as { business_id: string; role: Role; full_name: string } | null);
  };
  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => { setSession(data.session); await loadMember(data.session); setLoading(false); });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { setSession(s); setTimeout(() => { void loadMember(s); }, 0); });
    return () => sub.subscription.unsubscribe();
  }, []);
  return <C.Provider value={{ session, loading, businessId: m?.business_id ?? null, role: m?.role ?? null, name: m?.full_name ?? '',
    refresh: () => loadMember(session) }}>{children}</C.Provider>;
}
