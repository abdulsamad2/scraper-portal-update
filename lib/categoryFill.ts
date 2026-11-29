import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';
import { Event } from '@/models/eventModel';
import { categoryOf, sourceOf, eventTypeFor, fromTicketmaster } from '@/lib/eventCategories';
import { findClassification, ticketmasterKey } from '@/lib/ticketmaster';

/**
 * Keeps every event's type filled in, on a timer and from the Events page's button. Two passes:
 *   stored:      from what is already on the event, with no outside call: the Ticketmaster classification the
 *                scraper side keeps in `discovery`, else a guess from the older league-style eventType.
 *   Ticketmaster: asks the Discovery API about upcoming events that have no type or only a guess, and stores its
 *                answer in their place.
 * Filters can only match what is stored, which is why this is written to the event and not worked out on the page.
 */

const EVERY_MS = Number(process.env.CATEGORY_FILL_EVERY_MIN ?? 30) * 60_000;
const LEASE_ID = 'category-fill';

export async function fillCategoriesFromStored(limit = 2000): Promise<{ checked: number; filled: number }> {
  await dbConnect();
  const events = await Event.find(
    { category: null, $or: [{ 'discovery.segment': { $nin: [null, ''] } }, { eventType: { $nin: [null, '', 'Other'] } }] },
    { Event_Name: 1, eventType: 1, discovery: 1 },
  ).limit(limit).lean() as unknown as Array<{ _id: unknown; Event_Name?: string; eventType?: string | null; discovery?: { segment?: string; genre?: string; subGenre?: string } }>;
  const ops = [];
  for (const e of events) {
    const c = categoryOf(e);
    if (!c.category) continue;
    // An event with no league type yet gets the one its event type implies, so scraping can start
    const type = e.eventType ? null : eventTypeFor(c, e.Event_Name);
    ops.push({ updateOne: { filter: { _id: e._id, category: null }, update: { $set: { category: c.category, subCategory: c.subCategory, categorySource: sourceOf(e), ...(type ? { eventType: type } : {}) } } } });
  }
  if (ops.length) await Event.bulkWrite(ops as Parameters<typeof Event.bulkWrite>[0], { ordered: false });
  return { checked: events.length, filled: ops.length };
}

// Upcoming events with no type, or only a guess, that Ticketmaster has not been asked about in the last day
const pending = () => ({ Event_DateTime: { $gte: new Date() }, $or: [{ category: null }, { categorySource: 'guess' }], categoryAskedAt: { $not: { $gte: new Date(Date.now() - 86_400_000) } } });
/** A lookup is up to two Discovery calls; this many events every half hour stays well inside 5,000 calls a day. */
const TM_PER_RUN = Number(process.env.CATEGORY_FILL_TM_PER_RUN ?? 40);

/**
 * Ask Ticketmaster for the classification of a batch of upcoming events that have no event type, or only a guess,
 * and store its answer. A person's own pick is never touched. An event Ticketmaster does not know is not asked
 * about again for a day.
 */
export async function fillCategoriesFromTicketmaster(limit = TM_PER_RUN): Promise<{ asked: number; filled: number; toAsk: number }> {
  if (!ticketmasterKey()) return { asked: 0, filled: 0, toAsk: 0 };
  await dbConnect();
  const events = await Event.find(pending(), { Event_ID: 1, Event_Name: 1, Event_DateTime: 1, Venue: 1, eventType: 1 }).sort({ Event_DateTime: 1 }).limit(Math.min(limit, 100)).lean() as unknown as Array<{ _id: unknown; Event_ID?: string; Event_Name?: string; Event_DateTime?: Date; Venue?: string; eventType?: string | null }>;
  let filled = 0;
  for (const e of events) {
    const tm = await findClassification(e);
    const c = tm ? fromTicketmaster(tm) : { category: null, subCategory: null };
    if (c.category) {
      filled++;
      const type = e.eventType ? null : eventTypeFor(c, e.Event_Name);
      await Event.updateOne({ _id: e._id }, { $set: { category: c.category, subCategory: c.subCategory, categorySource: 'ticketmaster', ...(type ? { eventType: type } : {}) } });
    } else {
      await Event.updateOne({ _id: e._id }, { $set: { categoryAskedAt: new Date() } });
    }
    await new Promise((r) => setTimeout(r, 400)); // Discovery allows 5 calls a second
  }
  return { asked: events.length, filled, toAsk: await Event.countDocuments(pending()) };
}

async function run() {
  await dbConnect();
  const now = Date.now();
  try {
    await mongoose.connection.db!.collection<{ _id: string; until: Date }>('job_leases').findOneAndUpdate(
      { _id: LEASE_ID, until: { $lt: new Date(now) } }, { $set: { until: new Date(now + EVERY_MS - 60_000) } }, { upsert: true });
  } catch (e: unknown) {
    if ((e as { code?: number })?.code === 11000) return; // another process has it
    throw e;
  }
  const r = await fillCategoriesFromStored();
  const tm = await fillCategoriesFromTicketmaster(TM_PER_RUN);
  if (r.filled || tm.filled) console.log(`[category-fill] event types: ${r.filled} from stored data, ${tm.filled} of ${tm.asked} asked from Ticketmaster`);
}

const TIMER_KEY = '__categoryFillTimer__';
export function startCategoryFill() {
  const g = globalThis as Record<string, unknown>;
  if (g[TIMER_KEY] || process.env.CATEGORY_FILL === '0') return;
  const go = () => { run().catch((e) => console.error('[category-fill] failed:', e?.message ?? e)); };
  setTimeout(go, 3 * 60_000);
  g[TIMER_KEY] = setInterval(go, EVERY_MS);
}
