'use client';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Ban, CalendarDays, MapPin, Pencil, Plus, Rows3, Trash2, X } from 'lucide-react';
import {
  saveVenueRule, setVenueRuleActive, deleteVenueRule, venueSections as loadVenueSections,
  type VenueRule, type VenueRuleInput,
} from '@/actions/venueExclusionActions';
import { parseRows, rulesForEvent, venueKey, type EventForRules } from '@/lib/venueExclusionRules';
import { CATEGORIES, SUB_CATEGORIES, categoryOf, isCategory } from '@/lib/eventCategories';
import Combobox from './Combobox';

const EMPTY: VenueRuleInput = { venue: '', category: '', subCategory: '', nameContains: '', section: '', excludeEntireSection: true, excludedRows: [], note: '' };
const input = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm placeholder:text-slate-400 focus:border-purple-400 focus:outline-none focus:ring-2 focus:ring-purple-100';
const upper = (s: string) => s.toUpperCase();

type Sections = Array<{ section: string; rows: string[] }>;

function scopeText(r: Pick<VenueRuleInput, 'category' | 'subCategory' | 'nameContains'>) {
  if (!r.category && !r.nameContains) return 'All events';
  const cat = r.category ? `${r.category}${r.subCategory ? ` › ${r.subCategory}` : ''} only` : '';
  return [cat, r.nameContains ? `name contains "${r.nameContains}"` : ''].filter(Boolean).join(', ');
}

