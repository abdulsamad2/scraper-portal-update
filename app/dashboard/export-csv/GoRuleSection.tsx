'use client';

import React, { useEffect, useRef, useState } from 'react';
import moment from 'moment';
import { Plus, Trash2, RotateCcw, ChevronDown, Loader2, Check } from 'lucide-react';
import { previewGoRule } from '../../../actions/csvActions';
import {
  GO_FIELDS, GO_FIELD_KEYS, DEFAULT_GO_RULE, GO_PRESETS, GO_RELEASE_DEFAULTS, presetOf, describeGoRule, describeGoRelease, isGroup,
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

  const preset = presetOf(rule);

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-4">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-slate-900">Keep slow events off GoTickets</p>
          <p className="text-sm text-slate-600 mt-1 max-w-prose">
            Events that are far away and not selling are held back from GoTickets, so it only gets the ones likely to sell there.
            A held event goes back by itself when it gets closer or starts selling. Other marketplaces are not affected.
          </p>
        </div>
        <Switch on={enabled} label="Keep slow events off GoTickets" tone="indigo" onChange={onToggle} />
      </div>

      {/* Step 1: how strict */}
      <div>
        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">1. How strict should it be?</p>
        <div role="radiogroup" aria-label="Rule strength" className="grid sm:grid-cols-2 gap-2">
          {GO_PRESETS.map((p) => {
            const on = preset === p.key;
            return (
              <button key={p.key} type="button" role="radio" aria-checked={on} onClick={() => onChange(p.rule)}
                className={`text-left rounded-xl px-3.5 py-3 ring-1 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${on ? 'bg-indigo-50 ring-indigo-400' : 'bg-white ring-slate-200 hover:ring-slate-300'}`}>
                <span className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <span className={`w-4 h-4 rounded-full flex items-center justify-center ring-1 ${on ? 'bg-indigo-600 ring-indigo-600 text-white' : 'bg-white ring-slate-300 text-transparent'}`} aria-hidden><Check className="w-3 h-3" /></span>
                  {p.name}
                  {p.rule === DEFAULT_GO_RULE && <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 ring-1 ring-emerald-200 rounded-full px-2 py-0.5">Recommended</span>}
                </span>
                <span className="block text-xs text-slate-600 mt-1 pl-6">{p.summary}</span>
              </button>
            );
          })}
        </div>
        {preset === null && (
          <p className="mt-2 text-xs text-slate-600">You are using a <b className="text-slate-800">custom rule</b>. Pick one above to replace it, or adjust it under &ldquo;Fine-tune&rdquo; below.</p>
        )}
      </div>

      {/* Step 2: what it does */}
      <div>
        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">2. What this does</p>
        <Impact preview={preview} failed={failed} loading={loading} enabled={enabled} />
      </div>

      {/* Step 3: the exact rule, for those who want it */}
      <details className="group rounded-xl ring-1 ring-slate-200">
        <summary className="cursor-pointer select-none px-4 py-3 flex items-center gap-2 text-sm font-medium text-slate-800 list-none [&::-webkit-details-marker]:hidden">
          <ChevronDown className="w-4 h-4 text-slate-400 transition-transform group-open:rotate-180" aria-hidden />
          3. Fine-tune the rule
          <span className="ml-auto text-xs font-normal text-slate-500">optional</span>
        </summary>
        <div className="px-4 pb-4 pt-1 space-y-3 border-t border-slate-100">
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-800 pt-3">
          <span>Hold an event when</span>
          <MatchToggle value={rule.match} onChange={(m) => onChange({ ...rule, match: m })} label="Top-level match" />
          <span>of these are true</span>
        </div>

        <ul className="space-y-2">
          {rule.conditions.map((c, i) => (
            <li key={i}>
              {isGroup(c) ? (
                <div className="rounded-xl bg-slate-50 border border-dashed border-slate-300 p-3 space-y-2.5">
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

        <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
          <AddButton primary onClick={() => addTo([], newCondition())}>Add condition</AddButton>
          <AddButton onClick={() => addTo([], { match: rule.match === 'all' ? 'any' : 'all', conditions: [newCondition('daysSinceGoSale'), newCondition('category')] })}>
            Add {rule.match === 'all' ? 'OR' : 'AND'} group
          </AddButton>
          <button type="button" onClick={() => onChange(DEFAULT_GO_RULE)}
            className="ml-auto inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-sm font-medium text-slate-700 bg-white ring-1 ring-slate-200 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500">
            <RotateCcw className="w-3.5 h-3.5" aria-hidden /> Back to recommended
          </button>
        </div>

        <Release rule={rule} onChange={onChange} />

        <p className="text-sm rounded-lg bg-slate-50 text-slate-700 px-3.5 py-2.5" aria-live="polite">
          <span className="font-semibold text-slate-900">In words:</span> hold when {describeGoRule(rule)}. {describeGoRelease(rule)}
          <span className="block text-xs text-slate-500 mt-1">Held listings carry the note <code>{GO_NOTE}</code> in the CSV. An event page can force one event on or off.</span>
        </p>
        </div>
      </details>

      {preview && preview.examples.length > 0 && (
        <details className="group rounded-xl ring-1 ring-slate-200 px-4 py-3">
          <summary className="cursor-pointer select-none text-sm font-medium text-slate-800 flex items-center gap-2 list-none [&::-webkit-details-marker]:hidden">
            <ChevronDown className="w-4 h-4 text-slate-400 transition-transform group-open:rotate-180" aria-hidden />
            Which events would be held
            {preview.byCategory.length > 0 && (
              <span className="ml-auto text-xs font-normal text-slate-500 truncate">
                {preview.byCategory.slice(0, 4).map(([c, n]) => `${c} ${n}`).join(' · ')}
              </span>
            )}
          </summary>
          <div className="mt-2 overflow-x-auto">
            <p className="text-xs text-slate-500 mb-1">The ten with the most tickets.</p>
            <table className="w-full text-xs">
              <thead className="text-left text-slate-500">
                <tr><th className="font-medium py-1 pr-2">Event</th><th className="font-medium py-1 px-2 text-right">Tickets</th><th className="font-medium py-1 px-2 text-right">Listed for</th><th className="font-medium py-1 px-2 text-right">Last GoTickets sale</th><th className="font-medium py-1 pl-2 text-right">Sales so far</th></tr>
              </thead>
              <tbody className="text-slate-700">
                {preview.examples.map((e, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className="py-1.5 pr-2"><span className="block truncate max-w-[16rem]">{e.name}</span><span className="text-slate-500">{e.category}</span></td>
                    <td className="py-1.5 px-2 text-right tabular-nums">{e.seats.toLocaleString()}</td>
                    <td className="py-1.5 px-2 text-right tabular-nums">{e.daysActive ?? '?'} days</td>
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

/** The rule's effect in plain numbers: how much stays on GoTickets, how much is held, and what it would have cost. */
function Impact({ preview, failed, loading, enabled }: { preview: Preview | null; failed: boolean; loading: boolean; enabled: boolean }) {
  if (failed) return <p className="text-sm text-amber-800 rounded-lg bg-amber-50 px-3.5 py-2.5">Couldn&rsquo;t work out the effect of this rule. Try again in a moment.</p>;
  if (!preview) return <p className="text-sm text-slate-500 flex items-center gap-1.5"><Loader2 className="w-4 h-4 animate-spin" aria-hidden />Working out what this rule does…</p>;
  const { held, sent } = preview;
  const total = held.rows + sent.rows;
  const heldPct = total ? Math.round((held.rows / total) * 100) : 0;
  return (
    <section aria-label="Effect on GoTickets" className="rounded-xl ring-1 ring-slate-200 bg-white p-4 space-y-3">
      {preview.lastExportAt == null ? (
        <p className="text-sm text-slate-600">No export recorded yet. The numbers show after the next one.</p>
      ) : (
        <>
          <div className="flex items-baseline gap-2">
            <p className="text-sm text-slate-900">
              <b className="text-2xl font-bold tabular-nums text-slate-900">{heldPct}%</b> of listings would be held back
            </p>
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" aria-label="Updating" />}
          </div>
          <div className="flex h-3 rounded-full overflow-hidden bg-slate-100" role="img"
            aria-label={`${sent.rows.toLocaleString()} listings stay on GoTickets, ${held.rows.toLocaleString()} are held back`}>
            <span className="bg-emerald-500" style={{ width: `${100 - heldPct}%` }} />
            <span className="bg-slate-300" style={{ width: `${heldPct}%` }} />
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="flex items-center gap-1.5 text-slate-600"><span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden />Stay on GoTickets</dt>
              <dd className="font-semibold text-slate-900 tabular-nums">{sent.rows.toLocaleString()} listings</dd>
              <dd className="text-xs text-slate-500 tabular-nums">{sent.seats.toLocaleString()} tickets · {sent.events.toLocaleString()} events</dd>
            </div>
            <div>
              <dt className="flex items-center gap-1.5 text-slate-600"><span className="w-2 h-2 rounded-full bg-slate-300" aria-hidden />Held back</dt>
              <dd className="font-semibold text-slate-900 tabular-nums">{held.rows.toLocaleString()} listings</dd>
              <dd className="text-xs text-slate-500 tabular-nums">{held.seats.toLocaleString()} tickets · {held.events.toLocaleString()} events</dd>
            </div>
          </dl>
          <p className="text-xs text-slate-500">
            Counted on the last export, {moment(preview.lastExportAt).fromNow()}. On GoTickets right now: {preview.actualSent.rows.toLocaleString()} listings.
          </p>
        </>
      )}
      <PastCheck check={preview.pastCheck} />
      {!enabled && (
        <p className="text-sm rounded-lg bg-slate-50 text-slate-700 px-3.5 py-2.5">
          <b className="text-slate-900">Not active yet.</b> Nothing is held until you turn the switch on and press Save settings.
        </p>
      )}
    </section>
  );
}

/** The rule replayed over past GoTickets sales: what it would have cost. */
function PastCheck({ check }: { check: Preview['pastCheck'] }) {
  const bad = check.blocked > 0;
  return (
    <p className={`text-sm rounded-lg px-3.5 py-2.5 ${bad ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-900'}`}>
      <span className="font-semibold">The cost, looking back {check.days} days:</span>{' '}
      {check.sales === 0
        ? 'there were no GoTickets sales on today’s events to compare with.'
        : bad
          ? <>this rule would have stopped <b className="tabular-nums">{check.blocked}</b> of {check.sales} GoTickets sales, worth <b className="tabular-nums">${check.blockedRevenue.toLocaleString()}</b> of ${check.revenue.toLocaleString()}.</>
          : `none of the ${check.sales} GoTickets sales would have been stopped.`}
      <span className="block text-xs opacity-80 mt-0.5">Only events still listed today are counted, so this leans towards sales made far ahead of the event.</span>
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
    <fieldset className="rounded-lg bg-slate-50 px-3.5 py-3 space-y-2 text-sm text-slate-800">
      <legend className="sr-only">When held events still go to GoTickets</legend>
      <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide">Send a held event to GoTickets anyway</p>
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
      className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 ${primary
        ? 'bg-indigo-600 text-white hover:bg-indigo-700'
        : 'bg-white text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50'}`}>
      <Plus className="w-4 h-4" aria-hidden /> {children}
    </button>
  );
}
