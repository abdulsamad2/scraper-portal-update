import dbConnect from '@/lib/dbConnect';
import { ConsecutiveGroup } from '@/models/seatModel';
import { Event } from '@/models/eventModel';
import { SchedulerSettings } from '@/models/schedulerModel';
import { PriceGuardHoldRecord } from '@/models/priceGuardHoldModel';
import { priceGuard, priceGuardPctFor, priceGuardPctsFor, type PriceGuardPcts, type EventPriceGuard } from '@/lib/priceGuard';

/** An event's own Price Guard settings, read off its document. */
export function eventPriceGuardOf(event: { priceGuardPct?: unknown; priceGuardStandardPct?: unknown } | null | undefined): EventPriceGuard {
  return { resale: event?.priceGuardPct ?? null, standard: event?.priceGuardStandardPct ?? null };
}

/** The defaults every event without its own setting uses, as saved on the Export CSV page. */
export async function getPriceGuardDefault(): Promise<PriceGuardPcts & { enabled: boolean }> {
  await dbConnect();
  const settings = await SchedulerSettings.findOne({}, { priceGuardEnabled: 1, priceGuardPct: 1, priceGuardStandardPct: 1 }).lean() as
    { priceGuardEnabled?: boolean; priceGuardPct?: number; priceGuardStandardPct?: number } | null;
  // enabled: the master switch on the Export CSV page; off means no event holds anything.
  return { ...priceGuardDefaultsFrom(settings), enabled: settings?.priceGuardEnabled !== false };
}

/** The two defaults off a settings document; unset ones fall back to the built-in default. */
export function priceGuardDefaultsFrom(settings: { priceGuardPct?: unknown; priceGuardStandardPct?: unknown } | null | undefined): PriceGuardPcts {
  return { resale: priceGuardPctFor(settings?.priceGuardPct), standard: priceGuardPctFor(settings?.priceGuardStandardPct) };
}

/** A listing Price Guard is keeping out of the CSV right now. */
export interface PriceGuardHold {
  mappingId: string;
  inventoryId: number;
  section: string;
  row: string;
  quantity: number;
  /** Ticketmaster's per-seat price with fees. */
  price: number;
  /** e.g. "13% of section median ($193.60)" */
  reason: string;
  ticketType: 'standard' | 'resale';
  /** The middle price it was compared with; null when it is held for having no price. */
  middlePrice: number | null;
  /** The price it lists again at: once Ticketmaster shows this or more, the hold ends. */
  releasePrice: number | null;
}

/** The fields of an inventory document the guard reads. */
export interface PriceGuardRow {
  mapping_id: string;
  inventory?: { inventoryId?: number; section?: string; row?: string; quantity?: number; cost?: number; splitType?: string };
}

/**
 * Every listing Price Guard holds for these events, judged on what is in the
 * database now. Nothing is stored: a hold lasts exactly as long as the price
 * stays out of line, and the listing is back in the next CSV once it is not.
 *
 * Ticketmaster inventory only, every ticket type — the rule has only been run
 * on Ticketmaster data, so eVenue and tickets.com are not judged.
 *
 * @param pctByMappingId each event's own settings (eventPriceGuardOf); an event
 *   missing from the map, or with no setting, uses the defaults. 0 = off.
 */
export async function loadPriceGuardHolds(
  mappingIds: string[],
  pctByMappingId: Map<string, EventPriceGuard>,
  defaults?: PriceGuardPcts,
): Promise<PriceGuardHold[]> {
  const guarded = mappingIds.filter((id) => {
    const pcts = priceGuardPctsFor(pctByMappingId.get(id), defaults);
    return pcts.resale > 0 || pcts.standard > 0;
  });
  if (guarded.length === 0) return [];
  await dbConnect();

  const byEvent = new Map<string, PriceGuardRow[]>();
  const cursor = ConsecutiveGroup.find(
    { mapping_id: { $in: guarded } },
    {
      _id: 0, mapping_id: 1, 'inventory.inventoryId': 1, 'inventory.section': 1, 'inventory.row': 1,
      'inventory.quantity': 1, 'inventory.cost': 1, 'inventory.splitType': 1,
    },
  ).lean().cursor({ batchSize: 5000 });
  for await (const doc of cursor) {
    const row = doc as unknown as PriceGuardRow;
    const list = byEvent.get(row.mapping_id);
    if (list) list.push(row); else byEvent.set(row.mapping_id, [row]);
  }
  return judgePriceGuard(byEvent, pctByMappingId, defaults);
}

/**
 * The holds for listings already in hand, grouped by event. Split from the
 * loader so the CSV export can judge the inventory it has just read instead of
 * reading it a second time. Every listing of an event must be present, of every
 * ticket type: the middle price is taken over all of them.
 */
