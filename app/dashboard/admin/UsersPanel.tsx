'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  UserPlus, Search, X, ShieldCheck, ShieldAlert, ShieldOff, Lock, Loader2, KeyRound, Trash2, Unlock, RefreshCw,
  Eye, EyeOff, Copy, Check, ChevronRight, CheckCircle2, AlertTriangle,
} from 'lucide-react';
import { mustUseTwoStep, twoStepDueAt } from '@/lib/access';

/** The team: who can sign in, what each may open, and how they sign in. Admins only (the API refuses anyone else). */

interface U {
  username: string; role: 'admin' | 'user'; access: string[]; denied?: string[]; active: boolean; lastLoginAt: string | null;
  lockedUntil: string | null; createdBy: string | null; createdAt?: string; totpEnabled?: boolean; require2fa?: boolean;
}
interface H { _id: string; username: string; type: string; ok: boolean; detail?: string; ip?: string; by?: string; at: string }
interface Section { key: string; label: string; description: string; actions?: Array<{ key: string; label: string }> }
interface Data { me: string; users: U[]; history: H[]; sections: Section[] }

const WHAT: Record<string, string> = {
  login: 'Signed in', failed: 'Sign-in refused', locked: 'Locked out', logout: 'Signed out',
  'user-created': 'Account created', 'user-updated': 'Account changed', 'user-deleted': 'Account deleted', 'password-reset': 'Password reset',
};
const btn = 'inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed';
const primary = `${btn} bg-indigo-600 text-white hover:bg-indigo-700`;
const secondary = `${btn} bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50`;
const danger = `${btn} bg-white text-rose-700 ring-1 ring-rose-300 hover:bg-rose-50`;
const field = 'w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-4 focus:ring-indigo-100 focus:border-indigo-500';

const ago = (iso: string | null | undefined) => {
  if (!iso) return 'Never';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};
const isLocked = (u: U) => !!u.lockedUntil && new Date(u.lockedUntil).getTime() > Date.now();

/** A strong password that passes the server's rules, for an admin to hand over. */
function makePassword() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint32Array(16));
  return Array.from(r, (n) => abc[n % abc.length]).join('').replace(/(.{4})(?!$)/g, '$1-');
}

function useAdminData() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => fetch('/api/users', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((d) => { setData(d); setFailed(false); })
    .catch(() => setFailed(true)), []);
  useEffect(() => { load(); }, [load]);
  return { data, failed, load };
}

function Toast({ msg, onClose }: { msg: { text: string; ok: boolean } | null; onClose: () => void }) {
  useEffect(() => { if (!msg) return; const t = setTimeout(onClose, 3500); return () => clearTimeout(t); }, [msg, onClose]);
  if (!msg) return null;
  return (
    <div role="status" className={`fixed bottom-6 right-6 z-[70] flex items-center gap-2 rounded-xl px-4 py-3 text-sm shadow-lg ring-1 ${msg.ok ? 'bg-white text-slate-900 ring-slate-200' : 'bg-rose-50 text-rose-900 ring-rose-200'}`}>
      {msg.ok ? <CheckCircle2 className="w-4 h-4 text-emerald-600" aria-hidden /> : <AlertTriangle className="w-4 h-4" aria-hidden />}{msg.text}
    </div>
  );
}

