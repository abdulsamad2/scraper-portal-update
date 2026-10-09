'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { Check, Edit3, Loader, Plus, Settings2, Tags, Trash2, X } from 'lucide-react';
import {
  createEventType,
  deleteEventType,
  getEventTypesWithUsage,
  updateEventType,
  type EventTypeWithUsage,
} from '@/actions/eventTypeActions';
import { EVENT_TYPE_COLOR_KEYS, eventTypeColor } from '@/lib/eventTypeColors';
import { notifyEventTypesChanged } from '@/lib/useEventTypes';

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
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold border shadow-[inset_0_0_0_1px_rgba(255,255,255,0.5)] shrink-0 ${cfg.cls}`}>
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
          className={`w-5 h-5 rounded-full ${eventTypeColor(c).swatch} transition-transform ${
            value === c ? 'ring-2 ring-offset-2 ring-gray-700 scale-110' : 'hover:scale-110'
          } disabled:opacity-50`}
        />
      ))}
    </div>
  );
}

/** Enter runs `action` without reaching the event form the popup was opened from. */
function onEnter(action: () => void) {
  return (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    action();
  };
}

interface EventTypeManagerProps {
  open: boolean;
  onClose: () => void;
  /** A type was just added — the field that opened the popup selects it. */
  onCreated?: (name: string) => void;
  /** A type was renamed — a field holding the old name follows it. */
  onRenamed?: (oldName: string, newName: string) => void;
}

/**
 * Popup to add, rename, recolor and delete event types, opened from beside any
 * Event Type field. Rendered into <body> so it never sits inside that field's form.
 */
export function EventTypeManager({ open, onClose, onCreated, onRenamed }: EventTypeManagerProps) {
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

  useEffect(() => {
    if (!open) return;
    setMsg(null);
    setEditingId(null);
    load();
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !isPending) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, isPending, onClose]);

  const handleCreate = () => {
    const name = newName.trim();
    if (!name) return;
    startTransition(async () => {
      const res = await createEventType({ name, color: newColor });
      if ('error' in res && res.error) {
        setMsg({ text: res.error, type: 'error' });
        return;
      }
      notifyEventTypesChanged();
      setNewName('');
      if (onCreated && res.type) {
        onCreated(res.type.name);
        onClose();
        return;
      }
      setMsg({ text: `Added "${name}".`, type: 'success' });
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
      notifyEventTypesChanged();
      const newTypeName = res.type?.name || t.name;
      if (newTypeName !== t.name) onRenamed?.(t.name, newTypeName);
      const renamed = 'renamedEvents' in res ? res.renamedEvents || 0 : 0;
      setMsg({
        text: renamed ? `Saved. ${renamed} event${renamed === 1 ? '' : 's'} moved to "${newTypeName}".` : 'Saved.',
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
      notifyEventTypesChanged();
      setMsg({ text: `Deleted "${t.name}".`, type: 'success' });
      await load();
    });
  };

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="event-types-title">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" onClick={() => !isPending && onClose()} />

      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col ring-1 ring-black/10">
        <div className="flex items-center gap-2 px-5 py-4 border-b border-gray-100">
          <Tags className="w-5 h-5 text-indigo-600" aria-hidden="true" />
          <div className="flex-1 min-w-0">
            <h2 id="event-types-title" className="text-base font-bold text-gray-900">Event Types</h2>
            <p className="text-xs text-gray-500">Shared by every source — Ticketmaster, Telecharge, ATG, tickets.com, eVenue.</p>
          </div>
          <button type="button" onClick={onClose} disabled={isPending} aria-label="Close" className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3 border-b border-gray-100">
          <div className="flex gap-2 items-center">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={onEnter(handleCreate)}
              placeholder="New type, e.g. Broadway"
              maxLength={40}
              disabled={isPending}
              autoFocus
              className="flex-1 min-w-0 px-3 py-2 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
            />
            <TypeBadge name={newName.trim()} color={newColor} />
            <button
              type="button"
              onClick={handleCreate}
              disabled={isPending || !newName.trim()}
              className="inline-flex items-center gap-1 px-3 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50"
            >
              {isPending ? <Loader className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Add
            </button>
          </div>
          <ColorPicker value={newColor} onChange={setNewColor} disabled={isPending} />
          {msg && (
            <p role="status" className={`text-sm ${msg.type === 'error' ? 'text-red-700' : 'text-green-700'}`}>{msg.text}</p>
          )}
        </div>

        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="p-8 flex justify-center text-gray-400"><Loader className="w-5 h-5 animate-spin" /></div>
          ) : (
            <ul className="divide-y divide-gray-100">
              {types.map((t) => {
                const breakdown = USAGE_LABELS.filter(([k]) => t.usage[k]).map(([k, label]) => `${t.usage[k]} ${label}`);
                if (editingId === t._id) {
                  return (
                    <li key={t._id} className="px-5 py-3 space-y-2 bg-gray-50">
                      <div className="flex gap-2 items-center">
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          onKeyDown={onEnter(() => handleSave(t))}
                          maxLength={40}
                          disabled={isPending}
                          autoFocus
                          className="flex-1 min-w-0 px-3 py-1.5 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => handleSave(t)}
                          disabled={isPending || !editName.trim()}
                          aria-label="Save"
                          className="p-1.5 rounded-lg text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button type="button" onClick={() => setEditingId(null)} disabled={isPending} aria-label="Cancel" className="p-1.5 rounded-lg text-gray-600 bg-gray-200 hover:bg-gray-300">
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <ColorPicker value={editColor} onChange={setEditColor} disabled={isPending} />
                      {editName.trim() !== t.name && t.usage.total > 0 && (
                        <p className="text-xs text-amber-700">
                          Renaming moves all {t.usage.total} event{t.usage.total === 1 ? '' : 's'} using &ldquo;{t.name}&rdquo; to the new name.
                        </p>
                      )}
                    </li>
                  );
                }
                return (
                  <li key={t._id} className="px-5 py-2.5 flex items-center gap-3">
                    <TypeBadge name={t.name} color={t.color} />
                    <span className="flex-1 min-w-0 text-xs text-gray-500 truncate" title={breakdown.join(', ')}>
                      {t.usage.total ? `${t.usage.total} event${t.usage.total === 1 ? '' : 's'} · ${breakdown.join(', ')}` : 'Not used yet'}
                    </span>
                    <button type="button" onClick={() => startEdit(t)} disabled={isPending} aria-label={`Edit ${t.name}`} className="p-1.5 rounded-lg text-gray-500 hover:text-blue-600 hover:bg-blue-50">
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
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

/** The small "Manage" link that sits beside an Event Type field and opens the popup. */
export function ManageEventTypesButton({
  onCreated,
  onRenamed,
  disabled,
}: Omit<EventTypeManagerProps, 'open' | 'onClose'> & { disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={disabled}
        className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800 disabled:opacity-50"
      >
        <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
        New / manage
      </button>
      <EventTypeManager open={open} onClose={close} onCreated={onCreated} onRenamed={onRenamed} />
    </>
  );
}
