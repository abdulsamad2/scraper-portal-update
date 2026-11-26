'use client';

import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, ShieldOff, Loader2, UserRound, KeyRound, CheckCircle2 } from 'lucide-react';
import { SECTIONS } from '@/lib/access';
import { CodeInput, SetupApp, RecoveryCodes } from '@/components/auth/TwoFactorBits';

interface Me { username: string; role: 'admin' | 'user'; access: string[] }
interface Status { enabled: boolean; required: boolean; requiredByAdmin: boolean; dueAt: number; recoveryLeft: number }
type Mode = 'idle' | 'setup' | 'codes' | 'disable' | 'newCodes';

/** The signed-in person's own account: what they can open, and their two-step sign-in. */
export default function AccountPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [mode, setMode] = useState<Mode>('idle');
  const [setup, setSetup] = useState<{ qr: string; secret: string; account: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([fetch('/api/auth/me', { cache: 'no-store' }), fetch('/api/auth/2fa', { cache: 'no-store' })]);
    if (a.ok) setMe(await a.json());
    if (b.ok) setStatus(await b.json());
  }, []);
  useEffect(() => { load(); }, [load]);

  const call = async (body: object) => {
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/auth/2fa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || 'That did not work.'); return null; }
      return data;
    } finally { setBusy(false); }
  };

  const start = async () => { const d = await call({ action: 'start' }); if (d) { setSetup(d); setCode(''); setMode('setup'); } };
  const enable = async (e: React.FormEvent) => { e.preventDefault(); const d = await call({ action: 'enable', code }); if (d) { setCodes(d.recoveryCodes); setMode('codes'); setCode(''); load(); } };
  const disable = async (e: React.FormEvent) => { e.preventDefault(); const d = await call({ action: 'disable', code }); if (d) { setMode('idle'); setCode(''); setNotice('Two-step sign-in is off.'); load(); } };
  const newCodes = async (e: React.FormEvent) => { e.preventDefault(); const d = await call({ action: 'new-recovery', code }); if (d) { setCodes(d.recoveryCodes); setMode('codes'); setCode(''); load(); } };
  const cancel = () => { setMode('idle'); setCode(''); setError(''); };

  const allowed = me?.role === 'admin' ? SECTIONS : SECTIONS.filter((s) => me?.access.includes(s.key));
  const btn = 'inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl text-sm font-semibold focus:outline-none focus-visible:ring-4 focus-visible:ring-indigo-200 disabled:opacity-60';

  if (!me || !status) {
    return <div className="flex items-center gap-2 text-sm text-slate-500 p-6"><Loader2 className="w-4 h-4 animate-spin" aria-hidden />Loading your account…</div>;
  }

  return (
    <div className="max-w-3xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold text-slate-900">Account &amp; security</h1>
        <p className="text-sm text-slate-600 mt-1">Your sign-in, and the pages you can open.</p>
      </header>

      <section aria-label="Profile" className="bg-white rounded-2xl ring-1 ring-slate-200 p-5 flex items-center gap-4">
        <span className="w-12 h-12 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center text-lg font-semibold" aria-hidden>
          {me.username.slice(0, 2).toUpperCase()}
        </span>
        <div className="min-w-0">
          <p className="font-semibold text-slate-900 flex items-center gap-2"><UserRound className="w-4 h-4 text-slate-400" aria-hidden />{me.username}</p>
          <p className="text-sm text-slate-600">{me.role === 'admin' ? 'Admin: opens every page and manages users' : `User: opens ${allowed.length} of ${SECTIONS.length} pages`}</p>
        </div>
      </section>

      <section aria-label="Two-step sign-in" className="bg-white rounded-2xl ring-1 ring-slate-200 overflow-hidden">
        <div className="p-5 flex flex-wrap items-start gap-4">
          <span className={`w-10 h-10 rounded-xl flex items-center justify-center ${status.enabled ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-500'}`} aria-hidden>
            {status.enabled ? <ShieldCheck className="w-5 h-5" /> : <ShieldOff className="w-5 h-5" />}
          </span>
          <div className="flex-1 min-w-0">
            <h2 className="font-semibold text-slate-900">Two-step sign-in</h2>
            <p className="text-sm text-slate-600 mt-0.5">
              {status.enabled
                ? <>On. Signing in needs your password and a code from your authenticator app. {status.recoveryLeft} recovery codes left.</>
                : 'Off. Turn it on so a stolen password alone cannot open your account.'}
              {status.requiredByAdmin
                ? <span className="block mt-1 text-indigo-700 font-medium">Your admin requires it for your account.</span>
                : status.required
                  ? <span className="block mt-1 text-indigo-700 font-medium">It is required for every account after its first week.</span>
                  : !status.enabled && <span className="block mt-1 text-amber-700 font-medium">Required from {new Date(status.dueAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}: after that you will be asked to set it up when you sign in.</span>}
            </p>
          </div>
          {mode === 'idle' && (
            <div className="flex flex-wrap gap-2">
              {!status.enabled && <button type="button" onClick={start} disabled={busy} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>{busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}Turn on</button>}
              {status.enabled && <button type="button" onClick={() => { setMode('newCodes'); setError(''); }} className={`${btn} bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50`}><KeyRound className="w-4 h-4" aria-hidden />New recovery codes</button>}
              {status.enabled && !status.required && <button type="button" onClick={() => { setMode('disable'); setError(''); }} className={`${btn} bg-white text-rose-700 ring-1 ring-rose-300 hover:bg-rose-50`}>Turn off</button>}
            </div>
          )}
        </div>

        {notice && mode === 'idle' && <p role="status" className="mx-5 mb-5 flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900"><CheckCircle2 className="w-4 h-4" aria-hidden />{notice}</p>}

        {mode !== 'idle' && (
          <div className="border-t border-slate-100 p-5 space-y-4">
            {error && <p role="alert" className="rounded-xl bg-rose-50 ring-1 ring-rose-200 px-4 py-3 text-sm text-rose-800">{error}</p>}
            {mode === 'setup' && setup && (
              <form onSubmit={enable} className="space-y-4">
                <SetupApp {...setup} />
                <CodeInput value={code} onChange={setCode} autoFocus />
                <div className="flex gap-2">
                  <button type="submit" disabled={busy || code.length !== 6} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>{busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}Confirm and turn on</button>
                  <button type="button" onClick={cancel} className={`${btn} text-slate-600 hover:bg-slate-100`}>Cancel</button>
                </div>
              </form>
            )}
            {(mode === 'disable' || mode === 'newCodes') && (
              <form onSubmit={mode === 'disable' ? disable : newCodes} className="space-y-4 max-w-sm">
                <p className="text-sm text-slate-700">{mode === 'disable' ? 'To turn it off, type the current code from your app.' : 'Your old recovery codes stop working. Type the current code from your app.'}</p>
                <CodeInput value={code} onChange={setCode} autoFocus />
                <div className="flex gap-2">
                  <button type="submit" disabled={busy || code.length !== 6} className={`${btn} ${mode === 'disable' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'} text-white`}>
                    {busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}{mode === 'disable' ? 'Turn off' : 'Make new codes'}
                  </button>
                  <button type="button" onClick={cancel} className={`${btn} text-slate-600 hover:bg-slate-100`}>Cancel</button>
                </div>
              </form>
            )}
            {mode === 'codes' && (
              <div className="space-y-4">
                <RecoveryCodes codes={codes} account={me.username} />
                <button type="button" onClick={() => { setMode('idle'); setNotice('Two-step sign-in is on.'); }} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>Done</button>
              </div>
            )}
          </div>
        )}
      </section>

      <section aria-label="Pages you can open" className="bg-white rounded-2xl ring-1 ring-slate-200 p-5">
        <h2 className="font-semibold text-slate-900">Pages you can open</h2>
        <p className="text-sm text-slate-600 mt-0.5">Set by your admin. The dashboard is open to everyone.</p>
        {allowed.length ? (
          <ul className="mt-4 grid sm:grid-cols-2 gap-2">
            {allowed.map((s) => (
              <li key={s.key} className="rounded-xl bg-slate-50 ring-1 ring-slate-200 px-3.5 py-2.5">
                <p className="text-sm font-medium text-slate-900">{s.label}</p>
                <p className="text-xs text-slate-500">{s.description}</p>
              </li>
            ))}
          </ul>
        ) : <p className="mt-4 text-sm text-slate-500">Only the dashboard. Ask an admin if you need more.</p>}
      </section>
    </div>
  );
}
