'use client';

import { useEffect, useState } from 'react';
import { getEventTypes } from '@/actions/eventTypeActions';
import type { EventTypeRecord } from '@/lib/eventTypeStore';

/**
 * The event types from the event_types collection, for client-side dropdowns.
 * Empty until the first load finishes.
 */
export function useEventTypes(): EventTypeRecord[] {
  const [types, setTypes] = useState<EventTypeRecord[]>([]);
  useEffect(() => {
    let cancelled = false;
    getEventTypes()
      .then((rows) => { if (!cancelled) setTypes(rows); })
      .catch(() => {});
    return () => { cancelled = true; };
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
