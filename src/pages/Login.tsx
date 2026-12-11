import { useState, FormEvent } from 'react'; import { useTranslation } from 'react-i18next'; import { supabase } from '../lib/supabase';
export default function Login() {
  const { t } = useTranslation(); const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'login'|'register'|'forgot'>('login'); const [msg, setMsg] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault(); setMsg('');
    const r = mode === 'login' ? await supabase.auth.signInWithPassword({ email, password })
      : mode === 'register' ? await supabase.auth.signUp({ email, password })
      : await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
    if (r.error) setMsg(r.error.message); else if (mode !== 'login') setMsg(mode === 'register' ? 'Check your email to confirm, then log in.' : 'Password reset email sent.');
  }
  return (<main className="mx-auto flex min-h-screen max-w-sm items-center p-4"><form onSubmit={submit} className="card w-full space-y-3">
    <h1 className="text-2xl font-semibold text-brand">🥛 Milk Delivery</h1>
    <input className="input" type="email" required placeholder={t('email')} value={email} onChange={e => setEmail(e.target.value)} />
    {mode !== 'forgot' && <input className="input" type="password" required minLength={8} placeholder={t('password')} value={password} onChange={e => setPassword(e.target.value)} />}
    {msg && <p role="alert" className="text-sm text-red-600">{msg}</p>}
    <button className="btn-primary w-full">{mode === 'login' ? t('login') : mode === 'register' ? t('register') : 'Send reset link'}</button>
    <div className="flex justify-between text-sm text-brand-dark">
      <button type="button" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? t('register') : t('login')}</button>
      <button type="button" onClick={() => setMode('forgot')}>Forgot password?</button></div></form></main>);
}
