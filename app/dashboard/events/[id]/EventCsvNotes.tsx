'use client';

import React, { useEffect, useState, useTransition } from 'react';
import { StickyNote, X, Loader2 } from 'lucide-react';
import { getEventCsvNotes, setEventCsvNotes } from '@/actions/csvActions';
import {
  DEFAULT_INTERNAL_NOTES, TEAM_INTERNAL_NOTES, GO_NOTE, MAX_CSV_NOTES,
  parseNotes, includesNote, buildCsvNoteRules, eventInternalNotes, type CsvNoteLists,
} from '@/lib/csvNotes';

type Info = Exclude<Awaited<ReturnType<typeof getEventCsvNotes>>, { error: string }>;
type Choice = 'auto' | 'always' | 'never';

const CHOICES: Array<[Choice, string]> = [['auto', 'Auto'], ['always', 'Always'], ['never', 'Never']];
const without = (list: string[], n: string) => list.filter((x) => x.toLowerCase() !== n.toLowerCase());

/** This event's internal notes: Auto / Always / Never per note, extra notes, and what the CSV will send. */
export default function EventCsvNotes({ eventId }: { eventId: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [own, setOwn] = useState<CsvNoteLists>({ csvNotesAdd: [], csvNotesRemove: [] });
  const [saved, setSaved] = useState('');
  const [draft, setDraft] = useState('');
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    getEventCsvNotes(eventId).then((r) => {
      if ('error' in r) { setError(r.error ?? 'Could not load'); return; }
      setInfo(r); setOwn(r.own); setSaved(JSON.stringify(r.own));
    }).catch(() => setError('Could not load the notes'));
  }, [eventId]);

  if (error) return <Card><p className="text-xs text-rose-700">{error}</p></Card>;
  if (!info) return <Card><p className="text-xs text-slate-500 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />Loading notes…</p></Card>;

  const choiceOf = (n: string): Choice => includesNote(own.csvNotesAdd, n) ? 'always' : includesNote(own.csvNotesRemove, n) ? 'never' : 'auto';
  const choose = (n: string, c: Choice) => setOwn((o) => ({
    csvNotesAdd: c === 'always' ? [...without(o.csvNotesAdd, n), n] : without(o.csvNotesAdd, n),
    csvNotesRemove: c === 'never' ? [...without(o.csvNotesRemove, n), n] : without(o.csvNotesRemove, n),
  }));

  const globalRemoved = (n: string) => includesNote(info.global.csvNotesRemove, n);
  const goApplies = info.go.switchOn && info.go.quiet;
  const known: Array<{ note: string; why: string; applies: boolean }> = [
    ...DEFAULT_INTERNAL_NOTES.map((n) => ({ note: n, why: globalRemoved(n) ? 'Switched off on Export CSV' : 'On every listing', applies: !globalRemoved(n) })),
    ...TEAM_INTERNAL_NOTES.map((n) => ({
      note: n,
      why: globalRemoved(n) ? 'Switched off on Export CSV' : info.team ? `MLB/NFL event (matched “${info.team}”)` : 'Not an MLB/NFL event',
      applies: !!info.team && !globalRemoved(n),
    })),
    {
      note: GO_NOTE,
      why: !info.go.switchOn ? 'Off on Export CSV'
        : info.go.fact
          ? `${info.go.quiet ? 'Matches' : info.go.released === 'near-event' ? 'Close to the event, so on GoTickets:' : info.go.released === 'trial' ? 'On a GoTickets trial today:' : 'Doesn’t match'} the GoTickets rule (live ${info.go.fact.daysActive ?? '?'}d, ${info.go.fact.daysSinceGoSale == null ? 'never sold on GoTickets' : `last GoTickets sale ${info.go.fact.daysSinceGoSale}d ago`}${info.go.fact.stockDrop2d != null ? `, inventory ${info.go.fact.stockDrop2d >= 0 ? 'down' : 'up'} ${Math.abs(info.go.fact.stockDrop2d)}% in 2 days` : ''})`
          : 'Doesn’t match the GoTickets rule',
      applies: goApplies && !globalRemoved(GO_NOTE),
    },
    ...info.global.csvNotesAdd.filter((n) => !includesNote([...DEFAULT_INTERNAL_NOTES, ...TEAM_INTERNAL_NOTES, GO_NOTE], n))
      .map((n) => ({ note: n, why: 'Added to every listing on Export CSV', applies: true })),
  ];
  const knownNotes = known.map((k) => k.note);
  const extra = own.csvNotesAdd.filter((n) => !includesNote(knownNotes, n));
  const result = eventInternalNotes(!!info.team, goApplies, buildCsvNoteRules(info.global), buildCsvNoteRules(own));
  const dirty = JSON.stringify(own) !== saved;

  const addDraft = () => {
    const notes = parseNotes(draft).filter((n) => !includesNote(own.csvNotesAdd, n));
    if (notes.length) setOwn((o) => ({
      csvNotesAdd: [...o.csvNotesAdd, ...notes].slice(0, MAX_CSV_NOTES),
      csvNotesRemove: o.csvNotesRemove.filter((n) => !includesNote(notes, n)),
    }));
    setDraft('');
  };
  const save = () => startTransition(async () => {
    const r = await setEventCsvNotes(eventId, own.csvNotesAdd, own.csvNotesRemove).catch(() => ({ error: 'Save failed' }));
    if ('error' in r && r.error) { setError(r.error); return; }
    const next = { csvNotesAdd: (r as CsvNoteLists).csvNotesAdd, csvNotesRemove: (r as CsvNoteLists).csvNotesRemove };
    setOwn(next); setSaved(JSON.stringify(next));
  });

  return (
    <Card aside={dirty ? <span className="text-xs font-medium text-amber-600">Unsaved</span> : <span className="text-xs text-slate-400">Saved</span>}>
      <div className="rounded-xl bg-slate-900 px-3.5 py-2.5">
        <p className="text-xs text-slate-300">This event&rsquo;s listings will carry</p>
        <p className="font-mono text-sm text-slate-100 break-words" aria-live="polite">{result || <span className="text-amber-400">(blank)</span>}</p>
      </div>

      <ul className="mt-3 space-y-2">
        {known.map(({ note, why, applies }) => {
          const c = choiceOf(note);
          return (
            <li key={note} className="rounded-xl border border-slate-200 px-3 py-2.5 hover:border-indigo-200 transition-colors">
              <div className="flex items-center gap-2">
                <code className="text-sm font-semibold text-slate-900">{note}</code>
                <span className={`text-[11px] font-medium px-1.5 rounded ${applies ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                  {applies ? 'applies' : 'not applied'}
                </span>
                <div role="radiogroup" aria-label={`${note} on this event`} className="ml-auto grid grid-cols-3 rounded-lg bg-slate-100 p-0.5 text-xs">
                  {CHOICES.map(([v, label]) => (
                    <button key={v} type="button" role="radio" aria-checked={c === v} onClick={() => choose(note, v)}
                      className={`px-2.5 py-1 rounded-md font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${c === v
                        ? `bg-white font-semibold shadow-sm ${v === 'always' ? 'text-emerald-700' : v === 'never' ? 'text-rose-700' : 'text-slate-900'}`
                        : 'text-slate-600 hover:text-slate-900'}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-xs text-slate-500 mt-1">Auto: {why}</p>
            </li>
          );
        })}
      </ul>

      <div className="mt-3">
        <label htmlFor={`extra-notes-${eventId}`} className="block text-xs font-medium text-slate-700 mb-1">Extra notes for this event</label>
        <div className="flex gap-2">
          <input id={`extra-notes-${eventId}`} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="-vip -hold"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addDraft(); } }}
            className="flex-1 min-w-0 h-9 px-3 rounded-lg ring-1 ring-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          <button type="button" onClick={addDraft} disabled={!draft.trim()}
            className="h-9 px-4 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 shadow-sm shadow-blue-200 disabled:opacity-40 disabled:cursor-not-allowed transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500">Add</button>
        </div>
        {extra.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {extra.map((n) => (
              <li key={n} className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-md bg-emerald-50 ring-1 ring-emerald-200 text-xs font-mono text-emerald-800">
                {n}
                <button type="button" aria-label={`Remove ${n}`} onClick={() => choose(n, 'auto')}
                  className="p-0.5 rounded hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"><X className="w-3 h-3" aria-hidden /></button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-3 flex justify-end gap-2">
        {dirty && <button type="button" onClick={() => setOwn(JSON.parse(saved))} className="h-10 px-4 rounded-xl text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 shadow-sm">Undo</button>}
        <button type="button" onClick={save} disabled={!dirty || isPending}
          className="flex-1 sm:flex-none justify-center h-10 px-5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-sm font-semibold hover:from-purple-700 hover:to-indigo-700 shadow-md shadow-purple-200 disabled:opacity-40 disabled:shadow-none disabled:cursor-not-allowed inline-flex items-center gap-1.5 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500">
          {isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />}Save notes
        </button>
      </div>
    </Card>
  );
}

function Card({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section aria-label="Internal notes" className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 bg-gradient-to-r from-purple-50 via-indigo-50 to-blue-50 flex items-center gap-2">
        <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-purple-600 to-indigo-600 flex items-center justify-center shadow-sm"><StickyNote className="w-3.5 h-3.5 text-white" aria-hidden /></span>
        <h2 className="text-sm font-bold text-slate-700 mr-auto">Internal notes</h2>
        {aside}
      </div>
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}
