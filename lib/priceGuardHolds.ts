import dbConnect from '@/lib/dbConnect';
import { ConsecutiveGroup } from '@/models/seatModel';
import { Event } from '@/models/eventModel';
import { SchedulerSettings } from '@/models/schedulerModel';
import { PriceGuardHoldRecord } from '@/models/priceGuardHoldModel';
import { priceGuard, priceGuardPctFor } from '@/lib/priceGuard';

/** The default every event without its own setting uses, as saved on the Export CSV page. */
export async function getPriceGuardDefault(): Promise<number> {
  await dbConnect();
  const settings = await SchedulerSettings.findOne({}, { priceGuardPct: 1 }).lean() as { priceGuardPct?: number } | null;
  return priceGuardPctFor(settings?.priceGuardPct);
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
 * Ticketmaster inventory only — eVenue and tickets.com carry no resale, which
 * is the only kind the guard judges.
 *
 * @param pctByMappingId each event's own setting (Event.priceGuardPct); an event
 *   missing from the map, or with no setting, uses the default. 0 = off.
 */
export async function loadPriceGuardHolds(
  mappingIds: string[],
  pctByMappingId: Map<string, number | null | undefined>,
  defaultPct?: number,
): Promise<PriceGuardHold[]> {
  const guarded = mappingIds.filter((id) => priceGuardPctFor(pctByMappingId.get(id), defaultPct) > 0);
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
  return judgePriceGuard(byEvent, pctByMappingId, defaultPct);
}

/**
 * The holds for listings already in hand, grouped by event. Split from the
 * loader so the CSV export can judge the inventory it has just read instead of
 * reading it a second time. Every listing of an event must be present, of every
 * ticket type: the middle price is taken over all of them.
 */
export function judgePriceGuard(
  byEvent: Map<string, PriceGuardRow[]>,
  pctByMappingId: Map<string, number | null | undefined>,
  defaultPct?: number,
): PriceGuardHold[] {
  const holds: PriceGuardHold[] = [];
  for (const [mappingId, rows] of byEvent) {
    const verdicts = priceGuard(
      rows.map((r) => ({
        section: String(r.inventory?.section ?? ''),
        price: Number(r.inventory?.cost),
        // Same test the CSV row mapper uses for resale.
        isResale: r.inventory?.splitType !== 'NEVERLEAVEONE',
      })),
      priceGuardPctFor(pctByMappingId.get(mappingId), defaultPct),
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
            $set: { lastHeldAt: now, price: h.price, reason: h.reason, quantity: h.quantity },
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

/** One line of the record, as the Export CSV page shows it. */
export interface PriceGuardHoldEntry {
  id: string;
  eventId: string | null;
  eventName: string;
  section: string;
  row: string;
  quantity: number;
  price: number;
  reason: string;
  firstHeldAt: string;
  releasedAt: string | null;
}

/** The record, still-held listings first, then the most recently held. */
export async function recentPriceGuardHolds(limit = 30): Promise<{ heldNow: number; entries: PriceGuardHoldEntry[] }> {
  await dbConnect();
  const [heldNow, docs] = await Promise.all([
    PriceGuardHoldRecord.countDocuments({ releasedAt: null }),
    // null sorts first ascending, so open records lead.
    PriceGuardHoldRecord.find({}).sort({ releasedAt: 1, lastHeldAt: -1 }).limit(limit).lean(),
  ]);
  type Doc = {
    _id: unknown; eventId?: string; eventName?: string; section?: string; row?: string; quantity?: number;
    price?: number; reason?: string; firstHeldAt: Date; releasedAt?: Date | null;
  };
  return {
    heldNow,
    entries: (docs as unknown as Doc[]).map((d) => ({
      id: String(d._id),
      eventId: d.eventId ?? null,
      eventName: d.eventName ?? '',
      section: d.section ?? '',
      row: d.row ?? '',
      quantity: d.quantity ?? 0,
      price: d.price ?? 0,
      reason: d.reason ?? '',
      firstHeldAt: new Date(d.firstHeldAt).toISOString(),
      releasedAt: d.releasedAt ? new Date(d.releasedAt).toISOString() : null,
    })),
  };
}
