'use client';

import { useCallback, useEffect, useState } from 'react';
import { UserPlus, KeyRound, Trash2, Users, History, ShieldCheck, Unlock } from 'lucide-react';

/** Users, what each may open, and the sign-in history. Admins only (the API refuses anyone else). */

interface U { username: string; role: 'admin' | 'user'; access: string[]; active: boolean; lastLoginAt: string | null; lockedUntil: string | null; createdBy: string | null }
interface H { _id: string; username: string; type: string; ok: boolean; detail?: string; ip?: string; by?: string; at: string }
interface Data { me: string; users: U[]; history: H[]; sections: Array<{ key: string; label: string }> }

const WHAT: Record<string, string> = {
  login: 'Signed in', failed: 'Sign-in refused', locked: 'Locked out', logout: 'Signed out',
  'user-created': 'Account created', 'user-updated': 'Account changed', 'user-deleted': 'Account deleted', 'password-reset': 'Password reset',
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never');
const field = 'h-9 px-3 rounded-lg ring-1 ring-slate-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500';
const btn = 'inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 disabled:opacity-50';

export default function UsersPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ username: '', password: '', role: 'user' as 'admin' | 'user', access: [] as string[] });

  const load = useCallback(() => fetch('/api/users').then((r) => (r.ok ? r.json() : null)).then((d) => d && setData(d)).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);

  const call = async (method: string, body?: object, query = '') => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch(`/api/users${query}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => ({}));
      setMsg(r.ok ? { text: 'Saved.', ok: true } : { text: j.error || 'That did not work.', ok: false });
      if (r.ok) await load();
      return r.ok;
    } finally { setBusy(false); }
  };
  const toggle = (list: string[], key: string) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);

  if (!data) return null;
  return (
    <section aria-label="Users" className="bg-white rounded-xl ring-1 ring-slate-200 overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2.5">
        <Users className="w-5 h-5 text-slate-400" aria-hidden />
        <div>
          <h1 className="text-base font-semibold text-slate-900">Users</h1>
          <p className="text-sm text-slate-600">An admin can open everything and manage users. A user opens the dashboard plus the pages ticked for them.</p>
        </div>
      </div>

      {msg && <p role="status" className={`mx-5 mt-4 text-sm rounded-lg px-3.5 py-2.5 ${msg.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-rose-50 text-rose-900'}`}>{msg.text}</p>}

      <ul className="divide-y divide-slate-100">
        {data.users.map((u) => {
          const self = u.username === data.me;
          const locked = !!u.lockedUntil && new Date(u.lockedUntil).getTime() > Date.now();
          return (
            <li key={u.username} className="px-5 py-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-900">{u.username}</span>
                {self && <span className="text-xs text-slate-500">(you)</span>}
                <span className={`text-xs font-medium rounded-full px-2 py-0.5 ${u.role === 'admin' ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200' : 'bg-slate-100 text-slate-600'}`}>{u.role === 'admin' ? 'Admin' : 'User'}</span>
                {!u.active && <span className="text-xs font-medium rounded-full px-2 py-0.5 bg-rose-50 text-rose-700 ring-1 ring-rose-200">Access removed</span>}
                {locked && <span className="text-xs font-medium rounded-full px-2 py-0.5 bg-amber-50 text-amber-800 ring-1 ring-amber-200">Locked after wrong passwords</span>}
                <span className="ml-auto text-xs text-slate-500">Last sign-in: {when(u.lastLoginAt)}</span>
              </div>

              {u.role === 'user' && (
                <fieldset disabled={busy} className="flex flex-wrap gap-x-4 gap-y-1.5">
                  <legend className="text-xs font-medium text-slate-600 mb-1.5">Can open</legend>
                  {data.sections.map((s) => (
                    <label key={s.key} className="inline-flex items-center gap-1.5 text-sm text-slate-800">
                      <input type="checkbox" className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" checked={u.access.includes(s.key)}
                        onChange={() => call('PATCH', { username: u.username, access: toggle(u.access, s.key) })} />
                      {s.label}
                    </label>
                  ))}
                </fieldset>
              )}

              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy || self} className={`${btn} bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50`}
                  onClick={() => call('PATCH', { username: u.username, role: u.role === 'admin' ? 'user' : 'admin' })}>
                  <ShieldCheck className="w-4 h-4" aria-hidden /> {u.role === 'admin' ? 'Make a normal user' : 'Make admin'}
                </button>
                <button type="button" disabled={busy} className={`${btn} bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50`}
                  onClick={() => { const p = window.prompt(`New password for ${u.username} (at least 10 characters). They are signed out everywhere.`); if (p) call('PATCH', { username: u.username, password: p }); }}>
                  <KeyRound className="w-4 h-4" aria-hidden /> Reset password
                </button>
                {locked && (
                  <button type="button" disabled={busy} className={`${btn} bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50`} onClick={() => call('PATCH', { username: u.username, unlock: true })}>
                    <Unlock className="w-4 h-4" aria-hidden /> Unlock
                  </button>
                )}
                <button type="button" disabled={busy || self} className={`${btn} ${u.active ? 'bg-white text-rose-700 ring-1 ring-rose-300 hover:bg-rose-50' : 'bg-emerald-600 text-white hover:bg-emerald-700'}`}
                  onClick={() => call('PATCH', { username: u.username, active: !u.active })}>
                  {u.active ? 'Remove access' : 'Restore access'}
                </button>
                <button type="button" disabled={busy || self} aria-label={`Delete ${u.username}`} className={`${btn} bg-white text-slate-500 ring-1 ring-slate-200 hover:text-rose-700 hover:bg-rose-50`}
                  onClick={() => { if (window.confirm(`Delete ${u.username}? Their history is kept.`)) call('DELETE', undefined, `?username=${encodeURIComponent(u.username)}`); }}>
                  <Trash2 className="w-4 h-4" aria-hidden /> Delete
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <form className="px-5 py-4 border-t border-slate-100 bg-slate-50 space-y-3"
        onSubmit={async (e) => { e.preventDefault(); if (await call('POST', form)) setForm({ username: '', password: '', role: 'user', access: [] }); }}>
        <p className="text-sm font-semibold text-slate-900 flex items-center gap-1.5"><UserPlus className="w-4 h-4 text-slate-400" aria-hidden /> Add a user</p>
        <div className="flex flex-wrap gap-2">
          <input aria-label="Username" placeholder="Username" autoComplete="off" required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className={`${field} w-44`} />
          <input aria-label="Password" placeholder="Password (10+ characters)" type="password" autoComplete="new-password" required minLength={10} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={`${field} w-60`} />
          <select aria-label="Role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'admin' | 'user' })} className={field}>
            <option value="user">User</option>
            <option value="admin">Admin</option>
          </select>
          <button type="submit" disabled={busy} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-700`}>Add user</button>
        </div>
        {form.role === 'user' && (
          <fieldset className="flex flex-wrap gap-x-4 gap-y-1.5">
            <legend className="text-xs font-medium text-slate-600 mb-1.5">Can open</legend>
            {data.sections.map((s) => (
              <label key={s.key} className="inline-flex items-center gap-1.5 text-sm text-slate-800">
                <input type="checkbox" className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" checked={form.access.includes(s.key)} onChange={() => setForm({ ...form, access: toggle(form.access, s.key) })} />
                {s.label}
              </label>
            ))}
          </fieldset>
        )}
      </form>

      <details className="group border-t border-slate-100">
        <summary className="px-5 py-3 cursor-pointer select-none text-sm font-medium text-slate-800 flex items-center gap-1.5 list-none [&::-webkit-details-marker]:hidden">
          <History className="w-4 h-4 text-slate-400" aria-hidden /> Sign-in and account history
          <span className="ml-auto text-xs font-normal text-slate-500">last {data.history.length}, kept for a year</span>
        </summary>
        <div className="px-5 pb-4 overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-slate-500"><tr><th className="font-medium py-1 pr-3">When</th><th className="font-medium py-1 pr-3">User</th><th className="font-medium py-1 pr-3">What</th><th className="font-medium py-1 pr-3">Detail</th><th className="font-medium py-1">From</th></tr></thead>
            <tbody className="text-slate-700">
              {data.history.map((h) => (
                <tr key={h._id} className="border-t border-slate-100">
                  <td className="py-1.5 pr-3 whitespace-nowrap tabular-nums">{when(h.at)}</td>
                  <td className="py-1.5 pr-3 font-medium">{h.username}</td>
                  <td className={`py-1.5 pr-3 ${h.ok ? '' : 'text-rose-700'}`}>{WHAT[h.type] ?? h.type}</td>
                  <td className="py-1.5 pr-3">{[h.detail, h.by && `by ${h.by}`].filter(Boolean).join(' · ')}</td>
                  <td className="py-1.5 tabular-nums">{h.ip}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
