import dbConnect from '@/lib/dbConnect';
import { EventTypeModel } from '@/models/eventTypeModel';
import { DEFAULT_EVENT_TYPES } from '@/lib/venueToSport';
import { DEFAULT_EVENT_TYPE_COLORS } from '@/lib/eventTypeColors';

/** An event type as the portal hands it to pages. */
export interface EventTypeRecord {
  _id: string;
  name: string;
  color: string;
}

/**
 * Every event type, oldest first.
 *
 * The collection starts out empty, so the first read seeds it with the types
 * that used to be hardcoded — events already tagged with them stay valid.
 * Seeding happens only while the collection is empty; `ordered: false` lets a
 * concurrent first read lose the race on the unique name without failing.
 */
export async function listEventTypeRecords(): Promise<EventTypeRecord[]> {
  await dbConnect();
  let rows = await EventTypeModel.find({}).sort({ createdAt: 1, _id: 1 }).lean().maxTimeMS(5000);
  if (!rows.length) {
    await EventTypeModel.insertMany(
      DEFAULT_EVENT_TYPES.map((name) => ({ name, color: DEFAULT_EVENT_TYPE_COLORS[name] || 'violet' })),
      { ordered: false }
    ).catch(() => {});
    rows = await EventTypeModel.find({}).sort({ createdAt: 1, _id: 1 }).lean().maxTimeMS(5000);
  }
  return rows.map((r) => ({ _id: String(r._id), name: String(r.name), color: String(r.color || 'violet') }));
}

export async function listEventTypeNames(): Promise<string[]> {
  return (await listEventTypeRecords()).map((t) => t.name);
}

/**
 * Checks an incoming eventType. null/'' mean "no type" and are allowed; any
 * other value must name an existing type. Returns an error message, or null.
 */
export async function eventTypeError(value: unknown): Promise<string | null> {
  if (value === null || value === undefined || value === '') return null;
  const names = await listEventTypeNames();
  if (typeof value === 'string' && names.includes(value)) return null;
  return `Invalid eventType. Must be one of: ${names.join(', ')}.`;
}

/** True when `value` names an existing event type. */
export async function isKnownEventType(value: unknown): Promise<boolean> {
  return typeof value === 'string' && value !== '' && (await listEventTypeNames()).includes(value);
}
