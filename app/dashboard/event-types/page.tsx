'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import { Check, Edit3, Loader, Plus, Tags, Trash2, X } from 'lucide-react';
import {
  createEventType,
  deleteEventType,
  getEventTypesWithUsage,
  updateEventType,
  type EventTypeWithUsage,
} from '@/actions/eventTypeActions';
import { EVENT_TYPE_COLOR_KEYS, eventTypeColor } from '@/lib/eventTypeColors';

type Msg = { text: string; type: 'success' | 'error' } | null;

const USAGE_LABELS: Array<[keyof EventTypeWithUsage['usage'], string]> = [
  ['ticketmaster', 'Ticketmaster'],
  ['telecharge', 'Telecharge'],
  ['atg', 'ATG'],
  ['ticketscom', 'tickets.com'],
  ['evenue', 'eVenue'],
];

function TypeBadge({ name, color }: { name: string; color: string }) {
  const cfg = eventTypeColor(color);
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold border shadow-[inset_0_0_0_1px_rgba(255,255,255,0.5)] ${cfg.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} aria-hidden="true" />
      {name || 'Preview'}
    </span>
  );
}

function ColorPicker({ value, onChange, disabled }: { value: string; onChange: (c: string) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Badge color">
      {EVENT_TYPE_COLOR_KEYS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={c}
          title={c}
          disabled={disabled}
          onClick={() => onChange(c)}
          className={`w-6 h-6 rounded-full ${eventTypeColor(c).swatch} transition-transform ${
            value === c ? 'ring-2 ring-offset-2 ring-gray-700 scale-110' : 'hover:scale-110'
          } disabled:opacity-50`}
        />
      ))}
    </div>
  );
}

export default function EventTypesPage() {
  const [types, setTypes] = useState<EventTypeWithUsage[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<Msg>(null);
  const [isPending, startTransition] = useTransition();

  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState('violet');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState('violet');

  const load = useCallback(async () => {
    try {
      setTypes(await getEventTypesWithUsage());
    } catch (error) {
      setMsg({ text: (error as Error).message || 'Failed to load event types', type: 'error' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      const res = await createEventType({ name: newName, color: newColor });
      if ('error' in res && res.error) {
        setMsg({ text: res.error, type: 'error' });
        return;
      }
      setMsg({ text: `Added "${newName.trim()}".`, type: 'success' });
      setNewName('');
      await load();
    });
  };

  const startEdit = (t: EventTypeWithUsage) => {
    setEditingId(t._id);
    setEditName(t.name);
    setEditColor(t.color);
  };

  const handleSave = (t: EventTypeWithUsage) => {
    startTransition(async () => {
      const res = await updateEventType(t._id, { name: editName, color: editColor });
      if ('error' in res && res.error) {
        setMsg({ text: res.error, type: 'error' });
        return;
      }
      const renamed = 'renamedEvents' in res ? res.renamedEvents || 0 : 0;
      setMsg({
        text: renamed
          ? `Saved. ${renamed} event${renamed === 1 ? '' : 's'} moved to "${editName.trim()}".`
          : 'Saved.',
        type: 'success',
      });
      setEditingId(null);
      await load();
    });
  };

  const handleDelete = (t: EventTypeWithUsage) => {
    if (!confirm(`Delete the event type "${t.name}"?`)) return;
    startTransition(async () => {
      const res = await deleteEventType(t._id);
      if ('error' in res && res.error) {
        setMsg({ text: res.error, type: 'error' });
        return;
      }
      setMsg({ text: `Deleted "${t.name}".`, type: 'success' });
      await load();
    });
  };

  return (
    <div className="min-h-screen bg-gray-50 p-4 sm:p-6">
      <div className="max-w-4xl mx-auto space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-purple-500 to-indigo-600 flex items-center justify-center shadow-md">
            <Tags className="w-5 h-5 text-white" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-gray-900">Event Types</h1>
            <p className="text-sm text-gray-500">
              The types you can tag events with. They apply to every source — Ticketmaster, Telecharge, ATG,
              tickets.com and eVenue — and drive the Event Type filter on the Events page.
            </p>
          </div>
        </div>

        {msg && (
          <div
            role="status"
            className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${
              msg.type === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-green-200 bg-green-50 text-green-800'
            }`}
          >
            <span>{msg.text}</span>
            <button type="button" onClick={() => setMsg(null)} aria-label="Dismiss" className="shrink-0 opacity-70 hover:opacity-100">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Add */}
        <form onSubmit={handleCreate} className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 space-y-3">
          <h2 className="text-sm font-semibold text-gray-700">Add an event type</h2>
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Broadway, Concert, Comedy"
              maxLength={40}
              disabled={isPending}
              className="flex-1 px-3 py-2 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
            />
            <TypeBadge name={newName.trim()} color={newColor} />
            <button
              type="submit"
              disabled={isPending || !newName.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50"
            >
              {isPending ? <Loader className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Add
            </button>
          </div>
          <ColorPicker value={newColor} onChange={setNewColor} disabled={isPending} />
        </form>

        {/* List */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          {loading ? (
            <div className="p-10 flex justify-center text-gray-400">
              <Loader className="w-5 h-5 animate-spin" />
            </div>
          ) : (
            <ul className="divide-y divide-gray-100">
              {types.map((t) => {
                const editing = editingId === t._id;
                const breakdown = USAGE_LABELS.filter(([k]) => t.usage[k]).map(([k, label]) => `${t.usage[k]} ${label}`);
                return (
                  <li key={t._id} className="px-4 py-3">
                    {editing ? (
                      <div className="space-y-3">
                        <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            maxLength={40}
                            disabled={isPending}
                            autoFocus
                            className="flex-1 px-3 py-2 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                          />
                          <TypeBadge name={editName.trim()} color={editColor} />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => handleSave(t)}
                              disabled={isPending || !editName.trim()}
                              className="inline-flex items-center gap-1 px-3 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50"
                            >
                              <Check className="w-4 h-4" /> Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              disabled={isPending}
                              className="px-3 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                        <ColorPicker value={editColor} onChange={setEditColor} disabled={isPending} />
                        {editName.trim() !== t.name && t.usage.total > 0 && (
                          <p className="text-xs text-amber-700">
                            Renaming moves all {t.usage.total} event{t.usage.total === 1 ? '' : 's'} using &ldquo;{t.name}&rdquo; to the new name.
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center gap-3">
                        <TypeBadge name={t.name} color={t.color} />
                        <span className="flex-1 min-w-0 text-xs text-gray-500 truncate" title={breakdown.join(', ')}>
                          {t.usage.total
                            ? `${t.usage.total} event${t.usage.total === 1 ? '' : 's'} · ${breakdown.join(', ')}`
                            : 'Not used yet'}
                        </span>
                        <button
                          type="button"
                          onClick={() => startEdit(t)}
                          disabled={isPending}
                          aria-label={`Edit ${t.name}`}
                          className="p-1.5 rounded-lg text-gray-500 hover:text-blue-600 hover:bg-blue-50"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(t)}
                          disabled={isPending || t.usage.total > 0}
                          aria-label={`Delete ${t.name}`}
                          title={t.usage.total > 0 ? 'In use — change those events’ type first' : 'Delete'}
                          className="p-1.5 rounded-lg text-gray-500 hover:text-red-600 hover:bg-red-50 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-gray-500"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
