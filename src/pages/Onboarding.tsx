import { useState, FormEvent } from 'react'; import { supabase } from '../lib/supabase'; import { useAuth } from '../lib/auth';
export default function Onboarding() {
  const { refresh } = useAuth(); const [biz, setBiz] = useState(''); const [me, setMe] = useState(''); const [err, setErr] = useState('');
  async function go(e: FormEvent) { e.preventDefault(); const { error } = await supabase.rpc('create_business', { p_name: biz, p_owner_name: me });
    if (error) setErr(error.message); else await refresh(); }
  return (<main className="mx-auto flex min-h-screen max-w-sm items-center p-4"><form onSubmit={go} className="card w-full space-y-3">
    <h1 className="text-xl font-semibold">Set up your business</h1>
    <input className="input" required placeholder="Business name" value={biz} onChange={e => setBiz(e.target.value)} />
    <input className="input" required placeholder="Your name" value={me} onChange={e => setMe(e.target.value)} />
    {err && <p role="alert" className="text-sm text-red-600">{err}</p>}<button className="btn-primary w-full">Create business</button></form></main>);
}