function Avatar({ name, admin }: { name: string; admin?: boolean }) {
  return (
    <span className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-xs font-semibold ${admin ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'}`} aria-hidden>
      {name.slice(0, 2).toUpperCase()}
    </span>
  );
}

function TwoStep({ u }: { u: U }) {
  if (u.totpEnabled) return <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700"><ShieldCheck className="w-3.5 h-3.5" aria-hidden />On</span>;
  if (mustUseTwoStep(u)) return <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700" title="Required: they set it up at their next sign-in"><ShieldAlert className="w-3.5 h-3.5" aria-hidden />Set up at next sign-in</span>;
  const due = new Date(twoStepDueAt(u.createdAt)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return <span className="inline-flex items-center gap-1 text-xs text-slate-500" title={`Optional until ${due}, then required for everyone`}><ShieldOff className="w-3.5 h-3.5" aria-hidden />Off · required from {due}</span>;
}

function Status({ u }: { u: U }) {
  if (!u.active) return <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">Access removed</span>;
  if (isLocked(u)) return <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800"><Lock className="w-3 h-3" aria-hidden />Locked</span>;
  return <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">Active</span>;
}

/** Ticks for the pages a user can open, with what each page is for. */
/**
 * Which pages a user can open and, under each page, what they may change there. A page ticked gives every change
 * on it; unticking one takes just that away (it goes on the user's `denied` list).
 */
function AccessPicker({ sections, value, onChange, denied, onDenied }: { sections: Section[]; value: string[]; onChange: (v: string[]) => void; denied: string[]; onDenied: (v: string[]) => void }) {
  const toggle = (k: string) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k]);
  const toggleAction = (k: string) => onDenied(denied.includes(k) ? denied.filter((x) => x !== k) : [...denied, k]);
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <p className="text-sm font-medium text-slate-900">Pages they can open <span className="font-normal text-slate-500">· {value.length} of {sections.length}</span></p>
        <div className="flex gap-3 text-xs font-medium">
          <button type="button" onClick={() => onChange(sections.map((s) => s.key))} className="text-indigo-700 hover:text-indigo-900">Select all</button>
          <button type="button" onClick={() => onChange([])} className="text-slate-500 hover:text-slate-900">None</button>
        </div>
      </div>
      <div className="grid sm:grid-cols-2 gap-2 items-start">
        {sections.map((s) => {
          const on = value.includes(s.key);
          return (
            <div key={s.key} className={`rounded-xl ring-1 transition-colors ${on ? 'bg-indigo-50/60 ring-indigo-300' : 'bg-white ring-slate-200 hover:ring-slate-300'}`}>
              <label className="flex items-start gap-2.5 px-3 py-2.5 cursor-pointer">
                <input type="checkbox" checked={on} onChange={() => toggle(s.key)} className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-slate-900">{s.label}</span>
                  <span className="block text-xs text-slate-500">{s.description}</span>
                </span>
              </label>
              {on && (s.actions?.length ?? 0) > 0 && (
                <fieldset className="border-t border-indigo-200/70 px-3 py-2">
                  <legend className="sr-only">What they may change in {s.label}</legend>
                  <p className="mb-1 text-[11px] font-medium text-slate-500">They may:</p>
                  {s.actions!.map((a) => (
                    <label key={a.key} className="flex items-start gap-2 py-0.5 text-xs text-slate-700 cursor-pointer">
                      <input type="checkbox" checked={!denied.includes(a.key)} onChange={() => toggleAction(a.key)} className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                      <span className={denied.includes(a.key) ? 'text-slate-400 line-through' : ''}>{a.label}</span>
                    </label>
                  ))}
                </fieldset>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-slate-500">The dashboard home is open to everyone. A ticked page lets them see it; the list under it is what they may change there. Untick a line to take that away.</p>
    </div>
  );
}

function RoleSwitch({ value, onChange, disabled }: { value: 'admin' | 'user'; onChange: (v: 'admin' | 'user') => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Role" className="grid grid-cols-2 gap-2">
      {([['user', 'User', 'Opens the pages ticked below'], ['admin', 'Admin', 'Opens everything and manages users']] as const).map(([k, label, hint]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} disabled={disabled} onClick={() => onChange(k)}
          className={`text-left rounded-xl px-3 py-2.5 ring-1 transition-colors disabled:opacity-60 ${value === k ? 'bg-indigo-50/60 ring-indigo-400' : 'bg-white ring-slate-200 hover:ring-slate-300'}`}>
          <span className="block text-sm font-semibold text-slate-900">{label}</span>
          <span className="block text-xs text-slate-500">{hint}</span>
        </button>
      ))}
    </div>
  );
}

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div><p className="text-sm font-medium text-slate-900">{label}</p><p className="text-xs text-slate-500">{hint}</p></div>
      <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 ${on ? 'bg-indigo-600' : 'bg-slate-300'}`}>
        <span className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`} />
      </button>
    </div>
  );
}

function PasswordField({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  const [show, setShow] = useState(true);
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <div className="relative flex-1">
        <input id={id} type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="new-password" placeholder="At least 10 characters" className={`${field} pr-10 font-mono`} />
        <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute inset-y-0 right-0 px-3 text-slate-400 hover:text-slate-700">
          {show ? <EyeOff className="w-4 h-4" aria-hidden /> : <Eye className="w-4 h-4" aria-hidden />}
        </button>
      </div>
      <button type="button" onClick={() => onChange(makePassword())} className={secondary} title="Make a strong password"><RefreshCw className="w-4 h-4" aria-hidden />Generate</button>
      <button type="button" disabled={!value} aria-label="Copy password" onClick={() => navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })} className={secondary}>
        {copied ? <Check className="w-4 h-4 text-emerald-600" aria-hidden /> : <Copy className="w-4 h-4" aria-hidden />}
      </button>
    </div>
  );
}

