'use client';

import React, { useEffect, useRef, useState } from 'react';
import moment from 'moment';
import { Plus, Trash2, RotateCcw, ChevronDown, Loader2 } from 'lucide-react';
import { previewGoRule } from '../../../actions/csvActions';
import {
  GO_FIELDS, GO_FIELD_KEYS, DEFAULT_GO_RULE, GO_RELEASE_DEFAULTS, describeGoRule, describeGoRelease, isGroup,
  type GoGroup, type GoCondition, type GoField, type GoMatch,
} from '../../../lib/goRule';
import { GO_NOTE } from '../../../lib/csvNotes';

type Preview = Awaited<ReturnType<typeof previewGoRule>>;

const newCondition = (field: GoField = 'daysActive'): GoCondition =>
  GO_FIELDS[field].kind === 'category' ? { field, op: 'in', value: [] } : { field, op: 'gte', value: 14 };

/**
 * The GoTickets (-gotick) rule on the Export CSV page: build it from scorecard facts with AND / OR,
 * and see what it does to the last export, after dominated listings and every other filter.
 */
export default function GoRuleSection({ enabled, onToggle, rule, onChange, Switch }: {
  enabled: boolean;
  onToggle: () => void;
  rule: GoGroup;
  onChange: (r: GoGroup) => void;
  Switch: React.ComponentType<{ on: boolean; label: string; tone: 'indigo'; onChange: () => void }>;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const key = JSON.stringify(rule);

  useEffect(() => {
    const n = ++seq.current;
    setLoading(true);
    const t = setTimeout(() => {
      previewGoRule(JSON.parse(key))
        .then((p) => { if (n === seq.current) { setPreview(p); setFailed(false); } })
        .catch(() => { if (n === seq.current) setFailed(true); })
        .finally(() => { if (n === seq.current) setLoading(false); });
    }, 400);
    return () => clearTimeout(t);
  }, [key]);

  const categories = preview?.categories ?? [];
  const setAt = (path: number[], next: GoCondition | GoGroup | null) => {
    const walk = (g: GoGroup, [i, ...rest]: number[]): GoGroup => ({
      ...g,
      conditions: rest.length
        ? g.conditions.map((c, j) => (j === i && isGroup(c) ? walk(c, rest) : c))
        : next ? g.conditions.map((c, j) => (j === i ? next : c)) : g.conditions.filter((_, j) => j !== i),
    });
    onChange(walk(rule, path));
  };
  const addTo = (path: number[], item: GoCondition | GoGroup) => {
    if (path.length === 0) return onChange({ ...rule, conditions: [...rule.conditions, item] });
    const g = rule.conditions[path[0]] as GoGroup;
    setAt(path, { ...g, conditions: [...g.conditions, item] });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-slate-800"><code className="font-semibold">{GO_NOTE}</code> on events that don&rsquo;t sell on GoTickets</p>
          <p className="text-xs text-slate-500 mt-0.5">
            Listings with <code>{GO_NOTE}</code> are kept off GoTickets, so it gets only the events that sell there.
            Pick which events with the rule below. Event pages can force it on or off for one event.
          </p>
        </div>
        <Switch on={enabled} label={`${GO_NOTE} on events matching the GoTickets rule`} tone="indigo" onChange={onToggle} />
      </div>

      <Impact preview={preview} failed={failed} loading={loading} enabled={enabled} />

      {/* Rule builder */}
      <div className="rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 bg-gradient-to-r from-purple-50 via-indigo-50 to-blue-50 border-b border-slate-100 text-sm font-semibold text-slate-800">Which events get <code>{GO_NOTE}</code></div>
        <div className="p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-800">
          <span>Add <code className="font-semibold">{GO_NOTE}</code> when</span>
          <MatchToggle value={rule.match} onChange={(m) => onChange({ ...rule, match: m })} label="Top-level match" />
          <span>of these are true</span>
        </div>

        <ul className="space-y-2">
          {rule.conditions.map((c, i) => (
            <li key={i}>
              {isGroup(c) ? (
                <div className="rounded-xl bg-purple-50/40 border border-dashed border-purple-200 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                    <span className="font-semibold text-slate-500 uppercase tracking-wide">{rule.match === 'all' ? 'and' : 'or'}</span>
                    <MatchToggle value={c.match} onChange={(m) => setAt([i], { ...c, match: m })} label={`Group ${i + 1} match`} />
                    <span>of:</span>
                    <button type="button" onClick={() => setAt([i], null)} aria-label={`Remove group ${i + 1}`}
                      className="ml-auto p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"><Trash2 className="w-3.5 h-3.5" aria-hidden /></button>
                  </div>
                  <ul className="space-y-2">
                    {c.conditions.map((cc, j) => (
                      <li key={j}>
                        <ConditionRow c={cc as GoCondition} joiner={j > 0 ? c.match : null} categories={categories}
                          onChange={(next) => setAt([i, j], next)} onRemove={() => setAt([i, j], null)} />
                      </li>
                    ))}
                  </ul>
                  <AddButton onClick={() => addTo([i], newCondition())}>Add to this group</AddButton>
                </div>
              ) : (
                <ConditionRow c={c} joiner={i > 0 ? rule.match : null} categories={categories}
                  onChange={(next) => setAt([i], next)} onRemove={() => setAt([i], null)} />
              )}
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap gap-2 pt-1 border-t border-slate-100 mt-1 !pt-3">
          <AddButton primary onClick={() => addTo([], newCondition())}>Add condition</AddButton>
          <AddButton onClick={() => addTo([], { match: rule.match === 'all' ? 'any' : 'all', conditions: [newCondition('daysSinceGoSale'), newCondition('category')] })}>
            Add {rule.match === 'all' ? 'OR' : 'AND'} group
          </AddButton>
          <button type="button" onClick={() => onChange(DEFAULT_GO_RULE)}
            className="ml-auto inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500">
            <RotateCcw className="w-3.5 h-3.5" aria-hidden /> Default rule
          </button>
        </div>

        <Release rule={rule} onChange={onChange} />

        <p className="text-sm rounded-xl bg-indigo-50 text-indigo-900 px-3.5 py-2.5 ring-1 ring-indigo-100" aria-live="polite">
          <span className="font-semibold">Rule:</span> {describeGoRule(rule)}. {describeGoRelease(rule)}
        </p>
        </div>
      </div>

      {preview && preview.examples.length > 0 && (
        <details className="group rounded-2xl border border-slate-200 shadow-sm px-4 py-3">
          <summary className="cursor-pointer select-none text-sm font-medium text-slate-800 flex items-center gap-1.5 list-none [&::-webkit-details-marker]:hidden">
            <ChevronDown className="w-4 h-4 text-slate-400 transition-transform group-open:rotate-180" aria-hidden />
            Matching events with the most seats
            {preview.byCategory.length > 0 && (
              <span className="ml-auto text-xs font-normal text-slate-500 truncate">
                {preview.byCategory.slice(0, 4).map(([c, n]) => `${c} ${n}`).join(' · ')}
              </span>
            )}
          </summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-left text-slate-500">
                <tr><th className="font-medium py-1 pr-2">Event</th><th className="font-medium py-1 px-2 text-right">Seats</th><th className="font-medium py-1 px-2 text-right">Live</th><th className="font-medium py-1 px-2 text-right">Last GoTickets sale</th><th className="font-medium py-1 pl-2 text-right">Sales</th></tr>
              </thead>
              <tbody className="text-slate-700">
                {preview.examples.map((e, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className="py-1.5 pr-2"><span className="block truncate max-w-[16rem]">{e.name}</span><span className="text-slate-500">{e.category}</span></td>
                    <td className="py-1.5 px-2 text-right tabular-nums">{e.seats.toLocaleString()}</td>
                    <td className="py-1.5 px-2 text-right tabular-nums">{e.daysActive ?? '?'}d</td>
                    <td className="py-1.5 px-2 text-right tabular-nums">{e.daysSinceGoSale == null ? 'never' : `${e.daysSinceGoSale}d ago`}</td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">{e.sales}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}

function Impact({ preview, failed, loading, enabled }: { preview: Preview | null; failed: boolean; loading: boolean; enabled: boolean }) {
  if (failed) return <p className="text-xs text-amber-700 rounded-lg bg-amber-50 px-3 py-2">Couldn&rsquo;t work out the effect of this rule. Try again in a moment.</p>;
  if (!preview) return <p className="text-xs text-slate-500 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />Working out what this rule does…</p>;
  const now = preview.actualSent, next = preview.sent;
  const change = next.seats - now.seats;
  return (
    <section aria-label="GoTickets inventory" className={`rounded-2xl border p-4 shadow-sm ${enabled ? 'border-indigo-200 bg-gradient-to-br from-white via-indigo-50/40 to-purple-50/50' : 'border-slate-200 bg-slate-50'}`}>
      <div className="flex items-center gap-2">
        <h4 className="text-sm font-semibold text-slate-900">GoTickets inventory</h4>
        {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" aria-label="Updating" />}
      </div>
      {preview.lastExportAt == null ? (
        <p className="mt-2 text-xs text-slate-600">No export recorded yet. Inventory shows after the next one.</p>
      ) : (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-3">
            <Inventory label="On GoTickets now" tone="text-emerald-700" n={now} />
            <Inventory label={enabled ? 'With this rule' : 'With this rule switched on'} tone="text-indigo-700" n={next}
              note={change === 0 ? 'no change' : `${change > 0 ? '+' : '−'}${Math.abs(change).toLocaleString()} tickets`} />
          </dl>
          <p className="mt-2 text-xs text-slate-500">From the last export, {moment(preview.lastExportAt).fromNow()}.</p>
        </>
      )}
      <p className="mt-3 text-xs text-slate-600">
        <b className="tabular-nums text-slate-800">{preview.matched.toLocaleString()}</b> of {preview.active.toLocaleString()} active events kept off GoTickets by this rule.
      </p>
      <PastCheck check={preview.pastCheck} />
    </section>
  );
}

/** The rule replayed over past GoTickets sales: what it would have cost. */
function PastCheck({ check }: { check: Preview['pastCheck'] }) {
  const bad = check.blocked > 0;
  return (
    <p className={`mt-3 text-sm rounded-xl px-3.5 py-2.5 ring-1 ${bad ? 'bg-amber-50 text-amber-900 ring-amber-200' : 'bg-emerald-50 text-emerald-900 ring-emerald-200'}`}>
      <span className="font-semibold">Past sales check:</span>{' '}
      {check.sales === 0
        ? `no GoTickets sales on today's events in the last ${check.days} days to check against.`
        : bad
          ? <>this rule would have blocked at least <b className="tabular-nums">{check.blocked}</b> of {check.sales} GoTickets sales (<b className="tabular-nums">${check.blockedRevenue.toLocaleString()}</b> of ${check.revenue.toLocaleString()}) on today&rsquo;s events in the last {check.days} days.</>
          : `none of the ${check.sales} GoTickets sales on today's events in the last ${check.days} days would have been blocked.`}
      <span className="block text-xs opacity-80 mt-0.5">Days with no inventory snapshot count as inventory not moving.</span>
    </p>
  );
}

/** When a held event goes to GoTickets anyway: close to the event, and on trial days. */
function Release({ rule, onChange }: { rule: GoGroup; onChange: (r: GoGroup) => void }) {
  const num = 'h-8 w-16 rounded-lg ring-1 ring-slate-300 bg-white text-sm px-2 tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500';
  const set = (k: 'releaseDays' | 'trialEvery' | 'trialDays') => (e: React.ChangeEvent<HTMLInputElement>) =>
    onChange({ ...rule, [k]: Math.max(0, parseInt(e.target.value) || 0) });
  const v = (k: 'releaseDays' | 'trialEvery' | 'trialDays') => rule[k] ?? GO_RELEASE_DEFAULTS[k];
  return (
    <fieldset className="rounded-xl bg-emerald-50/50 ring-1 ring-emerald-100 px-3.5 py-3 space-y-2 text-sm text-slate-800">
      <legend className="sr-only">When held events still go to GoTickets</legend>
      <p className="text-xs font-semibold text-emerald-800 uppercase tracking-wide">Still send to GoTickets</p>
      <label className="flex flex-wrap items-center gap-2">
        In the last <input type="number" min={0} className={num} value={v('releaseDays')} onChange={set('releaseDays')} aria-label="Days before the event" /> days before the event
        <span className="text-xs text-slate-500">(most GoTickets sales happen then; 0 = off)</span>
      </label>
      <label className="flex flex-wrap items-center gap-2">
        For <input type="number" min={0} className={num} value={v('trialDays')} onChange={set('trialDays')} aria-label="Trial days" /> days
        in every <input type="number" min={0} className={num} value={v('trialEvery')} onChange={set('trialEvery')} aria-label="Trial cycle days" /> days live, as a trial
        <span className="text-xs text-slate-500">(a sale there takes it off the hold list; 0 = off)</span>
      </label>
    </fieldset>
  );
}

function Inventory({ label, tone, n, note }: { label: string; tone: string; n: { seats: number; rows: number }; note?: string }) {
  return (
    <div className="rounded-xl bg-white ring-1 ring-slate-200 px-3.5 py-3">
      <dt className="text-xs font-medium text-slate-600">{label}</dt>
      <dd className={`text-2xl font-bold tabular-nums ${tone}`}>{n.seats.toLocaleString()} <span className="text-sm font-medium text-slate-500">tickets</span></dd>
      <dd className="text-xs text-slate-600 tabular-nums">{n.rows.toLocaleString()} listings{note && <span className="text-slate-500"> · {note}</span>}</dd>
    </div>
  );
}

function ConditionRow({ c, joiner, categories, onChange, onRemove }: {
  c: GoCondition; joiner: GoMatch | null; categories: string[];
  onChange: (c: GoCondition) => void; onRemove: () => void;
}) {
  const meta = GO_FIELDS[c.field];
  const control = 'h-8 rounded-lg ring-1 ring-slate-300 bg-white text-sm px-2 focus:outline-none focus:ring-2 focus:ring-indigo-500';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-8 text-[11px] font-semibold uppercase tracking-wide text-slate-500 text-right" aria-hidden>{joiner ? (joiner === 'all' ? 'and' : 'or') : 'if'}</span>
      <select aria-label="Fact" value={c.field} onChange={(e) => onChange(newCondition(e.target.value as GoField))} className={`${control} min-w-0 flex-1 sm:flex-none sm:w-64`}>
        {GO_FIELD_KEYS.map((k) => <option key={k} value={k}>{GO_FIELDS[k].label}</option>)}
      </select>
      {meta.kind === 'number' ? (
        <>
          <select aria-label="Comparison" value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as 'gte' | 'lte' })} className={`${control} w-32`}>
            <option value="gte">≥ at least</option>
            <option value="lte">≤ at most</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <input type="number" min={0} aria-label={`${meta.label} value`} value={c.value as number}
              onChange={(e) => onChange({ ...c, value: Math.max(0, parseInt(e.target.value) || 0) })} className={`${control} w-20 tabular-nums`} />
            {meta.unit}
          </label>
        </>
      ) : (
        <>
          <select aria-label="Comparison" value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as 'in' | 'notIn' })} className={`${control} w-24`}>
            <option value="in">is</option>
            <option value="notIn">is not</option>
          </select>
          <div role="group" aria-label="Categories" className="flex flex-wrap gap-1">
            {categories.map((cat) => {
              const on = (c.value as string[]).includes(cat);
              return (
                <button key={cat} type="button" aria-pressed={on}
                  onClick={() => onChange({ ...c, value: on ? (c.value as string[]).filter((x) => x !== cat) : [...(c.value as string[]), cat] })}
                  className={`h-7 px-2 rounded-md text-xs ring-1 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${on ? 'bg-indigo-600 text-white ring-indigo-600' : 'bg-white text-slate-700 ring-slate-300 hover:ring-slate-400'}`}>
                  {cat}
                </button>
              );
            })}
          </div>
        </>
      )}
      <button type="button" onClick={onRemove} aria-label={`Remove condition: ${meta.label}`}
        className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"><Trash2 className="w-3.5 h-3.5" aria-hidden /></button>
      {meta.help && <span className="basis-full pl-10 text-xs text-slate-500">{meta.help}</span>}
    </div>
  );
}

function MatchToggle({ value, onChange, label }: { value: GoMatch; onChange: (m: GoMatch) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-grid grid-cols-2 rounded-lg bg-slate-100 p-0.5 text-xs">
      {([['all', 'ALL (AND)'], ['any', 'ANY (OR)']] as const).map(([m, text]) => (
        <button key={m} type="button" role="radio" aria-checked={value === m} onClick={() => onChange(m)}
          className={`px-3 py-1.5 rounded-md text-xs transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${value === m ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
          {text}
        </button>
      ))}
    </div>
  );
}

function AddButton({ onClick, children, primary }: { onClick: () => void; children: React.ReactNode; primary?: boolean }) {
  return (
    <button type="button" onClick={onClick}
      className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl text-sm font-semibold transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 ${primary
        ? 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white hover:from-purple-700 hover:to-indigo-700 shadow-md shadow-purple-200'
        : 'bg-white text-indigo-700 border border-indigo-200 hover:bg-indigo-50 shadow-sm'}`}>
      <Plus className="w-4 h-4" aria-hidden /> {children}
    </button>
  );
}