/** On/off switch for a rule. */
function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: () => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} title={on ? 'Active: click to pause' : 'Paused: click to resume'} onClick={onChange} disabled={disabled}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 disabled:opacity-50 ${on ? 'bg-purple-600' : 'bg-slate-300'}`}>
      <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
    </button>
  );
}

/** Two choices side by side, one picked. */
function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg bg-slate-100 p-1">
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${value === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
          {text}
        </button>
      ))}
    </div>
  );
}

function Step({ n, title, children, hint }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="grid grid-cols-[1.75rem_1fr] gap-x-3">
      <span className="mt-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-purple-100 text-xs font-semibold text-purple-700">{n}</span>
      <div className="min-w-0 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          {hint && <p className="text-xs text-slate-500">{hint}</p>}
        </div>
        {children}
      </div>
    </section>
  );
}

export default function VenueRulesClient({ rules, venues, events, venueSections = loadVenueSections }: {
  rules: VenueRule[];
  venues: Array<{ venue: string; events: number }>;
  events: EventForRules[];
  venueSections?: (venue: string) => Promise<Sections>;
}) {
  const router = useRouter();
  const [form, setForm] = useState<VenueRuleInput | null>(null);
  const [some, setSome] = useState(false); // narrow to some events
  const [rows, setRows] = useState<string[]>([]);
  const [extraRows, setExtraRows] = useState('');
  const [rowFilter, setRowFilter] = useState('');
  const [sections, setSections] = useState<Sections>([]);
  const [loadingSections, setLoadingSections] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const panel = useRef<HTMLDivElement>(null);
  const isOpen = !!form;

  useEffect(() => {
    if (!isOpen) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setForm(null); };
    document.addEventListener('keydown', esc);
    panel.current?.focus();
    return () => document.removeEventListener('keydown', esc);
  }, [isOpen]);

  const loadSections = (venue: string) => {
    setSections([]);
    if (!venue) return;
    setLoadingSections(true);
    venueSections(venue).then(setSections).catch(() => setSections([])).finally(() => setLoadingSections(false));
  };
  const open = (r?: VenueRule) => {
    setError(''); setExtraRows(''); setRowFilter('');
    setForm(r ? { ...r, category: r.category ?? '', subCategory: r.subCategory ?? '', nameContains: r.nameContains ?? '', note: r.note ?? '' } : { ...EMPTY });
    setSome(!!(r?.category || r?.nameContains));
    setRows(r?.excludedRows ?? []);
    loadSections(r?.venue ?? '');
  };
  const set = (patch: Partial<VenueRuleInput>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const run = (key: string, fn: () => Promise<{ success: boolean; error?: string }>, after?: () => void) => {
    setBusy(key); setError('');
    start(async () => {
      try {
        const res = await fn();
        if (!res.success) { setError(res.error ?? 'Could not save.'); return; }
        after?.();
        router.refresh();
      } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(null); }
    });
  };

  // ── Live figures for the form ──
  const draft = form ? { ...form, category: some ? form.category : '', subCategory: some && form.category ? form.subCategory : '', nameContains: some ? form.nameContains : '' } : null;
  const atVenue = useMemo(() => (form?.venue ? events.filter((e) => venueKey(e.Venue) === venueKey(form.venue)) : []), [events, form?.venue]);
  const covered = draft?.venue ? atVenue.filter((e) => rulesForEvent(e, [{ ...draft, excludedRows: [] }]).length).length : 0;
  // Sub categories seen at this venue first, then the usual ones for the category
  const subOptions = useMemo(() => {
    const cat = form?.category;
    if (!isCategory(cat)) return [];
    const seen = atVenue.map((e) => categoryOf(e)).filter((c) => c.category === cat && c.subCategory).map((c) => c.subCategory as string);
    return [...new Set([...seen, ...SUB_CATEGORIES[cat], ...(form?.subCategory ? [form.subCategory] : [])])];
  }, [atVenue, form?.category, form?.subCategory]);
  const picked = sections.find((x) => x.section === form?.section);
  const seenRows = picked?.rows ?? [];
  const has = (r: string) => rows.some((x) => upper(x) === upper(r));
  const toggleRow = (r: string) => setRows((cur) => (has(r) ? cur.filter((x) => upper(x) !== upper(r)) : [...cur, r]));
  const otherRows = rows.filter((r) => !seenRows.some((x) => upper(x) === upper(r)));
  const finalRows = [...new Map([...rows, ...parseRows(extraRows)].map((r) => [upper(r), r])).values()];
  const visibleRows = [...seenRows, ...otherRows].filter((r) => !rowFilter.trim() || upper(r).includes(upper(rowFilter.trim())));
  const ready = !!(form?.venue && form.section && (form.excludeEntireSection || finalRows.length));

  const venueOptions = useMemo(() => {
    const list = venues.map((v) => ({ value: v.venue, label: v.venue, hint: `${v.events} upcoming` }));
    return form?.venue && !venues.some((v) => v.venue === form.venue) ? [{ value: form.venue, label: form.venue, hint: 'no upcoming' }, ...list] : list;
  }, [venues, form?.venue]);
  const sectionOptions = sections.map((s) => ({ value: s.section, label: `Section ${s.section}`, hint: `${s.rows.length} rows` }));
  if (form?.section && !picked && !loadingSections) sectionOptions.unshift({ value: form.section, label: `Section ${form.section}`, hint: 'not on sale now' });

  // ── The list, grouped by venue ──
  const groups = useMemo(() => {
    const m = new Map<string, VenueRule[]>();
    for (const r of rules) { const k = r.venue.split(',')[0].trim(); m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rules]);
  const active = useMemo(() => rules.filter((r) => r.isActive), [rules]);
  const eventsCovered = useMemo(() => events.filter((e) => rulesForEvent(e, active).length).length, [events, active]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-4 px-6 py-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <Link href="/dashboard/exclusions" className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-purple-700">
              <ArrowLeft size={12} /> Exclusion rules
            </Link>
            <h1 className="mt-1.5 text-xl font-bold text-slate-900">Venue exclusions</h1>
            <p className="mt-1 text-sm leading-relaxed text-slate-500">
              Seats you never want listed at a venue. A rule covers every event there, or only some, and applies to events
              added later too. Changes take effect from the next CSV build.
            </p>
          </div>
          <button onClick={() => open()} className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-purple-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-300">
            <Plus size={15} /> Add rule
          </button>
        </div>
        <dl className="grid grid-cols-3 divide-x divide-slate-100 border-t border-slate-100 bg-slate-50/60">
          {[['Active rules', `${active.length}`, rules.length > active.length ? `${rules.length - active.length} paused` : ''],
            ['Venues', `${new Set(active.map((r) => venueKey(r.venue))).size}`, ''],
            ['Upcoming events affected', `${eventsCovered}`, `of ${events.length}`]].map(([label, value, note]) => (
            <div key={label} className="px-4 py-3 sm:px-6">
              <dt className="text-xs text-slate-500">{label}</dt>
              <dd className="mt-0.5 text-lg font-semibold tabular-nums text-slate-900">{value} {note && <span className="text-xs font-normal text-slate-400">{note}</span>}</dd>
            </div>
          ))}
        </dl>
      </div>

      {error && !form && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">{error}</p>}

      {/* Rules */}
      {groups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-purple-50 text-purple-600"><Ban size={20} /></span>
          <p className="mt-3 text-sm font-semibold text-slate-800">No venue rules yet</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-slate-500">Keep a section, or some of its rows, off sale at every event at a venue.</p>
          <button onClick={() => open()} className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-700">
            <Plus size={14} /> Add the first rule
          </button>
        </div>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          {groups.map(([venue, list]) => {
            const affected = events.filter((e) => rulesForEvent(e, list.filter((r) => r.isActive)).length).length;
            return (
              <section key={venue} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
                  <h2 className="flex min-w-0 items-center gap-2 font-semibold text-slate-900">
                    <MapPin size={15} className="shrink-0 text-purple-500" /><span className="truncate">{venue}</span>
                  </h2>
                  <span className="shrink-0 text-xs text-slate-500">{list.length} {list.length === 1 ? 'rule' : 'rules'}, {affected} upcoming {affected === 1 ? 'event' : 'events'}</span>
                </header>
                <ul className="divide-y divide-slate-100">
                  {list.map((r) => (
                    <li key={r._id} className={`flex items-start gap-4 px-5 py-3.5 transition-opacity ${r.isActive ? '' : 'opacity-55'}`}>
                      <span className="mt-0.5 flex h-10 min-w-[3.5rem] flex-col items-center justify-center rounded-lg bg-slate-100 px-2 leading-none">
                        <span className="text-[10px] text-slate-500">Section</span>
                        <span className="mt-1 text-sm font-semibold text-slate-900">{r.section}</span>
                      </span>
                      <div className="min-w-0 flex-1">
                        {r.excludeEntireSection ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700"><Ban size={11} /> Whole section</span>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="mr-0.5 text-xs text-slate-500">Rows</span>
                            {r.excludedRows.slice(0, 14).map((x) => <span key={x} className="rounded bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-800">{x}</span>)}
                            {r.excludedRows.length > 14 && <span className="text-xs text-slate-400">+{r.excludedRows.length - 14} more</span>}
                          </div>
                        )}
                        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
                          <span className="inline-flex items-center gap-1"><CalendarDays size={11} />{scopeText(r)}</span>
                          <span>{r.events ?? 0} upcoming</span>
                          {!r.isActive && <span className="font-medium text-slate-600">Paused</span>}
                        </p>
                        {r.note && <p className="mt-1 text-xs italic text-slate-500">{r.note}</p>}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Switch on={r.isActive} label={`Rule for section ${r.section} active`} disabled={busy === r._id}
                          onChange={() => run(r._id, () => setVenueRuleActive(r._id, !r.isActive))} />
                        <button onClick={() => open(r)} aria-label={`Edit rule for section ${r.section}`} className="ml-1 rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><Pencil size={14} /></button>
                        <button aria-label={`Delete rule for section ${r.section}`} disabled={busy === r._id}
                          onClick={() => { if (confirm(`Delete the rule for section ${r.section} at ${r.venue}? Its seats can be listed again from the next CSV build.`)) run(r._id, () => deleteVenueRule(r._id)); }}
                          className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 size={14} /></button>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {/* Add / edit panel */}
      {form && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0 bg-slate-900/30" onClick={() => setForm(null)} aria-hidden />
          <div ref={panel} tabIndex={-1} role="dialog" aria-modal aria-labelledby="venue-rule-title"
            className="relative flex h-full w-full max-w-xl flex-col bg-white shadow-2xl outline-none">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <h2 id="venue-rule-title" className="text-base font-semibold text-slate-900">{form._id ? 'Edit venue rule' : 'New venue rule'}</h2>
              <button onClick={() => setForm(null)} aria-label="Close" className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X size={18} /></button>
            </div>

            <form id="venue-rule-form" className="flex-1 space-y-7 overflow-y-auto px-6 py-6"
              onSubmit={(e) => { e.preventDefault(); if (ready && draft) run('save', () => saveVenueRule({ ...draft, excludedRows: form.excludeEntireSection ? [] : finalRows }), () => setForm(null)); }}>
              <Step n={1} title="Venue">
                <Combobox options={venueOptions} value={form.venue} placeholder="Choose a venue"
                  onChange={(v) => { set({ venue: v, section: '' }); setRows([]); loadSections(v); }} />
              </Step>

              <Step n={2} title="Which events" hint={form.venue ? `${covered} of ${atVenue.length} upcoming events at this venue` : undefined}>
                <Segmented label="Which events" value={some ? 'some' : 'all'} options={[['all', 'All events'], ['some', 'Only some']]} onChange={(v) => setSome(v === 'some')} />
                {some && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-600">Event type</span>
                      <select value={form.category ?? ''} className={input} onChange={(e) => set({ category: e.target.value, subCategory: '' })}>
                        <option value="">Any event type</option>
                        {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                      </select>
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-600">Sub category</span>
                      <select value={form.subCategory ?? ''} className={input} disabled={!form.category} onChange={(e) => set({ subCategory: e.target.value })}>
                        <option value="">{form.category ? 'Any sub category' : 'Pick an event type first'}</option>
                        {subOptions.map((s) => <option key={s}>{s}</option>)}
                      </select>
                    </label>
                    <label className="block sm:col-span-2">
                      <span className="mb-1 block text-xs font-medium text-slate-600">Name contains</span>
                      <input value={form.nameContains ?? ''} className={input} placeholder="e.g. Rangers" onChange={(e) => set({ nameContains: e.target.value })} />
                    </label>
                  </div>
                )}
              </Step>

              <Step n={3} title="Seats to keep off sale">
                <Combobox options={sectionOptions} value={form.section} disabled={!form.venue} loading={loadingSections}
                  placeholder={form.venue ? 'Choose a section' : 'Choose a venue first'}
                  emptyText={sections.length ? 'No section matches' : 'No scraped sections at this venue'}
                  footer={{ label: 'Section not listed? Type it in the search', onPick: (q) => { if (q) { set({ section: q }); setRows([]); } } }}
                  onChange={(v) => { set({ section: v }); setRows([]); setRowFilter(''); }} />

                {form.section && (
                  <Segmented label="What to exclude" value={form.excludeEntireSection ? 'all' : 'rows'}
                    options={[['all', 'Whole section'], ['rows', 'Some rows']]} onChange={(v) => set({ excludeEntireSection: v === 'all' })} />
                )}

                {form.section && !form.excludeEntireSection && (
                  <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                        <Rows3 size={13} /> {finalRows.length ? `${finalRows.length} ${finalRows.length === 1 ? 'row' : 'rows'} selected` : 'Pick rows'}
                      </p>
                      {seenRows.length > 0 && (
                        <div className="flex items-center gap-3 text-xs font-medium">
                          {seenRows.length > 20 && (
                            <input value={rowFilter} onChange={(e) => setRowFilter(e.target.value)} placeholder="Find row" aria-label="Find row"
                              className="w-24 rounded-md border border-slate-200 px-2 py-1 text-xs focus:border-purple-400 focus:outline-none" />
                          )}
                          <button type="button" onClick={() => setRows([...new Set([...otherRows, ...seenRows])])} className="text-purple-700 hover:underline">Select all</button>
                          <button type="button" onClick={() => setRows([])} className="text-slate-500 hover:underline">Clear</button>
                        </div>
                      )}
                    </div>
                    {visibleRows.length > 0 ? (
                      <div className="grid max-h-56 grid-cols-[repeat(auto-fill,minmax(3.25rem,1fr))] gap-1.5 overflow-y-auto pr-1">
                        {visibleRows.map((r) => (
                          <button key={r} type="button" aria-pressed={has(r)} onClick={() => toggleRow(r)}
                            className={`rounded-md border px-2 py-1.5 text-xs font-semibold transition-colors ${has(r) ? 'border-purple-600 bg-purple-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-purple-300 hover:bg-purple-50'}`}>
                            {r}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">{seenRows.length ? 'No row matches.' : 'No rows scraped for this section right now. Type them below.'}</p>
                    )}
                    <label className="block">
                      <span className="mb-1 block text-xs text-slate-500">Rows not in the list (comma separated, ranges like 1-5)</span>
                      <input value={extraRows} className={input} placeholder="e.g. A, B, 1-3" onChange={(e) => setExtraRows(e.target.value)} />
                    </label>
                  </div>
                )}
              </Step>

              <Step n={4} title="Note" hint="Optional: why these seats are kept off sale">
                <input value={form.note ?? ''} className={input} placeholder="e.g. Obstructed view" onChange={(e) => set({ note: e.target.value })} />
              </Step>
            </form>

            <div className="space-y-3 border-t border-slate-100 bg-slate-50/70 px-6 py-4">
              <p className="text-sm leading-relaxed text-slate-600">
                {ready && draft ? (
                  <>
                    <span className="font-medium text-slate-900">
                      {form.excludeEntireSection ? `All of section ${form.section}` : `Section ${form.section}, ${finalRows.length === 1 ? 'row' : 'rows'} ${finalRows.slice(0, 8).join(', ')}${finalRows.length > 8 ? ` and ${finalRows.length - 8} more` : ''}`}
                    </span>{' '}
                    will not be listed at {form.venue.split(',')[0]}
                    {draft.category || draft.nameContains ? ` (${scopeText(draft)})` : ''}: {covered} upcoming {covered === 1 ? 'event' : 'events'} now.
                  </>
                ) : (
                  <span className="text-slate-400">Choose a venue and a section{form.section && !form.excludeEntireSection ? ', then at least one row' : ''}.</span>
                )}
              </p>
              {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setForm(null)} className="rounded-lg px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-200/60">Cancel</button>
                <button form="venue-rule-form" disabled={!ready || pending}
                  className="rounded-lg bg-purple-600 px-5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-purple-700 disabled:cursor-not-allowed disabled:opacity-40">
                  {busy === 'save' ? 'Saving…' : form._id ? 'Save changes' : 'Add rule'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