function Confirm({ text, detail, action, onYes, onNo }: { text: string; detail: string; action: string; onYes: () => void; onNo: () => void }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label={text} onClick={onNo}>
      <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <p className="font-semibold text-slate-900">{text}</p>
        <p className="mt-1 text-sm text-slate-600">{detail}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onNo} className={secondary} autoFocus>Cancel</button>
          <button type="button" onClick={onYes} className={`${btn} bg-rose-600 text-white hover:bg-rose-700`}>{action}</button>
        </div>
      </div>
    </div>
  );
}

/** A panel sliding in from the right, closed with Escape or the backdrop. */
function Drawer({ title, subtitle, onClose, children, footer }: { title: string; subtitle?: React.ReactNode; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="h-full w-full max-w-xl bg-white shadow-2xl flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <div className="min-w-0"><h2 className="text-lg font-semibold text-slate-900 truncate">{title}</h2>{subtitle && <div className="text-sm text-slate-500 mt-0.5">{subtitle}</div>}</div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"><X className="w-5 h-5" aria-hidden /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">{children}</div>
        {footer && <div className="border-t border-slate-100 px-6 py-4 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

type Msg = { text: string; ok: boolean } | null;

async function send(method: string, body?: object, query = ''): Promise<{ ok: boolean; error?: string }> {
  const r = await fetch(`/api/users${query}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return r.ok ? { ok: true } : { ok: false, error: j.error || 'That did not work.' };
}

function AddUser({ sections, onClose, onDone }: { sections: Section[]; onClose: () => void; onDone: (m: Msg) => void }) {
  const [f, setF] = useState({ username: '', password: makePassword(), role: 'user' as 'admin' | 'user', access: [] as string[], denied: [] as string[], require2fa: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError('');
    const r = await send('POST', f);
    setBusy(false);
    if (!r.ok) { setError(r.error!); return; }
    onDone({ text: `${f.username.toLowerCase()} can now sign in. Give them their password.`, ok: true });
  };
  return (
    <Drawer title="Add a user" subtitle="They sign in with this username and password." onClose={onClose}
      footer={<><button type="button" onClick={onClose} className={secondary}>Cancel</button><button type="button" onClick={save} disabled={busy || !f.username || f.password.length < 10} className={primary}>{busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}Add user</button></>}>
      {error && <p role="alert" className="rounded-xl bg-rose-50 ring-1 ring-rose-200 px-4 py-3 text-sm text-rose-800">{error}</p>}
      <div className="space-y-1.5">
        <label htmlFor="new-username" className="text-sm font-medium text-slate-900">Username</label>
        <input id="new-username" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoComplete="off" placeholder="e.g. sam" className={field} autoFocus />
        <p className="text-xs text-slate-500">3 to 32 characters: letters, numbers, dot, dash or underscore.</p>
      </div>
      <div className="space-y-1.5">
        <label htmlFor="new-password" className="text-sm font-medium text-slate-900">Password</label>
        <PasswordField id="new-password" value={f.password} onChange={(password) => setF({ ...f, password })} />
        <p className="text-xs text-slate-500">A strong one is made for you. Copy it and send it to them privately.</p>
      </div>
      <div className="space-y-1.5"><p className="text-sm font-medium text-slate-900">Role</p><RoleSwitch value={f.role} onChange={(role) => setF({ ...f, role })} /></div>
      {f.role === 'user' && <AccessPicker sections={sections} value={f.access} onChange={(access) => setF({ ...f, access })} denied={f.denied} onDenied={(denied) => setF({ ...f, denied })} />}
      <Toggle on={f.require2fa} onChange={(require2fa) => setF({ ...f, require2fa })} label="Require two-step sign-in from the first sign-in (recommended)"
        hint="Off: they have a week to set it up themselves, then it is required anyway. On: they set up an authenticator app at their first sign-in." />
    </Drawer>
  );
}

function EditUser({ u, me, sections, onClose, onDone }: { u: U; me: string; sections: Section[]; onClose: () => void; onDone: (m: Msg, close?: boolean) => void }) {
  const self = u.username === me;
  const [draft, setDraft] = useState({ role: u.role, access: u.access, denied: u.denied ?? [], require2fa: !!u.require2fa });
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<null | { text: string; detail: string; action: string; run: () => Promise<void> }>(null);
  const dirty = draft.role !== u.role || draft.require2fa !== !!u.require2fa || [...draft.access].sort().join() !== [...u.access].sort().join() || [...draft.denied].sort().join() !== [...(u.denied ?? [])].sort().join();

  const act = async (body: object | null, done: string, opts: { del?: boolean; close?: boolean } = {}) => {
    setBusy(true);
    const r = opts.del ? await send('DELETE', undefined, `?username=${encodeURIComponent(u.username)}`) : await send('PATCH', { username: u.username, ...body });
    setBusy(false);
    onDone(r.ok ? { text: done, ok: true } : { text: r.error!, ok: false }, r.ok && opts.close);
  };
  const ask = (text: string, detail: string, action: string, run: () => Promise<void>) => setConfirm({ text, detail, action, run });

  return (
    <Drawer title={u.username} onClose={onClose}
      subtitle={<span className="flex flex-wrap items-center gap-2"><Status u={u} /><TwoStep u={u} /><span>· last sign-in {ago(u.lastLoginAt).toLowerCase()}</span></span>}
      footer={<><button type="button" onClick={onClose} className={secondary}>Close</button><button type="button" disabled={!dirty || busy} onClick={() => act(draft, 'Changes saved. They are signed out and see the new pages next time.', { close: true })} className={primary}>{busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}Save changes</button></>}>
      <div className="space-y-1.5">
        <p className="text-sm font-medium text-slate-900">Role</p>
        <RoleSwitch value={draft.role} onChange={(role) => setDraft({ ...draft, role })} disabled={self} />
        {self && <p className="text-xs text-slate-500">You cannot change your own role. Ask another admin.</p>}
      </div>
      {draft.role === 'user' ? <AccessPicker sections={sections} value={draft.access} onChange={(access) => setDraft({ ...draft, access })} denied={draft.denied} onDenied={(denied) => setDraft({ ...draft, denied })} />
        : <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">Admins open every page.</p>}
      <Toggle on={draft.require2fa} onChange={(require2fa) => setDraft({ ...draft, require2fa })} label="Require two-step sign-in now"
        hint={`Every account must use it once it is a week old (${new Date(twoStepDueAt(u.createdAt)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} for ${u.username}). Switch on to require it before then.`} />

      <div className="space-y-3 border-t border-slate-100 pt-5">
        <p className="text-sm font-semibold text-slate-900">Sign-in help</p>
        <div className="space-y-1.5">
          <label htmlFor="reset-password" className="text-sm text-slate-700">Set a new password</label>
          <PasswordField id="reset-password" value={password} onChange={setPassword} />
          <button type="button" disabled={busy || password.length < 10} onClick={() => act({ password }, 'Password changed. They are signed out everywhere.').then(() => setPassword(''))} className={secondary}><KeyRound className="w-4 h-4" aria-hidden />Set password</button>
        </div>
        <div className="flex flex-wrap gap-2">
          {u.totpEnabled && (
            <button type="button" disabled={busy} className={secondary}
              onClick={() => ask('Reset two-step sign-in?', `For a lost phone. ${u.username} signs in with just their password next time${u.require2fa ? ', then sets up a new app' : ''}.`, 'Reset', () => act({ reset2fa: true }, 'Two-step sign-in reset.'))}>
              <ShieldOff className="w-4 h-4" aria-hidden />Reset two-step sign-in
            </button>
          )}
          {isLocked(u) && <button type="button" disabled={busy} onClick={() => act({ unlock: true }, 'Unlocked.')} className={secondary}><Unlock className="w-4 h-4" aria-hidden />Unlock</button>}
        </div>
      </div>

      {!self && (
        <div className="space-y-3 border-t border-slate-100 pt-5">
          <p className="text-sm font-semibold text-slate-900">Access</p>
          <div className="flex flex-wrap gap-2">
            {u.active
              ? <button type="button" disabled={busy} className={danger} onClick={() => ask('Remove access?', `${u.username} is signed out now and cannot sign in until you restore it. Their history is kept.`, 'Remove access', () => act({ active: false }, 'Access removed.'))}>Remove access</button>
              : <button type="button" disabled={busy} onClick={() => act({ active: true }, 'Access restored.')} className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`}>Restore access</button>}
            <button type="button" disabled={busy} className={danger} onClick={() => ask(`Delete ${u.username}?`, 'The account is removed for good. Their sign-in history is kept.', 'Delete', () => act(null, `${u.username} deleted.`, { del: true, close: true }))}><Trash2 className="w-4 h-4" aria-hidden />Delete user</button>
          </div>
        </div>
      )}
      {confirm && <Confirm {...confirm} onNo={() => setConfirm(null)} onYes={async () => { const c = confirm; setConfirm(null); await c.run(); }} />}
    </Drawer>
  );
}

