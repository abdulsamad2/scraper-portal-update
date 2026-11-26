'use client';

import { useState } from 'react';
import { Copy, Check, Download, Smartphone, KeyRound } from 'lucide-react';

/**
 * Pieces shared by the sign-in page and the Account page: the 6-digit code box,
 * the authenticator setup panel, and the recovery codes shown once.
 */

export function CodeInput({ value, onChange, autoFocus, recovery, id = 'code' }: {
  value: string; onChange: (v: string) => void; autoFocus?: boolean; recovery?: boolean; id?: string;
}) {
  return (
    <input
      id={id}
      value={value}
      onChange={(e) => onChange(recovery ? e.target.value.slice(0, 11) : e.target.value.replace(/\D/g, '').slice(0, 6))}
      inputMode={recovery ? 'text' : 'numeric'}
      autoComplete={recovery ? 'off' : 'one-time-code'}
      autoFocus={autoFocus}
      placeholder={recovery ? 'xxxxx-xxxxx' : '000000'}
      aria-label={recovery ? 'Recovery code' : '6-digit code from your authenticator app'}
      className="w-full h-14 rounded-xl border border-slate-300 bg-white text-center text-2xl font-semibold tracking-[0.4em] tabular-nums text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-500"
    />
  );
}

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => {}); }}
      className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm font-medium text-slate-700 bg-white ring-1 ring-slate-300 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
      {done ? <Check className="w-4 h-4 text-emerald-600" aria-hidden /> : <Copy className="w-4 h-4" aria-hidden />}{done ? 'Copied' : label}
    </button>
  );
}

/** Step one of turning on two-step sign-in: scan the QR code, or type the key in. */
export function SetupApp({ qr, secret, account }: { qr: string; secret: string; account: string }) {
  return (
    <div className="space-y-4">
      <ol className="space-y-2 text-sm text-slate-700">
        <li className="flex gap-2"><Smartphone className="w-4 h-4 mt-0.5 text-indigo-600 shrink-0" aria-hidden />Open an authenticator app on your phone: Google Authenticator, Microsoft Authenticator, Authy or 1Password.</li>
        <li className="flex gap-2"><KeyRound className="w-4 h-4 mt-0.5 text-indigo-600 shrink-0" aria-hidden />Add an account and scan this code. Then type the 6-digit code the app shows.</li>
      </ol>
      <div className="flex flex-col sm:flex-row items-center gap-4 rounded-xl bg-slate-50 ring-1 ring-slate-200 p-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- a data URL made on the server, no optimisation to gain */}
        <img src={qr} alt={`QR code to add ${account} to an authenticator app`} width={168} height={168} className="rounded-lg bg-white p-1.5 ring-1 ring-slate-200" />
        <div className="min-w-0 text-center sm:text-left">
          <p className="text-xs font-medium text-slate-500">Can&rsquo;t scan? Type this key into the app</p>
          <p className="mt-1 font-mono text-sm font-semibold text-slate-900 break-all select-all">{secret}</p>
          <div className="mt-2"><CopyButton text={secret.replace(/\s/g, '')} label="Copy key" /></div>
        </div>
      </div>
    </div>
  );
}

/** Recovery codes, shown once: each opens the account a single time if the phone is lost. */
export function RecoveryCodes({ codes, account }: { codes: string[]; account: string }) {
  const text = `Recovery codes for ${account}. Each works once.\n\n${codes.join('\n')}\n`;
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = `recovery-codes-${account}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="space-y-3">
      <div className="rounded-xl bg-amber-50 ring-1 ring-amber-200 px-4 py-3 text-sm text-amber-900">
        <b>Save these now.</b> If you lose your phone, each code lets you sign in once. They will not be shown again.
      </div>
      <ul className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 ring-1 ring-slate-200 p-4 font-mono text-sm text-slate-900">
        {codes.map((c) => <li key={c} className="select-all">{c}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <CopyButton text={text} label="Copy all" />
        <button type="button" onClick={download}
          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm font-medium text-slate-700 bg-white ring-1 ring-slate-300 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
          <Download className="w-4 h-4" aria-hidden />Download
        </button>
      </div>
    </div>
  );
}
