'use client';

import { useState } from 'react';
import { Eye, EyeOff, Loader2, ShieldCheck, ArrowLeft, LockKeyhole } from 'lucide-react';
import { CodeInput, SetupApp, RecoveryCodes } from '@/components/auth/TwoFactorBits';

type Step = 'password' | 'verify' | 'setup' | 'codes' | 'change';

/**
 * Sign-in: password, then, when the account has two-step sign-in, the 6-digit code from the
 * authenticator app. An account an admin requires to use it is walked through setting it up here.
 */
export default function LoginPage() {
  const [step, setStep] = useState<Step>('password');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [setup, setSetup] = useState<{ qr: string; secret: string; account: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [mustChange, setMustChange] = useState(false);
  const [newPw, setNewPw] = useState('');
  const [newPw2, setNewPw2] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  /** Did the browser keep the session? Over plain http it silently drops a Secure cookie. */
  const enter = async () => {
    const me = await fetch('/api/auth/me', { cache: 'no-store' }).catch(() => null);
    if (!me?.ok) {
      setError(window.location.protocol === 'http:'
        ? 'Signed in, but this browser did not keep the session. The portal is open over http: use the https address, or set AUTH_COOKIE_SECURE=false on the server.'
        : 'Signed in, but this browser did not keep the session. Check that cookies are allowed for this site.');
      return;
    }
    // A full page load: the first dashboard request carries the new cookie and nothing stale is reused
    window.location.assign('/dashboard');
  };

  const post = async (url: string, body: object) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { res, data: await res.json().catch(() => ({})) };
  };

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setLoading(true);
    try {
      const website = new FormData(e.currentTarget as HTMLFormElement).get('website') ?? '';
      const { res, data } = await post('/api/auth/login', { username, password, website });
      if (!res.ok) { setError(data.error || 'Invalid username or password'); return; }
      setPassword('');
      if (data.mustChangePassword) { setStep('change'); return; }
      if (data.twoFactor === 'verify') { setStep('verify'); return; }
      if (data.twoFactor === 'setup') { setSetup({ qr: data.qr, secret: data.secret, account: data.account }); setStep('setup'); return; }
      await enter();
    } catch { setError('Network error. Please try again.'); } finally { setLoading(false); }
  };

  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setLoading(true);
    try {
      const { res, data } = await post('/api/auth/2fa/login', { code, recovery });
      if (!res.ok) {
        if (data.restart) { setStep('password'); setCode(''); setRecovery(false); }
        setError(data.error || 'That code is not right.');
        return;
      }
      if (data.recoveryCodes?.length) { setCodes(data.recoveryCodes); setMustChange(!!data.mustChangePassword); setStep('codes'); return; }
      if (data.mustChangePassword) { setStep('change'); return; }
      await enter();
    } catch { setError('Network error. Please try again.'); } finally { setLoading(false); }
  };

  const submitChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPw !== newPw2) { setError('The two passwords do not match.'); return; }
    setError(''); setLoading(true);
    try {
      const { res, data } = await post('/api/auth/password', { password: newPw });
      if (!res.ok) {
        if (data.restart) { setStep('password'); setNewPw(''); setNewPw2(''); }
        setError(data.error || 'That did not work.');
        return;
      }
      setNewPw(''); setNewPw2('');
      await enter();
    } catch { setError('Network error. Please try again.'); } finally { setLoading(false); }
  };

  const back = () => { setStep('password'); setCode(''); setRecovery(false); setError(''); };
  const field = 'w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-500';
  const primary = 'w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-200';

  const title = { password: 'Sign in', verify: 'Enter your code', setup: 'Set up two-step sign-in', codes: 'Save your recovery codes', change: 'Choose a new password' }[step];
  const subtitle = {
    password: 'Use the username and password your admin gave you.',
    verify: recovery ? 'Type one of the recovery codes you saved when you set up the app.' : 'Open your authenticator app and type the 6-digit code it shows for this portal.',
    setup: 'Your admin requires a code from your phone as well as your password. This takes a minute.',
    codes: 'Two-step sign-in is on.',
    change: 'Your password appears in a public list of leaked passwords, so attackers can guess it. Choose a new one to continue.',
  }[step];

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-slate-50">
      <aside className="hidden lg:flex flex-col justify-between bg-gradient-to-br from-indigo-700 via-indigo-600 to-violet-600 p-12 text-white">
        <div className="flex items-center gap-2.5 text-lg font-semibold"><LockKeyhole className="w-6 h-6" aria-hidden />TMC Portal</div>
        <div>
          <p className="text-3xl font-semibold leading-tight">Listings, orders and results in one place.</p>
          <p className="mt-3 text-indigo-100">Each person sees only the pages their admin gave them.</p>
        </div>
        <p className="flex items-center gap-2 text-sm text-indigo-100"><ShieldCheck className="w-4 h-4" aria-hidden />Protected with two-step sign-in</p>
      </aside>

      <main className="flex items-center justify-center p-6">
        <div className={`w-full ${step === 'setup' || step === 'codes' ? 'max-w-lg' : 'max-w-sm'}`}>
          <div className="lg:hidden flex items-center gap-2 mb-8 text-slate-900 font-semibold"><LockKeyhole className="w-5 h-5 text-indigo-600" aria-hidden />TMC Portal</div>
          {step !== 'password' && step !== 'codes' && step !== 'change' && (
            <button type="button" onClick={back} className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900">
              <ArrowLeft className="w-4 h-4" aria-hidden />Back
            </button>
          )}
          <h1 className="text-2xl font-semibold text-slate-900">{title}</h1>
          <p className="mt-1.5 text-sm text-slate-600">{subtitle}</p>

          {error && <p role="alert" className="mt-5 rounded-xl bg-rose-50 ring-1 ring-rose-200 px-4 py-3 text-sm text-rose-800">{error}</p>}

          {step === 'password' && (
            <form onSubmit={submitPassword} className="mt-6 space-y-4">
              {/* Bot trap: hidden from people and screen readers; a filled-in value means an automated sign-in */}
              <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="absolute -left-[9999px] w-px h-px opacity-0" />
              <div>
                <label htmlFor="username" className="block text-sm font-medium text-slate-700 mb-1.5">Username</label>
                <input id="username" className={field} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required />
              </div>
              <div>
                <label htmlFor="password" className="block text-sm font-medium text-slate-700 mb-1.5">Password</label>
                <div className="relative">
                  <input id="password" type={showPassword ? 'text' : 'password'} className={`${field} pr-11`} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
                  <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 px-3 text-slate-400 hover:text-slate-700">
                    {showPassword ? <EyeOff className="w-4 h-4" aria-hidden /> : <Eye className="w-4 h-4" aria-hidden />}
                  </button>
                </div>
              </div>
              <button type="submit" disabled={loading} className={primary}>{loading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}{loading ? 'Signing in…' : 'Sign in'}</button>
              <p className="text-xs text-slate-500 text-center">Forgot your password or lost your phone? Ask an admin to reset it.</p>
            </form>
          )}

          {step === 'verify' && (
            <form onSubmit={submitCode} className="mt-6 space-y-4">
              <CodeInput value={code} onChange={setCode} recovery={recovery} autoFocus />
              <button type="submit" disabled={loading || (!recovery && code.length !== 6) || (recovery && code.length < 10)} className={primary}>
                {loading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}Verify
              </button>
              <button type="button" onClick={() => { setRecovery((v) => !v); setCode(''); setError(''); }} className="w-full text-sm font-medium text-indigo-700 hover:text-indigo-900">
                {recovery ? 'Use the code from my app instead' : 'Lost your phone? Use a recovery code'}
              </button>
            </form>
          )}

          {step === 'setup' && setup && (
            <form onSubmit={submitCode} className="mt-6 space-y-5">
              <SetupApp {...setup} />
              <div>
                <label htmlFor="code" className="block text-sm font-medium text-slate-700 mb-1.5">Code from the app</label>
                <CodeInput value={code} onChange={setCode} />
              </div>
              <button type="submit" disabled={loading || code.length !== 6} className={primary}>
                {loading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}Turn on and sign in
              </button>
            </form>
          )}

          {step === 'codes' && (
            <div className="mt-6 space-y-5">
              <RecoveryCodes codes={codes} account={setup?.account ?? username} />
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                I have saved my recovery codes
              </label>
              <button type="button" disabled={!saved} onClick={mustChange ? () => setStep('change') : enter} className={primary}>{mustChange ? 'Continue' : 'Continue to the portal'}</button>
            </div>
          )}

          {step === 'change' && (
            <form onSubmit={submitChange} className="mt-6 space-y-4">
              <input type="text" name="username" value={username} autoComplete="username" readOnly hidden />
              <div>
                <label htmlFor="new-password" className="block text-sm font-medium text-slate-700 mb-1.5">New password</label>
                <input id="new-password" type="password" className={field} value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" minLength={10} autoFocus required aria-describedby="new-password-hint" />
                <p id="new-password-hint" className="mt-1.5 text-xs text-slate-500">At least 10 characters. A few unrelated words work well.</p>
              </div>
              <div>
                <label htmlFor="new-password-2" className="block text-sm font-medium text-slate-700 mb-1.5">Type it again</label>
                <input id="new-password-2" type="password" className={field} value={newPw2} onChange={(e) => setNewPw2(e.target.value)} autoComplete="new-password" minLength={10} required />
              </div>
              <button type="submit" disabled={loading} className={primary}>{loading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}Save and sign in</button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