type Filter = 'all' | 'admins' | 'users' | 'no2fa' | 'removed';

export default function UsersPanel() {
  const { data, failed, load } = useAdminData();
  const [msg, setMsg] = useState<Msg>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const clearMsg = useCallback(() => setMsg(null), []);

  const users = useMemo(() => (data?.users ?? []).filter((u) => {
    if (q && !u.username.includes(q.toLowerCase().trim())) return false;
    if (filter === 'admins') return u.role === 'admin';
    if (filter === 'users') return u.role === 'user';
    if (filter === 'no2fa') return u.active && !u.totpEnabled;
    if (filter === 'removed') return !u.active;
    return true;
  }), [data, q, filter]);

  if (failed) return <p className="rounded-xl bg-rose-50 ring-1 ring-rose-200 px-4 py-3 text-sm text-rose-800">Could not load users. Reload the page.</p>;
  if (!data) return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" aria-hidden />Loading users…</p>;

  const all = data.users;
  const stats = [
    ['People', all.length],
    ['Admins', all.filter((u) => u.role === 'admin').length],
    ['Two-step sign-in on', `${all.filter((u) => u.totpEnabled).length} of ${all.filter((u) => u.active).length}`],
    ['Locked or removed', all.filter((u) => !u.active || isLocked(u)).length],
  ] as const;
  const editingUser = all.find((u) => u.username === editing);
  const done = (m: Msg, close?: boolean) => { setMsg(m); if (m?.ok) load(); if (close) { setEditing(null); setAdding(false); } };

  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stats.map(([k, v]) => (
          <div key={k} className="rounded-2xl bg-white ring-1 ring-slate-200 px-4 py-3">
            <dt className="text-xs font-medium text-slate-500">{k}</dt>
            <dd className="text-xl font-semibold text-slate-900 tabular-nums mt-0.5">{v}</dd>
          </div>
        ))}
      </dl>

      <section aria-label="Users" className="bg-white rounded-2xl ring-1 ring-slate-200 overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-slate-100">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by username" aria-label="Search users" className={`${field} pl-9`} />
          </div>
          <div role="tablist" aria-label="Show" className="flex flex-wrap gap-1">
            {([['all', 'Everyone'], ['admins', 'Admins'], ['users', 'Users'], ['no2fa', 'No two-step sign-in'], ['removed', 'Access removed']] as const).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}
                className={`h-8 px-3 rounded-lg text-xs font-medium ${filter === k ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{label}</button>
            ))}
          </div>
          <button type="button" onClick={() => setAdding(true)} className={`${primary} sm:ml-auto`}><UserPlus className="w-4 h-4" aria-hidden />Add user</button>
        </div>

        {users.length === 0 ? <p className="px-5 py-10 text-center text-sm text-slate-500">No one matches.</p> : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50/70 text-left text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-5 py-2.5 font-medium">Person</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Role</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Can open</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Two-step sign-in</th>
                  <th scope="col" className="hidden md:table-cell px-4 py-2.5 font-medium">Last sign-in</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
                  <th scope="col" className="px-4 py-2.5"><span className="sr-only">Manage</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.username} onClick={() => setEditing(u.username)} className="cursor-pointer hover:bg-slate-50/70">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={u.username} admin={u.role === 'admin'} />
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 truncate">{u.username}{u.username === data.me && <span className="ml-1.5 text-xs font-normal text-slate-500">(you)</span>}</p>
                          {u.createdBy && <p className="text-xs text-slate-500 truncate">Added by {u.createdBy}</p>}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${u.role === 'admin' ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-700'}`}>{u.role === 'admin' ? 'Admin' : 'User'}</span></td>
                    <td className="px-4 py-3 text-slate-700" title={u.role === 'admin' ? '' : data.sections.filter((s) => u.access.includes(s.key)).map((s) => s.label).join(', ')}>
                      {u.role === 'admin' ? 'Everything' : u.access.length ? `${u.access.length} of ${data.sections.length} pages` : <span className="text-slate-400">Dashboard only</span>}
                      {u.role !== 'admin' && (u.denied?.length ?? 0) > 0 && <span className="block text-xs text-amber-700">{u.denied!.length} {u.denied!.length === 1 ? 'action' : 'actions'} taken away</span>}
                    </td>
                    <td className="px-4 py-3"><TwoStep u={u} /></td>
                    <td className="hidden md:table-cell px-4 py-3 text-slate-600 whitespace-nowrap">{ago(u.lastLoginAt)}</td>
                    <td className="px-4 py-3"><Status u={u} /></td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={(e) => { e.stopPropagation(); setEditing(u.username); }} className="inline-flex items-center gap-0.5 text-xs font-medium text-indigo-700 hover:text-indigo-900">Manage<ChevronRight className="w-3.5 h-3.5" aria-hidden /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {adding && <AddUser sections={data.sections} onClose={() => setAdding(false)} onDone={(m) => done(m, true)} />}
      {editingUser && <EditUser key={editingUser.username + editingUser.role + editingUser.access.join() + (editingUser.denied ?? []).join() + editingUser.require2fa} u={editingUser} me={data.me} sections={data.sections} onClose={() => setEditing(null)} onDone={done} />}
      <Toast msg={msg} onClose={clearMsg} />
    </div>
  );
}