export function judgePriceGuard(
  byEvent: Map<string, PriceGuardRow[]>,
  pctByMappingId: Map<string, EventPriceGuard>,
  defaults?: PriceGuardPcts,
): PriceGuardHold[] {
  // Same test the CSV row mapper uses for resale.
  const isResale = (r: PriceGuardRow) => r.inventory?.splitType !== 'NEVERLEAVEONE';
  const holds: PriceGuardHold[] = [];
  for (const [mappingId, rows] of byEvent) {
    const pcts = priceGuardPctsFor(pctByMappingId.get(mappingId), defaults);
    const verdicts = priceGuard(
      rows.map((r) => ({
        section: String(r.inventory?.section ?? ''),
        price: Number(r.inventory?.cost),
        isResale: isResale(r),
      })),
      pcts,
    );
    verdicts.forEach((v, i) => {
      if (!v) return;
      const inv = rows[i].inventory ?? {};
      holds.push({
        mappingId,
        inventoryId: Number(inv.inventoryId) || 0,
        section: String(inv.section ?? ''),
        row: String(inv.row ?? ''),
        quantity: Number(inv.quantity) || 0,
        price: Number(inv.cost) || 0,
        reason: v.ref
          ? `${Math.round((v.ratio ?? 0) * 100)}% of ${v.reason} ($${v.ref.toFixed(2)})`
          : 'no price from Ticketmaster',
        ticketType: isResale(rows[i]) ? 'resale' : 'standard',
        middlePrice: v.ref ?? null,
        releasePrice: v.ref ? Math.ceil(v.ref * (isResale(rows[i]) ? pcts.resale : pcts.standard)) / 100 : null,
      });
    });
  }
  return holds;
}

/**
 * Keep the record of what a CSV run held: a listing held for the first time
 * gets a record, one still held has its record refreshed, and a record whose
 * listing this run judged and let through is closed.
 *
 * @param judgedMappingIds every event this run judged. Only their records can be
 *   closed, so a run over a few recently updated events does not close the rest.
 */
export async function recordPriceGuardHolds(holds: PriceGuardHold[], judgedMappingIds: string[]): Promise<void> {
  if (judgedMappingIds.length === 0) return;
  await dbConnect();
  const now = new Date();

  if (holds.length > 0) {
    const events = await Event.find(
      { mapping_id: { $in: [...new Set(holds.map((h) => h.mappingId))] } },
      { mapping_id: 1, Event_Name: 1 },
    ).lean() as unknown as Array<{ _id: unknown; mapping_id: string; Event_Name?: string }>;
    const eventOf = new Map(events.map((e) => [e.mapping_id, e]));
    await PriceGuardHoldRecord.bulkWrite(
      holds.map((h) => ({
        updateOne: {
          filter: { mappingId: h.mappingId, inventoryId: h.inventoryId, releasedAt: null },
          update: {
            $set: {
              lastHeldAt: now, price: h.price, reason: h.reason, quantity: h.quantity, ticketType: h.ticketType,
              middlePrice: h.middlePrice, releasePrice: h.releasePrice,
            },
            $setOnInsert: {
              firstHeldAt: now,
              section: h.section,
              row: h.row,
              eventId: eventOf.get(h.mappingId) ? String(eventOf.get(h.mappingId)!._id) : undefined,
              eventName: eventOf.get(h.mappingId)?.Event_Name ?? '',
            },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  }

  await PriceGuardHoldRecord.updateMany(
    { mappingId: { $in: judgedMappingIds }, releasedAt: null, lastHeldAt: { $lt: now } },
    { $set: { releasedAt: now } },
  );
}

/** One event's line in the Export CSV page's summary. */
export interface PriceGuardEventSummary {
  eventId: string | null;
  eventName: string;
  held: number;
  resale: number;
  standard: number;
  /** When the longest-held of its listings was first held. */
  since: string;
}

/**
 * What Price Guard is holding now, one line per event, most held first. The
 * listings themselves are on each event's page. Counted from the record the CSV
 * runs keep, so it is as fresh as the last run.
 */
export async function priceGuardSummary(limit = 100): Promise<{
  heldNow: number; eventsHeld: number; releasedRecently: number; events: PriceGuardEventSummary[];
}> {
  await dbConnect();
  const [groups, releasedRecently] = await Promise.all([
    PriceGuardHoldRecord.aggregate([
      { $match: { releasedAt: null } },
      {
        $group: {
          _id: '$mappingId',
          eventId: { $first: '$eventId' },
          eventName: { $first: '$eventName' },
          held: { $sum: 1 },
          resale: { $sum: { $cond: [{ $eq: ['$ticketType', 'resale'] }, 1, 0] } },
          standard: { $sum: { $cond: [{ $eq: ['$ticketType', 'standard'] }, 1, 0] } },
          since: { $min: '$firstHeldAt' },
        },
      },
      { $sort: { held: -1, since: 1 } },
    ]),
    PriceGuardHoldRecord.countDocuments({ releasedAt: { $ne: null } }),
  ]);
  type Group = { eventId?: string; eventName?: string; held: number; resale: number; standard: number; since: Date };
  const all = groups as Group[];
  return {
    heldNow: all.reduce((n, g) => n + g.held, 0),
    eventsHeld: all.length,
    releasedRecently,
    events: all.slice(0, limit).map((g) => ({
      eventId: g.eventId ?? null,
      eventName: g.eventName ?? '',
      held: g.held,
      resale: g.resale,
      standard: g.standard,
      since: new Date(g.since).toISOString(),
    })),
  };
}
