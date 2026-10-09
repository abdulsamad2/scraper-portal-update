'use server';

import { revalidatePath } from 'next/cache';
import dbConnect from '@/lib/dbConnect';
import { EventTypeModel } from '@/models/eventTypeModel';
import { Event } from '@/models/eventModel';
import { TcEvent } from '@/models/tcEventModel';
import { EvenueEvent } from '@/models/evenueEventModel';
import { TelechargeEvent } from '@/models/telechargeEventModel';
import { AtgEvent } from '@/models/atgEventModel';
import { listEventTypeRecords, type EventTypeRecord } from '@/lib/eventTypeStore';
import { EVENT_TYPE_COLORS } from '@/lib/eventTypeColors';

/** Every roster stores the type by name, so renames and usage span all of them. */
const ROSTERS = [
  { key: 'ticketmaster', label: 'Ticketmaster', model: Event },
  { key: 'ticketscom', label: 'tickets.com', model: TcEvent },
  { key: 'evenue', label: 'eVenue', model: EvenueEvent },
  { key: 'telecharge', label: 'Telecharge', model: TelechargeEvent },
  { key: 'atg', label: 'ATG', model: AtgEvent },
] as const;

export type EventTypeUsage = Record<(typeof ROSTERS)[number]['key'], number> & { total: number };

export interface EventTypeWithUsage extends EventTypeRecord {
  usage: EventTypeUsage;
}

function revalidateEventPages() {
  revalidatePath('/dashboard/events');
  revalidatePath('/dashboard/event-types');
}

function cleanName(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function validColor(value: unknown): string | null {
  return typeof value === 'string' && value in EVENT_TYPE_COLORS ? value : null;
}

/** The type names that dropdowns and filters offer, with their badge colors. */
export async function getEventTypes(): Promise<EventTypeRecord[]> {
  try {
    return await listEventTypeRecords();
  } catch (error) {
    console.error('Error loading event types:', error);
    return [];
  }
}

/** Every type with how many events use it, per roster — for the management page. */
export async function getEventTypesWithUsage(): Promise<EventTypeWithUsage[]> {
  const types = await listEventTypeRecords();
  const counts = await Promise.all(
    ROSTERS.map(({ model }) =>
      model.aggregate([{ $match: { eventType: { $type: 'string' } } }, { $group: { _id: '$eventType', n: { $sum: 1 } } }])
    )
  );
  return types.map((t) => {
    const usage = { total: 0 } as EventTypeUsage;
    ROSTERS.forEach(({ key }, i) => {
      const n = (counts[i] as { _id: string; n: number }[]).find((c) => c._id === t.name)?.n || 0;
      usage[key] = n;
      usage.total += n;
    });
    return { ...t, usage };
  });
}

export async function createEventType(input: { name: string; color?: string }) {
  const name = cleanName(input.name);
  if (!name) return { error: 'Enter a name.' };
  if (name.length > 40) return { error: 'Keep the name to 40 characters or fewer.' };
  if (name.toLowerCase() === 'unset') return { error: '"unset" is reserved for events without a type.' };

  await dbConnect();
  try {
    await listEventTypeRecords(); // seed the built-ins first, so they keep their place at the top
    const clash = await EventTypeModel.findOne({ name: { $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } }).lean();
    if (clash) return { error: `"${(clash as { name?: string }).name}" already exists.` };
    const created = await EventTypeModel.create({ name, color: validColor(input.color) || 'violet' });
    revalidateEventPages();
    return { type: { _id: String(created._id), name: created.name, color: created.color } as EventTypeRecord };
  } catch (error) {
    const message = (error as Error).message || 'Failed to create event type';
    return { error: /duplicate key/i.test(message) ? `"${name}" already exists.` : message };
  }
}

/**
 * Rename and/or recolor a type. A rename is carried onto every event that uses
 * the old name, in every roster, so filters and badges keep matching.
 */
export async function updateEventType(id: string, input: { name?: string; color?: string }) {
  await dbConnect();
  try {
    const current = await EventTypeModel.findById(id);
    if (!current) return { error: 'That event type no longer exists.' };

    const $set: Record<string, string> = {};
    if (input.color !== undefined) {
      const color = validColor(input.color);
      if (!color) return { error: 'Pick one of the listed colors.' };
      $set.color = color;
    }

    const oldName: string = current.name;
    let newName = oldName;
    if (input.name !== undefined) {
      newName = cleanName(input.name);
      if (!newName) return { error: 'Enter a name.' };
      if (newName.length > 40) return { error: 'Keep the name to 40 characters or fewer.' };
      if (newName.toLowerCase() === 'unset') return { error: '"unset" is reserved for events without a type.' };
      if (newName !== oldName) {
        const clash = await EventTypeModel.findOne({
          _id: { $ne: current._id },
          name: { $regex: `^${newName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' },
        }).lean();
        if (clash) return { error: `"${(clash as { name?: string }).name}" already exists.` };
        $set.name = newName;
      }
    }

    if (!Object.keys($set).length) return { type: { _id: id, name: oldName, color: current.color } as EventTypeRecord };

    await EventTypeModel.updateOne({ _id: current._id }, { $set });
    let renamedEvents = 0;
    if ($set.name) {
      const results = await Promise.all(
        ROSTERS.map(({ model }) => model.updateMany({ eventType: oldName }, { $set: { eventType: newName } }))
      );
      renamedEvents = results.reduce((sum, r) => sum + (r.modifiedCount || 0), 0);
    }
    revalidateEventPages();
    return {
      type: { _id: id, name: newName, color: $set.color || current.color } as EventTypeRecord,
      renamedEvents,
    };
  } catch (error) {
    const message = (error as Error).message || 'Failed to update event type';
    return { error: /duplicate key/i.test(message) ? 'Another type already has that name.' : message };
  }
}

/** Delete a type. Refused while any event still uses it — rename or re-tag those first. */
export async function deleteEventType(id: string) {
  await dbConnect();
  try {
    const current = await EventTypeModel.findById(id).lean() as { _id: unknown; name: string } | null;
    if (!current) return { success: true };
    const counts = await Promise.all(ROSTERS.map(({ model }) => model.countDocuments({ eventType: current.name })));
    const inUse = counts.reduce((a, b) => a + b, 0);
    if (inUse) {
      const where = ROSTERS.map(({ label }, i) => (counts[i] ? `${counts[i]} ${label}` : null)).filter(Boolean).join(', ');
      return { error: `"${current.name}" is used by ${inUse} event${inUse === 1 ? '' : 's'} (${where}). Change their type first.` };
    }
    if ((await EventTypeModel.countDocuments({})) <= 1) {
      return { error: 'Keep at least one event type.' };
    }
    await EventTypeModel.deleteOne({ _id: current._id });
    revalidateEventPages();
    return { success: true };
  } catch (error) {
    return { error: (error as Error).message || 'Failed to delete event type' };
  }
}