/** Sign-ins, refusals and account changes, newest first. */
export function HistoryPanel() {
  const { data, failed } = useAdminData();
  const [who, setWho] = useState('');
  const [onlyProblems, setOnlyProblems] = useState(false);
  if (failed) return <p className="rounded-xl bg-rose-50 ring-1 ring-rose-200 px-4 py-3 text-sm text-rose-800">Could not load the history. Reload the page.</p>;
  if (!data) return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" aria-hidden />Loading history…</p>;
  const rows = data.history.filter((h) => (!who || h.username === who) && (!onlyProblems || !h.ok));
  const names = [...new Set(data.history.map((h) => h.username))].sort();
  return (
    <section aria-label="Sign-in history" className="bg-white rounded-2xl ring-1 ring-slate-200 overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 px-5 py-4 border-b border-slate-100">
        <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Person" className={`${field} w-auto`}>
          <option value="">Everyone</option>
          {names.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
          Only refused sign-ins and lockouts
        </label>
        <p className="sm:ml-auto text-xs text-slate-500">Latest {data.history.length} · kept for a year</p>
      </div>
      {rows.length === 0 ? <p className="px-5 py-10 text-center text-sm text-slate-500">Nothing to show.</p> : (
        <div className="overflow-x-auto max-h-[36rem]">
          <table className="min-w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr><th scope="col" className="px-5 py-2.5 font-medium">When</th><th scope="col" className="px-4 py-2.5 font-medium">Person</th><th scope="col" className="px-4 py-2.5 font-medium">What happened</th><th scope="col" className="px-4 py-2.5 font-medium">Detail</th><th scope="col" className="hidden md:table-cell px-4 py-2.5 font-medium">From</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((h) => (
                <tr key={h._id}>
                  <td className="px-5 py-2.5 whitespace-nowrap text-slate-600 tabular-nums" title={new Date(h.at).toLocaleString()}>{ago(h.at)}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{h.username}</td>
                  <td className="px-4 py-2.5"><span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${h.ok ? 'bg-slate-100 text-slate-700' : 'bg-rose-50 text-rose-700'}`}>{WHAT[h.type] ?? h.type}</span></td>
                  <td className="px-4 py-2.5 text-slate-600">{[h.detail, h.by && h.by !== h.username && `by ${h.by}`].filter(Boolean).join(' · ')}</td>
                  <td className="hidden md:table-cell px-4 py-2.5 text-slate-500 tabular-nums">{h.ip}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
