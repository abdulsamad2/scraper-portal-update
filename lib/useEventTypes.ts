'use client';

import { useEffect, useState } from 'react';
import { getEventTypes } from '@/actions/eventTypeActions';
import type { EventTypeRecord } from '@/lib/eventTypeStore';

export const EVENT_TYPES_CHANGED = 'event-types-changed';

/** Tell every mounted useEventTypes() to reload — call after adding, renaming or deleting a type. */
export function notifyEventTypesChanged() {
  window.dispatchEvent(new Event(EVENT_TYPES_CHANGED));
}

/**
 * The event types from the event_types collection, for client-side dropdowns.
 * Empty until the first load finishes; reloads when the list is edited.
 */
export function useEventTypes(): EventTypeRecord[] {
  const [types, setTypes] = useState<EventTypeRecord[]>([]);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      getEventTypes()
        .then((rows) => { if (!cancelled) setTypes(rows); })
        .catch(() => {});
    load();
    window.addEventListener(EVENT_TYPES_CHANGED, load);
    return () => {
      cancelled = true;
      window.removeEventListener(EVENT_TYPES_CHANGED, load);
    };
  }, []);
  return types;
}

/**
 * Option names for a type dropdown. A value the list does not hold (still
 * loading, or a type deleted since) is kept so the select can still show it.
 */
export function eventTypeOptions(types: EventTypeRecord[], current?: string | null): string[] {
  const names = types.map((t) => t.name);
  return current && !names.includes(current) ? [...names, current] : names;
}
