'use server';
import { revalidatePath } from 'next/cache';
import { guardAction } from '@/lib/actionGuard';
import dbConnect from '../lib/dbConnect';
import { VenueExclusion } from '../models/venueExclusionModel';
import { Event } from '../models/eventModel';
import { ConsecutiveGroup } from '../models/seatModel';
import { userFromCookies } from '@/lib/users';
import { venueKey, rulesForEvent, type VenueExclusion as Rule, type EventForRules } from '../lib/venueExclusionRules';
import { isCategory } from '../lib/eventCategories';

export interface VenueRule extends Rule { _id: string; note?: string; isActive: boolean; updatedAt?: string; events?: number }
export interface VenueRuleInput {
  _id?: string; venue: string; category?: string | null; subCategory?: string | null; nameContains?: string | null;
  section: string; excludeEntireSection: boolean; excludedRows: string[]; note?: string; isActive?: boolean;
}

const plain = <T,>(x: unknown) => JSON.parse(JSON.stringify(x)) as T;

/** Every rule, newest first, each with how many upcoming events it applies to right now. */
export async function listVenueRules(): Promise<VenueRule[]> {
  await guardAction(['exclusions']);
  await dbConnect();
  const [rules, events] = await Promise.all([
    VenueExclusion.find({}).sort({ venue: 1, section: 1 }).lean(),
    Event.find({ Event_DateTime: { $gte: new Date() } }, { Venue: 1, eventType: 1, category: 1, subCategory: 1, discovery: 1, Event_Name: 1 }).lean(),
  ]);
  return plain<VenueRule[]>(rules).map((r) => ({
    ...r,
    events: (events as Array<EventForRules>).filter((e) => rulesForEvent(e, [{ ...r, isActive: true }]).length).length,
  }));
}

/** Venues of upcoming events, with event counts, for the picker. */
export async function listVenues(): Promise<Array<{ venue: string; events: number }>> {
  await guardAction(['exclusions']);
  await dbConnect();
  const rows = await Event.aggregate([
    { $match: { Venue: { $nin: [null, ''] }, Event_DateTime: { $gte: new Date() } } },
    { $group: { _id: '$Venue', events: { $sum: 1 } } },
  ]);
  // One entry per venue: the "Name, City, ST" spelling folds into "Name"
  const byKey = new Map<string, { venue: string; events: number }>();
  for (const r of rows as Array<{ _id: string; events: number }>) {
    const k = venueKey(r._id), cur = byKey.get(k);
    const name = r._id.split(',')[0].trim();
    byKey.set(k, { venue: cur?.venue ?? name, events: (cur?.events ?? 0) + r.events });
  }
  return [...byKey.values()].sort((a, b) => a.venue.localeCompare(b.venue));
}

/** Sections and rows seen at a venue's upcoming events (scraped inventory), to pick from. */
export async function venueSections(venue: string): Promise<Array<{ section: string; rows: string[] }>> {
  await guardAction(['exclusions']);
  await dbConnect();
  const events = await Event.find({ Event_DateTime: { $gte: new Date() } }, { Venue: 1, mapping_id: 1 }).lean() as Array<{ Venue?: string; mapping_id?: string }>;
  const ids = events.filter((e) => venueKey(e.Venue) === venueKey(venue) && e.mapping_id).map((e) => e.mapping_id!);
  if (!ids.length) return [];
  const rows = await ConsecutiveGroup.aggregate([
    { $match: { mapping_id: { $in: ids } } },
    { $group: { _id: '$inventory.section', rows: { $addToSet: '$inventory.row' } } },
  ]);
  const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  return rows
    .filter((r: { _id?: string }) => r._id)
    .map((r: { _id: string; rows: string[] }) => ({ section: String(r._id), rows: r.rows.map(String).sort(natural) }))
    .sort((a, b) => natural(a.section, b.section));
}

export async function saveVenueRule(input: VenueRuleInput): Promise<{ success: boolean; error?: string }> {
  await guardAction(['exclusions'], 'exclusions.edit');
  const venue = input.venue?.trim(), section = input.section?.trim();
  if (!venue || !section) return { success: false, error: 'Pick a venue and a section.' };
  const rows = [...new Set((input.excludedRows ?? []).map((r) => String(r).trim()).filter(Boolean))];
  if (!input.excludeEntireSection && !rows.length) return { success: false, error: 'Exclude the whole section or list at least one row.' };
  await dbConnect();
  const user = await userFromCookies().catch(() => null);
  const doc = {
    venue, section, category: isCategory(input.category) ? input.category : null, subCategory: isCategory(input.category) ? input.subCategory?.trim().slice(0, 60) || null : null, nameContains: input.nameContains?.trim() || null,
    excludeEntireSection: !!input.excludeEntireSection, excludedRows: input.excludeEntireSection ? [] : rows,
    note: input.note?.trim() ?? '', isActive: input.isActive !== false,
  };
  if (input._id) await VenueExclusion.updateOne({ _id: input._id }, { $set: doc });
  else await VenueExclusion.create({ ...doc, createdBy: user?.username ?? 'system' });
  revalidatePath('/dashboard/exclusions/venues');
  return { success: true };
}

export async function setVenueRuleActive(id: string, isActive: boolean) {
  await guardAction(['exclusions'], 'exclusions.edit');
  await dbConnect();
  await VenueExclusion.updateOne({ _id: id }, { $set: { isActive } });
  revalidatePath('/dashboard/exclusions/venues');
  return { success: true };
}

export async function deleteVenueRule(id: string) {
  await guardAction(['exclusions'], 'exclusions.edit');
  await dbConnect();
  await VenueExclusion.deleteOne({ _id: id });
  revalidatePath('/dashboard/exclusions/venues');
  return { success: true };
}

/** Upcoming events, slim, so the form can show how many a rule will cover while it is set up. */
export async function upcomingEventsForRules(): Promise<Array<EventForRules>> {
  await guardAction(['exclusions']);
  await dbConnect();
  const events = await Event.find({ Event_DateTime: { $gte: new Date() } }, { Venue: 1, eventType: 1, category: 1, subCategory: 1, 'discovery.segment': 1, 'discovery.genre': 1, 'discovery.subGenre': 1, Event_Name: 1, _id: 0 }).lean();
  return plain(events);
}
