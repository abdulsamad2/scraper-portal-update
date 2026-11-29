'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { saveDropWatch, watchEventSections } from '@/actions/dropActions';
import Combobox, { type ComboOption } from '../exclusions/venues/Combobox';
import { watchText } from '@/lib/dropWatchRules';

/** Add a watch area: pick the event, then narrow it to a section, a row, a top price or a kind of drop. */
export default function WatchForm({ events }: { events: ComboOption[] }) {
  const router = useRouter();
  const [eventId, setEventId] = useState('');
  const [section, setSection] = useState('');
  const [row, setRow] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [kind, setKind] = useState('any');
  const [sections, setSections] = useState<Array<{ section: string; rows: string[] }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, start] = useTransition();

  const pickEvent = (id: string) => {
    setEventId(id); setSection(''); setRow(''); setSections([]);
    if (!id) return;
    setLoading(true);
    watchEventSections(id).then(setSections).catch(() => setSections([])).finally(() => setLoading(false));
  };
  const rows = sections.find((s) => s.section === section)?.rows ?? [];
  const field = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm placeholder:text-slate-400 focus:border-purple-400 focus:outline-none focus:ring-2 focus:ring-purple-100 disabled:bg-slate-50 disabled:text-slate-400';
  const label = 'mb-1 block text-xs font-medium text-slate-600';

  return (
    <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_7rem_9rem_auto] lg:items-end"
      onSubmit={(e) => {
        e.preventDefault(); setError('');
        start(async () => {
          const res = await saveDropWatch({ eventId, section, row, maxPrice, kind });
          if (!res.success) { setError(res.error ?? 'Could not save.'); return; }
          setSection(''); setRow(''); setMaxPrice(''); setKind('any');
          router.refresh();
        });
      }}>
      <div className="sm:col-span-2 lg:col-span-1">
        <span className={label}>Event</span>
        <Combobox options={events} value={eventId} placeholder="Choose an event" onChange={pickEvent} />
      </div>
      <div>
        <span className={label}>Section</span>
        <Combobox options={[{ value: '', label: 'Any section' }, ...sections.map((s) => ({ value: s.section, label: `Section ${s.section}`, hint: `${s.rows.length} rows` }))]}
          value={section} disabled={!eventId} loading={loading} placeholder={eventId ? 'Any section' : 'Pick an event first'}
          footer={{ label: 'Not listed? Type it in the search', onPick: (q) => { if (q) { setSection(q); setRow(''); } } }}
          onChange={(v) => { setSection(v); setRow(''); }} />
      </div>
      <label>
        <span className={label}>Row</span>
        {rows.length > 0 ? (
          <select className={field} value={row} onChange={(e) => setRow(e.target.value)}>
            <option value="">Any row</option>
            {rows.map((r) => <option key={r}>{r}</option>)}
          </select>
        ) : (
          <input className={field} value={row} disabled={!section} placeholder={section ? 'Any row' : 'Pick a section'} maxLength={40} onChange={(e) => setRow(e.target.value)} />
        )}
      </label>
      <label>
        <span className={label}>Price up to</span>
        <input className={field} type="number" min="1" step="1" inputMode="decimal" placeholder="Any" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} />
      </label>
      <label>
        <span className={label}>Alert on</span>
        <select className={field} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="any">Drops and cuts</option>
          <option value="new_seats">New seats only</option>
          <option value="price_cut">Price cuts only</option>
        </select>
      </label>
      <button type="submit" disabled={!eventId || saving}
        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-purple-600 px-4 py-2 text-sm font-medium text-white hover:bg-purple-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 disabled:opacity-50">
        <Plus className="h-4 w-4" aria-hidden />{saving ? 'Saving…' : 'Watch'}
      </button>
      {/* What will be watched, in words, before it is saved */}
      <p className="text-xs text-slate-500 sm:col-span-2 lg:col-span-6" aria-live="polite">
        {eventId
          ? <>You will be alerted about <span className="font-medium text-slate-800">{events.find((e) => e.value === eventId)?.label}</span>: {watchText({ eventId, section, row, maxPrice: Number(maxPrice) || null, kind: kind as 'any' | 'new_seats' | 'price_cut' }).replace(/^Any section$/, 'any section, any row, any price')}.</>
          : 'Choose an event, then narrow it down if you only care about one section, row or price. Leave the rest on "Any" to watch the whole event.'}
      </p>
      {error && <p role="alert" className="text-sm text-rose-700 sm:col-span-2 lg:col-span-6">{error}</p>}
    </form>
  );
}
