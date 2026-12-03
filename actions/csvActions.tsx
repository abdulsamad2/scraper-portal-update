/* eslint-disable @typescript-eslint/no-explicit-any */
'use server';
import { guardAction } from '@/lib/actionGuard';

const MLB_TEAMS = [
  "Yankees", "Red Sox", "Blue Jays", "Orioles", "Rays",
  "Guardians", "Twins", "Tigers", "White Sox", "Royals",
  "Astros", "Mariners", "Rangers", "Angels", "Athletics",
  "Braves", "Phillies", "Mets", "Marlins", "Nationals",
  "Brewers", "Cubs", "Cardinals", "Pirates", "Reds",
  "Dodgers", "Padres", "Diamondbacks", "Giants", "Rockies",
];

const NFL_TEAMS = [
  "Bills", "Dolphins", "Patriots", "Jets",
  "Ravens", "Bengals", "Browns", "Steelers",
  "Texans", "Colts", "Jaguars", "Titans",
  "Broncos", "Chiefs", "Raiders", "Chargers",
  "Cowboys", "Giants", "Eagles", "Commanders",
  "Bears", "Lions", "Packers", "Vikings",
  "Falcons", "Panthers", "Saints", "Buccaneers",
  "Cardinals", "Rams", "49ers", "Seahawks",
];

// Pre-computed lowercase team names — avoids recreating + lowercasing on every CSV row
const ALL_TEAMS_LOWER = [...MLB_TEAMS, ...NFL_TEAMS].map(t => t.toLowerCase());

// Tags the exporter sets itself; inventory tags matching these are not repeated.
const RESERVED_TAGS = new Set(['STANDARD', 'RESALE', 'GA_STANDARD', 'GA_RESALE']);

// Blocked state values for venue filtering (RI + ME)
const BLOCKED_STATES = ['ri', 'me', 'rhode island', 'maine'];
import dbConnect from '../lib/dbConnect';
import { ConsecutiveGroup } from '../models/seatModel';
import { SeatDrop } from '../models/seatDropModel';
import { getHoldMs, invalidateHoldCache } from '@/lib/drops';
import { Event } from '../models/eventModel';
import { logEventActivity } from '@/lib/eventHistory';
import { TcEvent } from '../models/tcEventModel';
import { SchedulerSettings } from '../models/schedulerModel';
import { AutoDeleteSettings } from '../models/autoDeleteModel';
import { ExclusionRules } from '../models/exclusionRulesModel';
import { VenueExclusion } from '../models/venueExclusionModel';
import { rulesForEvent, isExcluded as isVenueExcluded, type VenueExclusion as VenueExclusionRule, type EventForRules } from '@/lib/venueExclusionRules';
import SyncService from '../lib/syncService';
import { createErrorLog } from './errorLogActions';
import { deleteExpiredEvents, getExpiredEventsStats, deletePassedEvents, deleteDropsForPassedEvents, rememberLowSeatStops } from './autoDeleteActions';
import { deleteConsecutiveGroupsByEventIds } from './seatActions';
import { detectTimezoneFromVenueAsync, resolveVenueTimezonesBulk, getCurrentTimeInTimezone } from '../lib/timezone';
import { EvenueEvent } from '../models/evenueEventModel';
import { EVENUE_GROUPS_COLLECTION } from '../lib/evenue';
import { PipelineStage } from 'mongoose';
import {
  partitionDominated,
  dominatedBucketKey,
  ticketTypeOf,
  resolveDominatedEnabled,
  EventRowBuffer,
  type DominatedEventOverride,
} from '@/lib/dominatedListings';
import { calculateSplitConfiguration } from '@/lib/csvSplits';
import { loadGoFacts, saveExportCounts, loadExportCounts, GO_BACKTEST_DAYS } from '@/lib/scorecardData';
import { RETURN_HOLD_MIN, RETURN_HOLD_CAP_MIN, UNDERCUT_PCT, heldAfterGone, isUndercut, cutPct } from '@/lib/dropHold';
import { recordDropJoins, loadCutKeep, applyCutKeep, type HeldRow } from '@/lib/dropJoins';
import { recordListingVersions } from '@/lib/orderOrigin';
import { normalizeGoRule, matchGoRule, goHolds, goReleased, backtestGoRule, type GoGroup } from '@/lib/goRule';
import { buildCsvNoteRules, eventInternalNotes, normalizeNoteLists, includesNote, hasGoNote, GO_NOTE, type CsvNoteRules } from '@/lib/csvNotes';
import { changedEvents, dropStaleRows, type VersionMap } from '@/lib/inventoryRecheck';

/**
 * ── Combining the three scrapers in one export ────────────────────────────────
 *
 * Ticketmaster, eVenue, and tickets.com inventory live in separate collections,
 * one per scraper, so no scraper can pick up the others' events. The CSV is where
 * they come back together: all scrapers emit the same ConsecutiveGroup shape
 * and join on the same `mapping_id`, so all rows go through the identical
 * row mapper, exclusion rules and min-seat filters as Ticketmaster rows.
 */

const TICKETSCOM_GROUPS_COLLECTION = 'tc_consecutivegroups';

/** Append eVenue and tickets.com inventory to a ConsecutiveGroup pipeline, filtered the same way. */
function unionAllInventorySources(match: Record<string, any>): PipelineStage[] {
  return [
    // The filter is pushed into the sub-pipeline so Mongo never materialises
    // the whole collection just to throw most of it away.
    {
      $unionWith: { coll: EVENUE_GROUPS_COLLECTION, pipeline: [{ $match: match }] },
    } as PipelineStage,
    {
      $unionWith: { coll: TICKETSCOM_GROUPS_COLLECTION, pipeline: [{ $match: match }] },
    } as PipelineStage,
  ];
}

/**
 * Active events from all three rosters (Ticketmaster, eVenue, tickets.com).
 *
 * Rows the portal registered but the scraper has not reached yet have no
 * mapping_id and no inventory, so they are dropped here rather than joining
 * against nothing downstream.
 */
async function findActiveEventsBothSources(activeEventQuery: Record<string, any>) {
  const [tmEvents, evEvents, tcEvents] = await Promise.all([
    Event.find(activeEventQuery, { mapping_id: 1 }).read('primary').maxTimeMS(30000).lean(),
    EvenueEvent.find(activeEventQuery, { mapping_id: 1 }).maxTimeMS(30000).lean(),
    TcEvent.find(activeEventQuery, { mapping_id: 1 }).maxTimeMS(30000).lean(),
  ]);
  return [...tmEvents, ...evEvents, ...tcEvents].filter((e: any) => e.mapping_id);
}

/**
 * Per-event CSV settings from all three rosters.
 *
 * eVenue and tickets.com documents carry none of the Ticketmaster markup
 * adjustments — those platforms are primary inventory at a single markup, with
 * no resale or broker split — so those fall back to 0 and both include toggles
 * default to on, which is the same treatment a Ticketmaster event with unset
 * fields gets.
 */
async function findEventDetailsBothSources(eventMappingIds: string[]) {
  const projection = {
    mapping_id: 1, URL: 1, standardMarkupAdjustment: 1, resaleMarkupAdjustment: 1,
    brokerMarkupAdjustment: 1, priceIncreasePercentage: 1,
    includeStandardSeats: 1, includeResaleSeats: 1,
  };
  const [tmDocs, evDocs, tcDocs] = await Promise.all([
    Event.find({ mapping_id: { $in: eventMappingIds } }, projection).lean(),
    EvenueEvent.find({ mapping_id: { $in: eventMappingIds } }, projection).lean(),
    TcEvent.find({ mapping_id: { $in: eventMappingIds } }, projection).lean(),
  ]);
  return [...tmDocs, ...evDocs, ...tcDocs];
}

interface CsvRow {
  inventory_id: number;
  event_name: string;
  venue_name: string;
  event_date: string;
  event_id: string;
  quantity: number;
  section: string;
  row: string;
  seats: string;
  barcodes?: string;
  internal_notes?: string;
  public_notes?: string;
  tags?: string;
  list_price: number;
  face_price: number;
  taxed_cost: number;
  cost: number;
  hide_seats: 'Y' | 'N';
  in_hand: 'N';
  in_hand_date: string;
  instant_transfer?: 'Y' | 'N';
  files_available: 'Y' | 'N';
  split_type: 'CUSTOM' | 'DEFAULT' | 'NEVERLEAVEONE' | 'ANY';
  custom_split?: string;
  stock_type: 'ELECTRONIC' | 'HARD' | 'MOBILE_TRANSFER' | 'MOBILE_SCREENCAP' | 'PAPERLESS' | 'PAPERLESS_CARD' | 'FLASH';
  zone: 'Y' | 'N';
  shown_quantity?: number;
  passthrough?: string;
  /**
   * Internal only — never exported. Where the row sorts within its section,
   * read off its label (rank 1 = closest to the field), carried on the record
   * so the dominated-listings rule can compare a listing against better seats.
   * Only meaningful alongside `row`, which says which of the four rank scales
   * it is on — see lib/rowRank.js. CSV output is driven by COLUMN_ENCODERS, not
   * by this interface's keys, so this field cannot leak into the file. Null for
   * GA, parking and older inventory.
   */
  rowRank?: number | null;
  /** Internal only — the inventory row's _id, for the pre-upload re-check (lib/inventoryRecheck). */
  doc_id?: string;
  /** Internal only — when the inventory row was created (its last change), ms, for the listing version log. */
  listed_at?: number | null;
}

const csvColumns = [
  { id: 'inventory_id', title: 'inventory_id' },
  { id: 'event_name', title: 'event_name' },
  { id: 'venue_name', title: 'venue_name' },
  { id: 'event_date', title: 'event_date' },
  { id: 'event_id', title: 'event_id' },
  { id: 'quantity', title: 'quantity' },
  { id: 'section', title: 'section' },
  { id: 'row', title: 'row' },
  { id: 'seats', title: 'seats' },
  { id: 'barcodes', title: 'barcodes' },
  { id: 'internal_notes', title: 'internal_notes' },
  { id: 'public_notes', title: 'public_notes' },
  { id: 'tags', title: 'tags' },
  { id: 'list_price', title: 'list_price' },
  { id: 'face_price', title: 'face_price' },
  { id: 'taxed_cost', title: 'taxed_cost' },
  { id: 'cost', title: 'cost' },
  { id: 'hide_seats', title: 'hide_seats' },
  { id: 'in_hand', title: 'in_hand' },
  { id: 'in_hand_date', title: 'in_hand_date' },
  { id: 'instant_transfer', title: 'instant_transfer' },
  { id: 'files_available', title: 'files_available' },
  { id: 'split_type', title: 'split_type' },
  { id: 'custom_split', title: 'custom_split' },
  { id: 'stock_type', title: 'stock_type' },
  { id: 'zone', title: 'zone' },
  { id: 'shown_quantity', title: 'shown_quantity' },
  { id: 'passthrough', title: 'passthrough' },
];

// Retry configuration
interface RetryConfig {
  maxRetries: number;
  baseDelay: number;
  maxDelay: number;
}

const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  baseDelay: 1000, // 1 second
  maxDelay: 10000  // 10 seconds
};

// Exponential backoff with jitter
function calculateDelay(attempt: number, config: RetryConfig): number {
  const exponentialDelay = Math.min(config.baseDelay * Math.pow(2, attempt), config.maxDelay);
  const jitter = Math.random() * 0.1 * exponentialDelay;
  return exponentialDelay + jitter;
}

// Get price adjustment percentage from environment variables
function getPriceAdjustmentPercentage(): number {
  const priceAdjustmentEnv = process.env.PRICE_INCREASE_PERCENTAGE;
  if (!priceAdjustmentEnv) {
    return 0; // Default: no price adjustment
  }
  const percentage = parseFloat(priceAdjustmentEnv);
  return isNaN(percentage) ? 0 : percentage;
}

// Build a per-record exclusion filter once for a CSV run. Both the streaming
// and non-streaming paths used to call this per chunk, which fired 2 DB
// queries per chunk (Event.find + ExclusionRules.find). Hoisting those reads
// to a single round each removes O(chunks) redundant queries.
type ExclusionFilter = (record: CsvRow) => boolean;
/** Why the drop hold withheld a listing, and how far under its reference price it was. */
type DropHold = { reason: 'new_seats' | 'price_cut' | 'returned' | 'undercut'; cutPct: number | null; detectedAt: number | null };
type DropHoldFilter = ExclusionFilter & { holdOf?: (record: CsvRow) => DropHold | null };

/** A withheld listing as the drop-join log stores it. */
function heldRow(r: CsvRow, filter: DropHoldFilter): HeldRow {
  const h = filter.holdOf?.(r);
  return {
    inventory_id: r.inventory_id, event_id: r.event_id, event_name: r.event_name, event_date: r.event_date,
    section: r.section, row: r.row, seats: r.seats, quantity: r.quantity, list_price: r.list_price,
    reason: h?.reason ?? 'new_seats', cutPct: h?.cutPct ?? null, detectedAt: h?.detectedAt ?? null,
    cost: r.cost, face_price: r.face_price, tags: r.tags ?? '', listed_at: r.listed_at ?? null,
  };
}
const ALLOW_ALL: ExclusionFilter = () => true;

interface SectionRowExclusion {
  section?: string;
  excludeEntireSection?: boolean;
  excludedRows?: string[];
}

/**
 * ── Holding new drops out of the CSV ─────────────────────────────────────────
 *
 * A seat drop is unproven inventory: Ticketmaster hands seats back and takes
 * them away again, so a listing that appeared moments ago may be gone before a
 * buyer ever reaches it. Exporting it risks selling a ticket we cannot fulfil.
 *
 * So a drop is quarantined until it has been on sale for the configured hold.
 * Until then its listing is withheld from the CSV; once it matures the scraper
 * deletes the drop, it stops matching here, and the listing exports like any
 * other inventory.
 *
 * Granularity: a listing is withheld whole. Consecutive seats are sold as one
 * line, so a row that grew from 4 seats to 6 cannot export "just the original
 * 4" — the line that exists now is the six-seat one. Withholding the line is
 * the conservative reading and the only one that maps onto how inventory sells.
 */
const QUARANTINE_MAX_AGE_MIN = Number(process.env.DROP_QUARANTINE_MAX_AGE_MIN ?? 120);

async function buildDropQuarantineFilter(mappingIds: string[]): Promise<DropHoldFilter> {
  if (mappingIds.length === 0) return ALLOW_ALL;

  try {
    // A drop only quarantines while the scraper is still confirming it. If an
    // event stops being scraped its drops freeze mid-count and would withhold
    // that listing from every future export — so anything not seen recently is
    // ignored here. Failing open costs one early export; failing closed would
    // hide inventory indefinitely with nothing on screen to explain it.
    const staleCutoff = new Date(Date.now() - QUARANTINE_MAX_AGE_MIN * 60_000);
    invalidateHoldCache(); // the export reads the setting fresh; the 10 s cache is for page polling
    const holdMs = await getHoldMs(); // operator-set, shared with the scraper

    const drops = await SeatDrop.find(
      {
        status: 'active',
        // Younger than the hold: still unproven, so its listing stays out.
        detectedAt: { $gt: new Date(Date.now() - holdMs) },
        $or: [{ lastSeenAt: { $gte: staleCutoff } }, { detectedAt: { $gte: staleCutoff } }],
      },
      { eventId: 1, section: 1, row: 1, newSeats: 1, kind: 1, listPrice: 1, oldPrice: 1, detectedAt: 1, _id: 0 }
    ).lean() as unknown as Array<{
      eventId?: string; section?: string; row?: string; newSeats?: string[];
      kind?: string; listPrice?: number; oldPrice?: number; returned?: boolean; detectedAt?: Date; goneAt?: Date;
    }>;
    // Seats that vanished recently and may be back. Each return used to count as a brand-new drop, and only if the
    // tracker logged it (it did for a third); now the seats stay out for an hour after they last went gone, and an
    // hour more for every time they have done it. Independent of the tracker logging the return.
    const now = Date.now();
    const goneRows = RETURN_HOLD_MIN > 0 ? await SeatDrop.find(
      { status: 'gone', goneAt: { $gte: new Date(now - RETURN_HOLD_CAP_MIN * 60_000) } },
      { eventId: 1, section: 1, row: 1, newSeats: 1, goneAt: 1, _id: 0 }
    ).lean() as unknown as Array<{ eventId?: string; section?: string; row?: string; newSeats?: string[]; goneAt?: Date }> : [];
    const goneBlocks = new Map<string, { d: typeof goneRows[number]; times: number; last: number }>();
    for (const d of goneRows) {
      const k = `${d.eventId}|${d.section}|${d.row}|${(d.newSeats ?? []).join(',')}`;
      const b = goneBlocks.get(k) ?? goneBlocks.set(k, { d, times: 0, last: 0 }).get(k)!;
      b.times++;
      b.last = Math.max(b.last, d.goneAt ? new Date(d.goneAt).getTime() : 0);
    }
    const returned = [...goneBlocks.values()].filter((b) => heldAfterGone(b.times, b.last, now)).map((b) => ({ ...b.d, returned: true }));
    const activeDropCount = drops.length;
    drops.push(...returned);

    // A drop stores only its Event_ID, so mapping_id — which is what a CSV row
    // is keyed by — is resolved from the Event row. One batched lookup, and it
    // cannot go stale the way a copy stored on the drop would.
    const dropEventIds = [...new Set(drops.map((d) => d.eventId).filter(Boolean) as string[])];
    const eventIdToMappingId = new Map<string, string>();
    if (dropEventIds.length > 0) {
      const evs = await Event.find(
        { Event_ID: { $in: dropEventIds } },
        { Event_ID: 1, mapping_id: 1, _id: 0 }
      ).lean() as unknown as Array<{ Event_ID: string; mapping_id: string }>;
      for (const e of evs) eventIdToMappingId.set(e.Event_ID, e.mapping_id);
    }

    const wanted = new Set(mappingIds);
    const key = (mid: string, section: string, row: string) =>
      `${mid}|${String(section).trim().toUpperCase()}|${String(row).trim().toUpperCase()}`;

    // section/row → the seat numbers still under quarantine, each with why it is held (the first reason wins)
    const quarantined = new Map<string, { hold: DropHold; seats: Map<string, DropHold> }>();
    const hold = (k: string, seats: unknown[], h: DropHold) => {
      const q = quarantined.get(k) ?? quarantined.set(k, { hold: h, seats: new Map() }).get(k)!;
      for (const s of seats) { const seat = String(s).trim(); if (!q.seats.has(seat)) q.seats.set(seat, h); }
    };
    for (const d of drops) {
      const mid = d.eventId ? eventIdToMappingId.get(d.eventId) : undefined;
      if (!mid || !wanted.has(mid)) continue;
      // For seats that came back, the moment they last went gone; otherwise when the tracker saw the drop
      const detectedAt = d.returned ? (d.goneAt ? new Date(d.goneAt).getTime() : null) : (d.detectedAt ? new Date(d.detectedAt).getTime() : null);
      hold(key(mid, d.section ?? '', d.row ?? ''), d.newSeats ?? [], d.returned
        ? { reason: 'returned', cutPct: null, detectedAt }
        : d.kind === 'price_cut' ? { reason: 'price_cut', cutPct: cutPct(d.listPrice, d.oldPrice), detectedAt } : { reason: 'new_seats', cutPct: null, detectedAt });
    }
    // A new price far under everything settled in its section, whether or not the tracker called it a price cut.
    // A repriced seat gets a new row, so a row younger than the hold is a price that has not yet proven itself.
    let undercut = 0;
    if (UNDERCUT_PCT > 0) {
      const young = await ConsecutiveGroup.find(
        { mapping_id: { $in: mappingIds }, createdAt: { $gte: new Date(now - holdMs) } },
        { mapping_id: 1, section: 1, row: 1, seats: 1, 'inventory.listPrice': 1, createdAt: 1, _id: 0 }
      ).lean() as unknown as Array<{ mapping_id?: string; section?: string; row?: string; seats?: unknown[]; inventory?: { listPrice?: number }; createdAt?: Date }>;
      if (young.length > 0) {
        const settled = await ConsecutiveGroup.aggregate([
          { $match: { mapping_id: { $in: [...new Set(young.map((y) => y.mapping_id))] }, createdAt: { $lt: new Date(now - holdMs) } } },
          { $group: { _id: { m: '$mapping_id', s: '$section' }, min: { $min: '$inventory.listPrice' } } },
        ]).allowDiskUse(true) as Array<{ _id: { m: string; s: string }; min: number }>;
        const settledMin = new Map(settled.map((x) => [`${x._id.m}|${x._id.s}`, x.min]));
        for (const y of young) {
          const mid = String(y.mapping_id ?? '');
          if (!isUndercut(y.inventory?.listPrice, settledMin.get(`${mid}|${y.section}`))) continue;
          undercut++;
          hold(key(mid, y.section ?? '', y.row ?? ''), (y.seats ?? []).map((seat) => (seat as { number?: unknown })?.number ?? seat),
            { reason: 'undercut', cutPct: cutPct(y.inventory?.listPrice, settledMin.get(`${mid}|${y.section}`)), detectedAt: y.createdAt ? new Date(y.createdAt).getTime() : null });
        }
      }
    }
    if (quarantined.size === 0) return ALLOW_ALL;

    console.log(
      `[CSV] Drop hold: ${quarantined.size} section/row group(s) — ${activeDropCount} drop(s) under ${holdMs / 60000} min old, ` +
      `${returned.length} block(s) that went gone in the last ${RETURN_HOLD_CAP_MIN} min, ${undercut} new listing(s) ${UNDERCUT_PCT}%+ under their section`
    );

    const holdOf = (record: CsvRow): DropHold | null => {
      const q = quarantined.get(key(record.event_id, record.section, record.row));
      if (!q) return null;

      // GA / lawn rows carry no seat numbers, so seat-level matching is
      // impossible — withhold the whole section/row while it is quarantined.
      const seats = String(record.seats ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      if (seats.length === 0) return q.hold;

      for (const seat of seats) { const h = q.seats.get(seat); if (h) return h; }
      return null;
    };
    return Object.assign((record: CsvRow) => !holdOf(record), { holdOf });
  } catch (error) {
    // Never let a quarantine failure block an export — log and export normally.
    console.error('[CSV] Drop quarantine filter failed, exporting without it:', error);
    return ALLOW_ALL;
  }
}

/** mapping_id -> Event.inventoryVersion, or null if it could not be read (re-check then skipped). */
async function readInventoryVersions(mappingIds: string[]): Promise<VersionMap | null> {
  try {
    const docs = await Event.find(
      { mapping_id: { $in: mappingIds } },
      { mapping_id: 1, inventoryVersion: 1, _id: 0 }
    ).lean() as unknown as Array<{ mapping_id: string; inventoryVersion?: number }>;
    const versions: VersionMap = new Map();
    for (const d of docs) versions.set(d.mapping_id, d.inventoryVersion);
    return versions;
  } catch (error) {
    console.error('[CSV] Could not read inventory versions:', error);
    return null;
  }
}

/** _ids of every inventory row these events have right now, across all three sources. */
async function readLiveDocIds(mappingIds: string[]): Promise<Set<string>> {
  const match = { mapping_id: { $in: mappingIds } };
  const ids = new Set<string>();
  const cursor = ConsecutiveGroup.aggregate(
    [{ $match: match }, ...unionAllInventorySources(match), { $project: { _id: 1 } }] as PipelineStage[]
  )
    .option({ maxTimeMS: 60_000 })
    .cursor({ batchSize: 50_000 });
  try {
    for await (const d of cursor) ids.add(String(d._id));
  } finally {
    await cursor.close().catch(() => {});
  }
  return ids;
}

async function buildExclusionFilter(mappingIds: string[]): Promise<ExclusionFilter> {
  if (mappingIds.length === 0) return ALLOW_ALL;

  try {
    const [events, venueRules] = await Promise.all([
      Event.find(
        { mapping_id: { $in: mappingIds } },
        { _id: 1, mapping_id: 1, Venue: 1, eventType: 1, category: 1, subCategory: 1, 'discovery.segment': 1, 'discovery.genre': 1, 'discovery.subGenre': 1, Event_Name: 1 }
      ).lean(),
      VenueExclusion.find({ isActive: true }).lean() as unknown as Promise<VenueExclusionRule[]>,
    ]);
    if (events.length === 0) return ALLOW_ALL;

    const objectIdToMappingId = new Map<string, string>();
    const eventIds: string[] = [];
    // Venue-wide rules (lib/venueExclusionRules) resolved to each event once, keyed by mapping_id
    const venueByMappingId = new Map<string, VenueExclusionRule[]>();
    for (const e of events) {
      const oid = String(e._id);
      objectIdToMappingId.set(oid, e.mapping_id);
      eventIds.push(oid);
      const applies = venueRules.length ? rulesForEvent(e as EventForRules, venueRules) : [];
      if (applies.length) venueByMappingId.set(e.mapping_id, applies);
    }

    const rules = await ExclusionRules.find(
      { eventId: { $in: eventIds }, isActive: true }
    ).lean();

    // Key by mapping_id so per-record lookup is one Map.get against the value
    // already stored in CsvRow.event_id.
    const rulesByMappingId = new Map<string, SectionRowExclusion[]>();
    for (const rule of rules) {
      const mid = objectIdToMappingId.get(String(rule.eventId));
      const sectionRules = (rule as { sectionRowExclusions?: SectionRowExclusion[] }).sectionRowExclusions;
      if (mid && sectionRules && sectionRules.length > 0) {
        rulesByMappingId.set(mid, sectionRules);
      }
    }
    if (rulesByMappingId.size === 0 && venueByMappingId.size === 0) return ALLOW_ALL;

    return (record) => {
      const venueRulesHere = venueByMappingId.get(record.event_id);
      if (venueRulesHere && isVenueExcluded(record.section, record.row, venueRulesHere)) return false;
      const sectionRules = rulesByMappingId.get(record.event_id);
      if (!sectionRules) return true;
      for (const exclusion of sectionRules) {
        if (exclusion.section !== record.section) continue;
        if (exclusion.excludeEntireSection) return false;
        if (exclusion.excludedRows && exclusion.excludedRows.includes(record.row)) return false;
      }
      return true;
    };
  } catch (error) {
    console.error('Error loading exclusion rules:', error);
    return ALLOW_ALL;
  }
}

/**
 * ── Dominated listings ────────────────────────────────────────────────────────
 *
 * Controlled by a global switch (SchedulerSettings) plus a per-event override
 * (ExclusionRules), both off by default. The rule itself — what counts as
 * dominated, and how the two switches combine — lives in lib/dominatedListings
 * so the portal's preview and this exporter can never drift apart.
 */

/** The global switch, defaulting to off when no settings doc has been saved. */
export async function getDominatedListingsGlobalEnabled(): Promise<boolean> {
  await guardAction(['export', 'events']);
  const settings = await SchedulerSettings.findOne(
    {},
    { dominatedListingsEnabled: 1 }
  ).lean() as { dominatedListingsEnabled?: boolean } | null;
  return settings?.dominatedListingsEnabled === true;
}

/**
 * The events the rule applies to, keyed by mapping_id so the per-record lookup
 * matches the value already on CsvRow.event_id.
 *
 * Events the rule is off for are absent from the set, and an empty set
 * short-circuits the whole filter — so with the global switch off and no event
 * forcing it on, this costs one settings read and nothing else.
 */
async function loadDominatedListingsEvents(
  mappingIds: string[],
  /** Returned when the read fails. The pre-upload re-check passes the set it already has. */
  fallback: Set<string> = new Set(),
): Promise<Set<string>> {
  const enabled = new Set<string>();
  if (mappingIds.length === 0) return enabled;

  try {
    const globalEnabled = await getDominatedListingsGlobalEnabled();

    const overrides = new Map<string, DominatedEventOverride>();
    const events = await Event.find(
      { mapping_id: { $in: mappingIds } },
      { _id: 1, mapping_id: 1 }
    ).lean();
    if (events.length === 0) return enabled;

    const objectIdToMappingId = new Map<string, string>();
    const eventIds: string[] = [];
    for (const e of events) {
      const oid = String(e._id);
      objectIdToMappingId.set(oid, e.mapping_id);
      eventIds.push(oid);
    }

    const rules = await ExclusionRules.find(
      { eventId: { $in: eventIds }, isActive: true },
      { eventId: 1, dominatedListings: 1 }
    ).lean();

    for (const rule of rules) {
      const mid = objectIdToMappingId.get(String((rule as { eventId?: string }).eventId));
      if (!mid) continue;
      const override = (rule as { dominatedListings?: DominatedEventOverride }).dominatedListings;
      if (override) overrides.set(mid, override);
    }

    // Every active event is resolved, not just the ones carrying a rule: with
    // the global switch on, an event with no exclusion rules at all still
    // inherits it.
    for (const mappingId of mappingIds) {
      if (resolveDominatedEnabled(globalEnabled, overrides.get(mappingId))) enabled.add(mappingId);
    }
    return enabled;
  } catch (error) {
    console.error('Error loading dominated-listings rules:', error);
    // A settings read that failed must not silently strip inventory, so every
    // event falls back to exporting everything (or to the caller's last good set).
    return fallback;
  }
}

/**
 * Drop dominated listings for the events opted in. Records for events that have
 * not opted in, records with no rowRank (GA, parking, inventory scraped before
 * rowRank existed), records whose row label is on no rank scale, and records
 * with no usable face price pass through untouched.
 *
 * Each row shape is judged separately, and so is each ticket type: standard
 * excludes only standard, fan only fan, broker only broker. The comparison is
 * on face price, which is the same measure on all three.
 */
function applyDominatedListingsFilter(
  records: CsvRow[],
  enabledMappingIds: Set<string>,
): { kept: CsvRow[]; dropped: number } {
  if (enabledMappingIds.size === 0) return { kept: records, dropped: 0 };

  const { kept, dropped } = partitionDominated(records, (r) =>
    enabledMappingIds.has(r.event_id)
      ? {
          bucketKey: dominatedBucketKey(
            r.event_id,
            r.section,
            r.quantity,
            r.custom_split,
            ticketTypeOf({ tags: r.tags, splitType: r.split_type }),
          ),
          rowRank: r.rowRank,
          rowLabel: r.row,
          perSeatPrice: r.face_price ?? 0,
        }
      : null,
  );

  return { kept, dropped: dropped.length };
}

/**
 * Section-mode min-seat: drop every listing in a section whose surviving
 * listings total `threshold` seats or fewer. Totals are summed over the records
 * passed in, so callers pass them after every other filter — a listing that
 * never reaches the file must not hold a thin section above the threshold.
 */
function applySectionMinSeatFilter(
  records: CsvRow[],
  threshold: number,
): { kept: CsvRow[]; dropped: number } {
  const sectionTotals = new Map<string, number>();
  for (const r of records) {
    const key = `${r.event_id}|${r.section}`;
    sectionTotals.set(key, (sectionTotals.get(key) ?? 0) + r.quantity);
  }
  const kept = records.filter(r => (sectionTotals.get(`${r.event_id}|${r.section}`) ?? 0) > threshold);
  return { kept, dropped: records.length - kept.length };
}

const isBlockedVenueState = (record: CsvRow): boolean => {
  const v = (record.venue_name || '').trim().toLowerCase();
  return BLOCKED_STATES.some(s => v === s || v.endsWith(', ' + s) || v.endsWith(',' + s));
};

// Apply price adjustment (increase or decrease) to a price value
function applyPriceAdjustment(originalPrice: number): number {
  const adjustmentPercentage = getPriceAdjustmentPercentage();
  if (adjustmentPercentage === 0) {
    return originalPrice;
  }
  // Positive percentage = increase, Negative percentage = decrease
  return originalPrice * (1 + adjustmentPercentage / 100);
}

// Generic retry wrapper
async function withRetry<T>(
  operation: () => Promise<T>,
  operationName: string,
  config: RetryConfig = DEFAULT_RETRY_CONFIG
): Promise<T> {
  let lastError: Error;
  
  for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error as Error;
      
      if (attempt === config.maxRetries) {
        await createErrorLog({
          eventUrl: `RETRY_${operationName.toUpperCase().replace(/\s+/g, '_')}`,
          errorType: 'DATABASE_ERROR',
          message: lastError.message,
          stack: lastError.stack,
          metadata: {
            operation: operationName,
            attempt: attempt + 1,
            timestamp: new Date()
          }
        });
        throw lastError;
      }
      
      const delay = calculateDelay(attempt, config);
      console.warn(`[CSV] ${operationName} failed (attempt ${attempt + 1}/${config.maxRetries + 1}): ${lastError.message}. Retrying in ${Math.round(delay)}ms...`);
      
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  
  throw lastError!;
}

// Cache for resolved venue timezones within a CSV generation run
const _venueTzCache = new Map<string, string | null>();

// Shared Mongo projection for CSV chunk fetches. Only includes fields the row
// mapper actually reads.
const CSV_PROJECTION = {
  'inventory.inventoryId': 1,
  'event_name': 1,
  'venue_name': 1,
  'event_date': 1,
  'eventId': 1,
  'mapping_id': 1,
  'inventory.quantity': 1,
  'inventory.section': 1,
  'inventory.row': 1,
  'inventory.rowRank': 1,
  'seats.number': 1,
  'inventory.barcodes': 1,
  'inventory.tags': 1,
  'inventory.publicNotes': 1,
  'inventory.listPrice': 1,
  'inventory.face_price': 1,
  'inventory.taxed_cost': 1,
  'inventory.cost': 1,
  'inventory.hideSeatNumbers': 1,
  'inventory.inHandDate': 1,
  'inventory.instant_transfer': 1,
  'inventory.splitType': 1,
  'inventory.customSplit': 1,
  'inventory.stockType': 1,
  'inventory.zone': 1,
  'inventory.shown_quantity': 1,
  'inventory.passthrough': 1,
  'createdAt': 1,
} as const;

/**
 * ── Global: stop events with seats <= threshold & clear their inventory ──
 *
 * Ticketmaster only, deliberately. This clears inventory by deleting
 * ConsecutiveGroup rows, which is safe for Ticketmaster but not for eVenue: a
 * SeatScouts listing is only retired when the eVenue scraper deletes the row
 * AND sends the matching delete by inventoryId, so deleting eVenue rows from
 * here would leave those listings live with nothing left to reconcile them
 * against. To auto-stop eVenue events the same way, the check belongs in the
 * eVenue scraper's sweep, where both halves happen together.
 */
export async function stopLowSeatEvents(): Promise<{ stopped: number; eventIds: string[] }> {
  await guardAction(['export', 'events']);
  await dbConnect();
  try {
    // Read settings from DB
    const schedulerSettings = await SchedulerSettings.findOne({}).lean() as any;
    const enabled = schedulerSettings?.lowSeatAutoStop ?? false;
    const threshold = schedulerSettings?.lowSeatThreshold ?? 10;

    if (!enabled) {
      return { stopped: 0, eventIds: [] };
    }

    // Get all active events
    const activeEvents = await Event.find(
      { Skip_Scraping: false },
      { mapping_id: 1, Event_ID: 1, Event_Name: 1, Venue: 1, Event_DateTime: 1 }
    ).lean();

    if (activeEvents.length === 0) return { stopped: 0, eventIds: [] };

    const mappingIds = activeEvents
      .map((e: any) => e.mapping_id)
      .filter(Boolean);

    // Aggregate total inventory quantity per mapping_id
    const seatCounts: { _id: string; totalQty: number }[] =
      await ConsecutiveGroup.aggregate([
        { $match: { mapping_id: { $in: mappingIds } } },
        { $group: { _id: '$mapping_id', totalQty: { $sum: '$inventory.quantity' } } },
      ]);

    const qtyMap = new Map(seatCounts.map((s) => [s._id, s.totalQty]));

    // Find events whose total seats > 0 but <= threshold
    const lowSeatEvents = activeEvents.filter((ev: any) => {
      const qty = qtyMap.get(ev.mapping_id) ?? 0;
      return qty > 0 && qty <= threshold;
    });

    if (lowSeatEvents.length === 0) return { stopped: 0, eventIds: [] };

    const eventIds = lowSeatEvents.map((ev: any) => String(ev._id));
    const mappingIdsToStop = lowSeatEvents.map((ev: any) => ev.mapping_id).filter(Boolean);

    // Stop scraping
    await Event.updateMany(
      { _id: { $in: eventIds } },
      { $set: { Skip_Scraping: true } }
    );

    await logEventActivity(lowSeatEvents as Array<{ _id: unknown; mapping_id?: string; Event_ID?: string; Event_Name?: string }>, 'stop', 'low-seat');

    // Clear inventory: listings are stored under the TM Event_ID, not the Mongo _id
    const cleared = await deleteConsecutiveGroupsByEventIds(lowSeatEvents.map((ev: any) => ev.Event_ID).filter(Boolean));
    if (!cleared.success) console.error('[LowSeat] Inventory clear failed:', cleared.error);
    await rememberLowSeatStops(lowSeatEvents.map((ev: any) => ({ ...ev, seatsLeft: qtyMap.get(ev.mapping_id) ?? 0 })));

    console.log(
      `[LowSeat] Stopped ${lowSeatEvents.length} events with <= ${threshold} seats: ${mappingIdsToStop.join(', ')}`
    );

    await createErrorLog({
      eventUrl: 'LOW_SEAT_AUTO_STOP',
      errorType: 'AUTO_STOP',
      message: `Stopped ${lowSeatEvents.length} event(s) with ${threshold} or fewer seats and cleared inventory`,
      metadata: {
        threshold,
        stoppedEvents: lowSeatEvents.map((ev: any) => ({
          id: ev._id,
          mapping_id: ev.mapping_id,
          name: ev.Event_Name,
          venue: ev.Venue,
          seats: qtyMap.get(ev.mapping_id) ?? 0,
        })),
      },
    });

    return { stopped: lowSeatEvents.length, eventIds };
  } catch (error) {
    console.error('[LowSeat] Error during low-seat check:', error);
    return { stopped: 0, eventIds: [] };
  }
}

export async function generateInventoryCsv(eventUpdateFilterMinutes: number = 0) {
  await guardAction(['export', 'events'], 'export.run');
  return withRetry(async () => {
    await dbConnect();

    const mongoose = await import('mongoose');

    const startTime = Date.now();

    // Clear venue timezone cache at the start of each CSV generation run
    _venueTzCache.clear();

    // ── Stop low-seat events before generating CSV ──
    const lowSeatResult = await stopLowSeatEvents();
    if (lowSeatResult.stopped > 0) {
      console.log(`[CSV] Pre-export: stopped ${lowSeatResult.stopped} low-seat event(s)`);
    }

    try {
      let eventFilter = {};
      
      // Only include active events (Skip_Scraping: false)
      const activeEventQuery: Record<string, any> = { Skip_Scraping: false };

      // If eventUpdateFilterMinutes is provided, also filter by recently updated events
      if (eventUpdateFilterMinutes > 0) {
        const cutoffTime = new Date(Date.now() - eventUpdateFilterMinutes * 60 * 1000);
        activeEventQuery.updatedAt = { $gte: cutoffTime };
        console.log(`Filter: Active events updated within last ${eventUpdateFilterMinutes} minutes since ${cutoffTime.toISOString()}`);
      } else {
        console.log('Including all active events (Skip_Scraping: false)');
      }

      const activeEvents = await findActiveEventsBothSources(activeEventQuery);

      console.log(`Found ${activeEvents.length} active events matching filter criteria`);

      if (activeEvents.length === 0) {
        return { success: false, message: eventUpdateFilterMinutes > 0
          ? `No active events updated within the last ${eventUpdateFilterMinutes} minutes.`
          : 'No active events found (all events have Skip_Scraping enabled).' };
      }

      const eventMappingIds = activeEvents.map(event => event.mapping_id);
      eventFilter = { mapping_id: { $in: eventMappingIds } };

      // Pre-fetch ALL event details once (small — only active events) instead of
      // running $lookup per chunk. This is the single biggest speed-up.
      const eventDetailsMap = new Map<string, {
        url: string; stdAdj: number; resaleAdj: number; brokerAdj: number; defaultPct: number;
        includeStandard: boolean; includeResale: boolean;
      }>();
      const eventDocs = await findEventDetailsBothSources(eventMappingIds);
      for (const ev of eventDocs) {
        eventDetailsMap.set(ev.mapping_id, {
          url: ev.URL || '',
          stdAdj: ev.standardMarkupAdjustment ?? 0,
          resaleAdj: ev.resaleMarkupAdjustment ?? 0,
          brokerAdj: ev.brokerMarkupAdjustment ?? 0,
          defaultPct: ev.priceIncreasePercentage ?? 0,
          includeStandard: ev.includeStandardSeats !== false,
          includeResale: ev.includeResaleSeats !== false,
        });
      }
      console.log(`[CSV] Pre-fetched details for ${eventDetailsMap.size} events`);

    // Projection — only fields actually read by the row mapper. Six fields
    // (inventory.notes, inventory.in_hand, inventory.files_available, and the
    // unused fields used to be projected but were never
    // referenced; pruning them shrinks every chunk's BSON payload.
    const projection = CSV_PROJECTION;

      // Exclusion rules, drop quarantine, dominated listings and the scheduler
      // settings are read once, outside the chunk loop, and side by side —
      // they are independent reads. Event data is joined in JS from the
      // pre-fetched map above.
      // versionsBefore must be read before the inventory cursor opens: any row
      // change committed after this point moves a version the re-check sees.
      const [exclusionFilter, dropQuarantineFilter, startDominated, schedulerSettings, versionsBefore] = await Promise.all([
        buildExclusionFilter(eventMappingIds),
        buildDropQuarantineFilter(eventMappingIds),
        loadDominatedListingsEvents(eventMappingIds),
        SchedulerSettings.findOne({}).lean() as Promise<any>,
        readInventoryVersions(eventMappingIds),
      ]);
      let dominatedEvents = startDominated; // read again by the pre-upload re-check
      // Extra margin on recent price-cut and undercut drops; empty unless the setting is on (lib/cutKeep)
      const cutKeep = await loadCutKeep();
      let quarantinedCount = 0;
      const held: HeldRow[] = []; // withheld by the drop hold, for the drop-join log
      const minSeatFilter: number = schedulerSettings?.minSeatFilter ?? 0;
      const minSeatFilterMode: 'section' | 'row' = schedulerSettings?.minSeatFilterMode ?? 'section';
      const noteRules = await withEventNotes(buildCsvNoteRules(schedulerSettings), schedulerSettings);

      // Per-chunk we apply blocked-states + exclusion rules + (if row mode)
      // min-seat. Section-mode min-seat needs the full post-exclusion record
      // set to compute totals, so it runs after the loop — same as before.
      let filteredRecords: CsvRow[] = [];
      let processedCount = 0;
      let producedCount = 0;
      let excludedCount = 0;
      let chunkNum = 0;

      const rowModeMinSeat = minSeatFilter > 0 && minSeatFilterMode === 'row'
        ? (r: CsvRow) => r.quantity > minSeatFilter
        : null;

      const processChunk = async (chunkDocs: ConsecutiveGroupDocument[]) => {
        chunkNum++;
        const chunkStart = Date.now();
        // Enrich docs with event data from the pre-fetched map + apply include/exclude filter
        const enrichedDocs: ConsecutiveGroupDocument[] = [];
        for (const doc of chunkDocs) {
          const evData = doc.mapping_id ? eventDetailsMap.get(doc.mapping_id) : undefined;
          const isStandard = doc.inventory?.splitType === 'NEVERLEAVEONE';
          // Apply per-event standard/resale inclusion toggles
          if (isStandard && evData && !evData.includeStandard) continue;
          if (!isStandard && evData && !evData.includeResale) continue;

          doc.event_url = evData?.url || '';
          doc.event_std_adj = evData?.stdAdj ?? 0;
          doc.event_resale_adj = evData?.resaleAdj ?? 0;
          doc.event_broker_adj = evData?.brokerAdj ?? 0;
          doc.event_default_pct = evData?.defaultPct ?? 0;
          enrichedDocs.push(doc);
        }
        if (enrichedDocs.length > 0) {
          // In slices, stepping aside after each: the portal is one thread, and a page someone clicked waits for
          // as long as a slice takes. Each row is mapped on its own, so slicing changes nothing in the output.
          const processedBatch: CsvRow[] = [];
          for (let i = 0; i < enrichedDocs.length; i += CSV_SLICE) {
            for (const r of await processBatch(enrichedDocs.slice(i, i + CSV_SLICE), noteRules)) processedBatch.push(r);
            await new Promise((resolve) => setImmediate(resolve));
          }
          applyCutKeep(processedBatch, cutKeep);
          producedCount += processedBatch.length;
          for (const r of processedBatch) {
            if (isBlockedVenueState(r)) { excludedCount++; continue; }
            if (!exclusionFilter(r)) { excludedCount++; continue; }
            // Unproven drops are withheld until they have been on sale long enough
            if (!dropQuarantineFilter(r)) { excludedCount++; quarantinedCount++; held.push(heldRow(r, dropQuarantineFilter)); continue; }
            if (rowModeMinSeat && !rowModeMinSeat(r)) { excludedCount++; continue; }
            filteredRecords.push(r);
          }
        }
        processedCount += chunkDocs.length;
        console.log(`[CSV] Chunk ${chunkNum}: ${chunkDocs.length} docs -> ${filteredRecords.length} kept in ${Date.now() - chunkStart}ms (${processedCount} read, ${Math.round(process.memoryUsage().heapUsed / 1024 / 1024)}MB heap)`);
      };

      // One streamed pass over all three inventory collections. This used to
      // fetch every matching _id (sorted, so spilling to disk on big exports)
      // and then query each 10k-id chunk again across all three collections;
      // the cursor reads each document once, and nothing here depends on order —
      // the dominated-listings and section min-seat rules run after the loop
      // over the whole set.
      const CHUNK_SIZE = 10000;
      const cursor = ConsecutiveGroup.aggregate(
        [
          { $match: eventFilter },
          ...unionAllInventorySources(eventFilter),
          { $project: projection },
        ] as PipelineStage[],
      )
        .allowDiskUse(true)
        .option({ maxTimeMS: 15 * 60_000 })
        .cursor({ batchSize: 5000 });

      let pending: ConsecutiveGroupDocument[] = [];
      try {
        for await (const doc of cursor) {
          pending.push(doc as ConsecutiveGroupDocument);
          if (pending.length >= CHUNK_SIZE) {
            const chunk = pending;
            pending = [];
            await processChunk(chunk);
          }
        }
        if (pending.length > 0) await processChunk(pending);
      } finally {
        await cursor.close().catch(() => {});
      }

      const totalDocs = processedCount;
      console.log(`[CSV] Read ${totalDocs} inventory documents in ${chunkNum} chunk(s)`);
      if (totalDocs === 0) {
        console.log('[CSV] No matching ConsecutiveGroup documents found');
        return { success: false, message: 'No inventory data found. Check if events exist and have inventory data.' };
      }

      // Pre-upload re-check. Reading took a minute or more and the upload
      // replaces our whole book, so a row that sold or was repriced meanwhile
      // would go back on sale, and a drop detected meanwhile would skip its hold.
      // Runs before dominated / min-seat so their totals count only what ships.
      // Exclusion and dominated rules are read again too, so an edit made
      // mid-build applies to this upload. CSV_PRE_UPLOAD_RECHECK=0 turns it off.
      if (process.env.CSV_PRE_UPLOAD_RECHECK !== '0' && versionsBefore) {
        const recheckStart = Date.now();
        try {
          const [versionsAfter, lateHold, lateExclusion, lateDominated] = await Promise.all([
            readInventoryVersions(eventMappingIds),
            buildDropQuarantineFilter(eventMappingIds),
            buildExclusionFilter(eventMappingIds), // fails open to ALLOW_ALL: removes nothing extra
            loadDominatedListingsEvents(eventMappingIds, dominatedEvents), // a failed read keeps the start set
          ]);
          if (!versionsAfter) throw new Error('could not read inventory versions');
          const exported = new Set(filteredRecords.map((r) => r.event_id));
          const changed = changedEvents(exported, versionsBefore, versionsAfter);
          const live = changed.size > 0 ? await readLiveDocIds([...changed]) : new Set<string>();
          const stale = dropStaleRows(filteredRecords, changed, live);
          const afterStale = stale.kept.length;
          filteredRecords = [];
          for (const r of stale.kept) { if (lateHold(r)) filteredRecords.push(r); else held.push(heldRow(r, lateHold)); }
          const lateHeld = afterStale - filteredRecords.length;
          const afterHold = filteredRecords.length;
          filteredRecords = filteredRecords.filter(lateExclusion);
          const lateExcluded = afterHold - filteredRecords.length;
          dominatedEvents = lateDominated;
          excludedCount += stale.dropped + lateHeld + lateExcluded;
          quarantinedCount += lateHeld;
          console.log(
            `[CSV] Pre-upload re-check: ${changed.size} event(s) changed mid-build, ` +
              `${stale.dropped} stale row(s) dropped, ${lateHeld} newly held, ` +
              `${lateExcluded} newly excluded, in ${Date.now() - recheckStart}ms`
          );
        } catch (error) {
          // Failing open is today's behaviour; failing closed would block the upload
          console.error('[CSV] Pre-upload re-check failed, exporting without it:', error);
        }
      }

      // Dominated listings need the whole event in hand to judge a listing
      // against every better seat in its section, so this runs once the chunk
      // loop has produced them all. It runs before the section min-seat totals
      // so those count only the listings that actually reach the file.
      if (dominatedEvents.size > 0) {
        const beforeDominated = filteredRecords.length;
        const result = applyDominatedListingsFilter(filteredRecords, dominatedEvents);
        filteredRecords = result.kept;
        excludedCount += result.dropped;
        console.log(`[CSV] Dominated listings (${dominatedEvents.size} event(s)): removed ${result.dropped} of ${beforeDominated} listings`);
      }

      // Section-mode min-seat: totals are summed across the post-exclusion
      // records (matches the original behaviour exactly — sections whose
      // surviving rows total <= threshold are dropped).
      if (minSeatFilter > 0 && minSeatFilterMode === 'section') {
        const result = applySectionMinSeatFilter(filteredRecords, minSeatFilter);
        filteredRecords = result.kept;
        excludedCount += result.dropped;
        console.log(`[CSV] Min seat filter [section] (<= ${minSeatFilter}): removed ${result.dropped} listings`);
      }

      console.log(`[CSV] Done: ${filteredRecords.length} kept / ${producedCount} produced / ${excludedCount} excluded (${quarantinedCount} withheld as unmatured drops) (processed ${processedCount} docs in ${Date.now() - startTime}ms)`);

      if (filteredRecords.length === 0) {
        return { success: false, message: 'No inventory data found after applying exclusion rules. All records were filtered out.' };
      }

      // What each event sent, after every filter: the -gotick preview on the Export CSV page reads it
      await saveExportCounts(filteredRecords);
      await recordDropJoins(held, filteredRecords);
      recordListingVersions(filteredRecords);

      // Optimized CSV generation using streaming approach
      const csvString = await generateCsvString(filteredRecords);
    
      const endTime = Date.now();
      const duration = endTime - startTime;
      const memoryUsage = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
      
      console.log(`[CSV] ✅ Generation completed in ${duration}ms for ${filteredRecords.length} records (Peak memory: ${memoryUsage}MB)`);

      return { 
        success: true, 
        csv: csvString,
        recordCount: filteredRecords.length,
        // Listings kept off GoTickets; the rest of recordCount goes there
        goHeldCount: filteredRecords.filter((r) => hasGoNote(r.internal_notes)).length,
        excludedCount,
        generationTime: duration,
        memoryUsage
      };
    } catch (error) {
      console.error('Error generating CSV:', error);
      await createErrorLog({
        eventUrl: 'CSV_GENERATION',
        errorType: 'DATABASE_ERROR',
        message: error instanceof Error ? error.message : 'Unknown error',
        stack: error instanceof Error ? error.stack : undefined,
        metadata: {
          operation: 'generateInventoryCsv',
          timestamp: new Date()
        }
      });
      return { success: false, message: 'Failed to generate CSV.' };
    }
  }, 'CSV Generation');
}

// Interface for the document structure from MongoDB aggregation
interface ConsecutiveGroupDocument {
  _id?: string;
  createdAt?: Date | string;
  inventory?: {
    inventoryId?: number;
    quantity?: number;
    section?: string;
    row?: string;
    rowRank?: number | null;
    barcodes?: string;
    tags?: string;
    notes?: string;
    publicNotes?: string;
    listPrice?: number;
    face_price?: number;
    taxed_cost?: number;
    cost?: number;
    hideSeatNumbers?: boolean;
    in_hand?: boolean;
    inHandDate?: Date | string;
    instant_transfer?: boolean;
    files_available?: boolean;
    splitType?: string;
    customSplit?: string;
    stockType?: string;
    zone?: boolean;
    shown_quantity?: number;
    passthrough?: string;
  };
  event_name?: string;
  venue_name?: string;
  event_date?: Date | string;
  eventId?: string;
  mapping_id?: string;
  event_url?: string;
  event_std_adj?: number;
  event_resale_adj?: number;
  event_broker_adj?: number;
  event_default_pct?: number;
  seats?: Array<{ number: string | number }>;
}

// Helper function to process batches
/**
 * Adds the per-event notes rules (event pages) and, with the -gotick switch on, the
 * GoTickets-quiet events. If -gotick events can't be read, the export goes ahead without -gotick.
 */
async function withEventNotes(rules: CsvNoteRules, settings: { goQuietNote?: boolean; goRule?: unknown } | null): Promise<CsvNoteRules> {
  const out: CsvNoteRules = { ...rules };
  const own = await Event.find(
    { $or: [{ 'csvNotesAdd.0': { $exists: true } }, { 'csvNotesRemove.0': { $exists: true } }] },
    { mapping_id: 1, csvNotesAdd: 1, csvNotesRemove: 1, _id: 0 },
  ).lean() as unknown as Array<{ mapping_id?: string; csvNotesAdd?: string[]; csvNotesRemove?: string[] }>;
  if (own.length) out.perEvent = new Map(own.filter(e => e.mapping_id).map(e => [String(e.mapping_id), buildCsvNoteRules(e)]));
  if (settings?.goQuietNote) {
    try {
      const rule = normalizeGoRule(settings.goRule);
      // Read now, not remembered: which events are held is decided on this run's orders and dates
      const { facts } = await loadGoFacts({ fresh: true });
      out.goQuiet = new Set(facts.filter(f => goHolds(rule, f)).map(f => f.id));
      console.log(`[CSV] -gotick rule matches ${out.goQuiet.size} events`);
    } catch (e) {
      console.error('[CSV] GoTickets-quiet events unavailable, exporting without -gotick:', e);
    }
  }
  return out;
}

/** Rows mapped between two pauses of the scheduled build: about 10–20 ms of work */
const CSV_SLICE = 1000;

async function processBatch(batch: ConsecutiveGroupDocument[], noteRules: CsvNoteRules): Promise<CsvRow[]> {
  // Resolve timezones for all unique venues in this batch (bulk, with DB cache + geocoding fallback)
  const uniqueVenues = [...new Set(batch.map(d => d.venue_name).filter(Boolean))] as string[];
  const unresolvedVenues = uniqueVenues.filter(v => !_venueTzCache.has(v));
  if (unresolvedVenues.length > 0) {
    const resolved = await resolveVenueTimezonesBulk(unresolvedVenues);
    for (const [venue, tz] of resolved) {
      _venueTzCache.set(venue, tz);
    }
  }

  // "Today" per venue timezone and internal notes per event name are the same
  // for every listing of an event, but used to be recomputed on every row — a
  // fresh Intl.DateTimeFormat and a 62-team scan each time. Worked out once here.
  const todayByTz = new Map<string, string>();
  const todayIn = (tz: string) => {
    let today = todayByTz.get(tz);
    if (today === undefined) {
      today = getCurrentTimeInTimezone(tz).toISOString().slice(0, 10);
      todayByTz.set(tz, today);
    }
    return today;
  };
  const notesByEvent = new Map<string, string>();
  const internalNotesFor = (eventName: string, mappingId: string) => {
    const key = `${mappingId}|${eventName}`;
    let notes = notesByEvent.get(key);
    if (notes === undefined) {
      const lower = eventName.toLowerCase();
      // Default flags (plus -geek on MLB/NFL events, -go on GoTickets-quiet ones), then the page's add/remove lists
      notes = eventInternalNotes(ALL_TEAMS_LOWER.some(team => lower.includes(team)), !!noteRules.goQuiet?.has(mappingId), noteRules, noteRules.perEvent?.get(mappingId));
      notesByEvent.set(key, notes);
    }
    return notes;
  };

  return batch.map(doc => {
    const inventory = doc.inventory;
    const isResale = inventory?.splitType !== 'NEVERLEAVEONE';

    // Detect GA/Lawn rows — scraper stores synthetic row names like "GA1", "GA2", etc.
    const row = inventory?.row || '';
    const isGALawn = /^GA\d+$/i.test(row);

    // Apply per-ticket-type markup adjustment on top of already-marked-up listPrice.
    // Formula: adjustedPrice = listPrice * (1 + (defaultPct + adj) / 100) / (1 + defaultPct / 100)
    // Broker resale (tag contains "broker") uses brokerAdj; falls back to resaleAdj if brokerAdj is 0.
    const rawListPrice = inventory?.listPrice || 0;
    const defaultPct = doc.event_default_pct ?? 0;
    const isBroker = isResale && /broker/i.test(inventory?.tags || '');
    const brokerAdj = doc.event_broker_adj ?? 0;
    const resaleAdjVal = doc.event_resale_adj ?? 0;
    const adj = isBroker
      ? (brokerAdj !== 0 ? brokerAdj : resaleAdjVal)
      : isResale ? resaleAdjVal : (doc.event_std_adj ?? 0);
    const adjustedListPrice = defaultPct !== 0 || adj !== 0
      ? rawListPrice * (1 + (defaultPct + adj) / 100) / (1 + defaultPct / 100)
      : rawListPrice;

    // Pre-compute expensive operations with null safety
    // GA/Lawn seats have synthetic seat numbers — clear them so Sync doesn't see fake numbers
    const seatsString = isGALawn ? '' :
      (doc.seats && doc.seats.length > 0 ?
        doc.seats.map((seat: { number: string | number }) => String(seat.number)).join(',') : '');
    const eventDateString = doc.event_date ?
      new Date(doc.event_date).toISOString() : '';

    // In-hand date logic: if event is today or in the past (in venue's timezone),
    // use the event date as in-hand date so Sync doesn't reject it.
    // Otherwise use the stored inHandDate (typically event date - 1 day).
    let inHandDateString = inventory?.inHandDate
      ? new Date(inventory.inHandDate).toISOString().slice(0, 10) : '';
    if (doc.event_date) {
      const eventDateOnly = new Date(doc.event_date).toISOString().slice(0, 10);
      const venueTz = doc.venue_name ? _venueTzCache.get(doc.venue_name) ?? null : null;
      if (venueTz) {
        if (eventDateOnly <= todayIn(venueTz)) {
          inHandDateString = eventDateOnly;
        }
      }
      // No fallback — if timezone can't be detected even with live API, keep the stored inHandDate
    }

    // Calculate split configuration. Passes the DB `customSplit` (written by the
    // scraper from TM's sellableQuantities) as the preferred source for resale.
    const { finalSplitType, customSplit } = calculateSplitConfiguration(
      inventory?.quantity || 0,
      inventory?.splitType,
      inventory?.customSplit,
    );

    // Check if row is SRO and handle public notes accordingly
    const isSRO = row.toUpperCase() === 'SRO';
    const existingPublicNotes = inventory?.publicNotes || '';
    const publicNotes = isSRO
      ? (existingPublicNotes ? `${existingPublicNotes} - STANDING ROOM ONLY` : 'STANDING ROOM ONLY')
      : existingPublicNotes;

    // Tags: GA tickets get GA_STANDARD / GA_RESALE, regular tickets get STANDARD / RESALE.
    // Any extra tags stored on the inventory (anything other than the reserved
    // STANDARD/RESALE/GA_* values) are appended so they survive the export.
    const isStandard = inventory?.splitType === 'NEVERLEAVEONE';
    const baseTag = isGALawn
      ? (isStandard ? 'GA_STANDARD' : 'GA_RESALE')
      : (isStandard ? 'STANDARD' : 'RESALE');
    // Prefer specific inventory tags (e.g. "RESALE BROKER") over the generic base.
    // Tags are emitted uppercased; fall back to the base tag when none are present.
    const extraTags = (inventory?.tags || '')
      .split(',')
      .map(t => t.trim().toUpperCase())
      .filter(t => t.length > 0 && !RESERVED_TAGS.has(t));
    const tags = extraTags.length > 0 ? extraTags.join(',') : baseTag;

    return {
      inventory_id: inventory?.inventoryId || 0,
      event_name: doc.event_name || "",
      venue_name: doc.venue_name || "",
      event_date: eventDateString,
      event_id: doc.mapping_id || "",
      quantity: inventory?.quantity || 0,
      section: inventory?.section || "",
      row: inventory?.row || "",
      seats: seatsString,
      barcodes: inventory?.barcodes || "",
      internal_notes: internalNotesFor(doc.event_name || "", doc.mapping_id || ""),
      public_notes: publicNotes,
      tags,
      list_price: Number(adjustedListPrice.toFixed(2)),
      face_price: Number((inventory?.face_price || inventory?.cost || 0).toFixed(2)),
      taxed_cost: Number((inventory?.taxed_cost || inventory?.cost || 0).toFixed(2)),
      cost: Number((inventory?.cost || 0).toFixed(2)),
      hide_seats: inventory?.hideSeatNumbers ? "Y" : "N",
      in_hand: "N", // Always set to "N" as per original code
      in_hand_date: inHandDateString,
      instant_transfer: inventory?.instant_transfer ? "Y" : "N",
      files_available: "N",
      split_type: finalSplitType,
      custom_split: customSplit,
      stock_type:
        (inventory?.stockType as CsvRow["stock_type"]) || "ELECTRONIC",
      zone: isGALawn ? "Y" : "N",
      shown_quantity: inventory?.shown_quantity || undefined,
      passthrough: inventory?.passthrough || "",
      rowRank: typeof inventory?.rowRank === 'number' ? inventory.rowRank : null,
      doc_id: doc._id ? String(doc._id) : undefined,
      listed_at: doc.createdAt ? new Date(doc.createdAt).getTime() : null,
    } as CsvRow;
  });
}

// CSV cell encoders — one regex pass instead of four .includes() calls per
// cell, and known-safe columns (numbers, Y/N enums, ISO dates) skip the
// escape check entirely. With ~28 columns × N rows the old encoder did
// ~112×N substring scans; this brings it to ~10×N regex tests on the
// columns that can actually contain commas/quotes/newlines.
const CSV_NEEDS_ESCAPE_RE = /[",\r\n]/;

function escapeMaybe(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = typeof value === 'string' ? value : String(value);
  if (CSV_NEEDS_ESCAPE_RE.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function asNumberOrEmpty(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'number' ? (value as number).toString() : String(value);
}

function asSafeString(value: unknown): string {
  if (value === null || value === undefined) return '';
  return value as string;
}

type ColEncoder = (value: unknown) => string;
const COLUMN_ENCODERS: Array<{ id: keyof CsvRow; encode: ColEncoder }> = [
  { id: 'inventory_id', encode: asNumberOrEmpty },
  { id: 'event_name', encode: escapeMaybe },
  { id: 'venue_name', encode: escapeMaybe },
  { id: 'event_date', encode: asSafeString },
  { id: 'event_id', encode: escapeMaybe },
  { id: 'quantity', encode: asNumberOrEmpty },
  { id: 'section', encode: escapeMaybe },
  { id: 'row', encode: escapeMaybe },
  { id: 'seats', encode: escapeMaybe },
  { id: 'barcodes', encode: escapeMaybe },
  { id: 'internal_notes', encode: escapeMaybe },
  { id: 'public_notes', encode: escapeMaybe },
  { id: 'tags', encode: escapeMaybe },
  { id: 'list_price', encode: asNumberOrEmpty },
  { id: 'face_price', encode: asNumberOrEmpty },
  { id: 'taxed_cost', encode: asNumberOrEmpty },
  { id: 'cost', encode: asNumberOrEmpty },
  { id: 'hide_seats', encode: asSafeString },
  { id: 'in_hand', encode: asSafeString },
  { id: 'in_hand_date', encode: asSafeString },
  { id: 'instant_transfer', encode: asSafeString },
  { id: 'files_available', encode: asSafeString },
  { id: 'split_type', encode: asSafeString },
  { id: 'custom_split', encode: escapeMaybe },
  { id: 'stock_type', encode: asSafeString },
  { id: 'zone', encode: asSafeString },
  { id: 'shown_quantity', encode: asNumberOrEmpty },
  { id: 'passthrough', encode: escapeMaybe },
];
const CSV_HEADER_LINE = csvColumns.map(c => c.title).join(',');

function encodeRow(record: CsvRow): string {
  const cells = new Array<string>(COLUMN_ENCODERS.length);
  for (let i = 0; i < COLUMN_ENCODERS.length; i++) {
    const col = COLUMN_ENCODERS[i];
    cells[i] = col.encode(record[col.id]);
  }
  return cells.join(',');
}

// Build the full CSV in memory for the non-stream path. Single header push,
// per-chunk row encoding, periodic event-loop yields.
async function generateCsvString(records: CsvRow[]): Promise<string> {
  const out: string[] = [CSV_HEADER_LINE];
  const CHUNK_SIZE = 1000;
  for (let i = 0; i < records.length; i += CHUNK_SIZE) {
    const end = Math.min(i + CHUNK_SIZE, records.length);
    const lines = new Array<string>(end - i);
    for (let j = i; j < end; j++) {
      lines[j - i] = encodeRow(records[j]);
    }
    out.push(lines.join('\n'));

    if (i > 0 && (i / CHUNK_SIZE) % 5 === 0) {
      await new Promise(resolve => {
        if (typeof setImmediate !== 'undefined') setImmediate(resolve);
        else setTimeout(resolve, 0);
      });
    }
  }
  return out.join('\n');
}

function recordsToCsvChunk(records: CsvRow[]): string {
  const lines = new Array<string>(records.length);
  for (let i = 0; i < records.length; i++) {
    lines[i] = encodeRow(records[i]);
  }
  return lines.join('\n');
}

// Streaming CSV generator — yields CSV text chunks as they're produced.
// This keeps the HTTP connection alive so reverse proxies don't 504.
export async function* generateInventoryCsvStream(
  eventUpdateFilterMinutes: number = 0
): AsyncGenerator<{ type: 'header' | 'data' | 'done'; text?: string; recordCount?: number; excludedCount?: number; generationTime?: number; error?: string }> {
  await guardAction(['export'], 'export.run');
  await dbConnect();

  const startTime = Date.now();
  _venueTzCache.clear();

  // Emit the header line first thing so the browser receives bytes within
  // milliseconds. The prep work below (stopLowSeatEvents, event lookups,
  // exclusion filter, id pipeline, section-total pre-aggregation) can take
  // 10s+; without an early byte the client/iframe connection times out and
  // disconnects mid-stream before any data flows.
  yield { type: 'header', text: CSV_HEADER_LINE + '\n' };

  // ── Stop low-seat events before streaming CSV ──
  const lowSeatResult = await stopLowSeatEvents();
  if (lowSeatResult.stopped > 0) {
    console.log(`[CSV-Stream] Pre-export: stopped ${lowSeatResult.stopped} low-seat event(s)`);
  }

  // Load min seat filter setting
  const schedulerSettings = await SchedulerSettings.findOne({}).lean() as any;
  const minSeatFilter = schedulerSettings?.minSeatFilter ?? 0;
  const minSeatFilterMode = schedulerSettings?.minSeatFilterMode ?? 'section';
  const noteRules = await withEventNotes(buildCsvNoteRules(schedulerSettings), schedulerSettings);

  try {
    const activeEventQuery: Record<string, any> = { Skip_Scraping: false };
    if (eventUpdateFilterMinutes > 0) {
      const cutoffTime = new Date(Date.now() - eventUpdateFilterMinutes * 60 * 1000);
      activeEventQuery.updatedAt = { $gte: cutoffTime };
    }

    const activeEvents = await findActiveEventsBothSources(activeEventQuery);

    if (activeEvents.length === 0) {
      const msg = eventUpdateFilterMinutes > 0
        ? `No active events updated within the last ${eventUpdateFilterMinutes} minutes.`
        : 'No active events found (all events have Skip_Scraping enabled).';
      // Header already streamed — surface the reason as a visible line in the file.
      yield { type: 'data', text: `ERROR: ${msg}\n` };
      yield { type: 'done', error: msg };
      return;
    }

    const eventMappingIds = activeEvents.map(event => event.mapping_id);
    const eventFilter = { mapping_id: { $in: eventMappingIds } };

    const eventDetailsMap = new Map<string, {
      url: string; stdAdj: number; resaleAdj: number; brokerAdj: number; defaultPct: number;
      includeStandard: boolean; includeResale: boolean;
    }>();
    const eventDocs = await findEventDetailsBothSources(eventMappingIds);
    for (const ev of eventDocs) {
      eventDetailsMap.set(ev.mapping_id, {
        url: ev.URL || '',
        stdAdj: ev.standardMarkupAdjustment ?? 0,
        resaleAdj: ev.resaleMarkupAdjustment ?? 0,
        brokerAdj: ev.brokerMarkupAdjustment ?? 0,
        defaultPct: ev.priceIncreasePercentage ?? 0,
        includeStandard: ev.includeStandardSeats !== false,
        includeResale: ev.includeResaleSeats !== false,
      });
    }

    const projection = CSV_PROJECTION;

    // Build the per-record exclusion filter once. This used to be re-fetched
    // (Event.find + ExclusionRules.find) inside every chunk iteration; for an
    // export with N chunks that was 2N redundant DB round-trips.
    const exclusionFilter = await buildExclusionFilter(eventMappingIds);
    const dropQuarantineFilter = await buildDropQuarantineFilter(eventMappingIds);
    const cutKeep = await loadCutKeep();
    const dominatedEvents = await loadDominatedListingsEvents(eventMappingIds);
    let quarantinedCount = 0;

    // Two rules need a whole event in hand before any of its rows can go out:
    // dominated listings compares a listing against every better seat in its
    // section, and section-mode min-seat totals a section over the listings
    // that survive every other filter. Either can need rows from a later chunk,
    // so rows for an affected event are held back until that event has been
    // read in full. Held per event, not in one pile: the walk below goes event
    // by event, so each one is released as soon as the walk moves past it and
    // the stream keeps producing bytes instead of going silent until the last
    // chunk.
    const sectionMinSeat = minSeatFilter > 0 && minSeatFilterMode === 'section';
    const holdsEvent = (eventId: string) => sectionMinSeat || dominatedEvents.has(eventId);
    const eventDeferred = new EventRowBuffer<CsvRow>();
    let dominatedDropped = 0;
    let sectionMinSeatDropped = 0;

    const flushDeferred = (rows: CsvRow[]): string | null => {
      let kept = rows;
      if (dominatedEvents.size > 0) {
        const result = applyDominatedListingsFilter(kept, dominatedEvents);
        kept = result.kept;
        totalExcluded += result.dropped;
        dominatedDropped += result.dropped;
      }
      if (sectionMinSeat) {
        const result = applySectionMinSeatFilter(kept, minSeatFilter);
        kept = result.kept;
        totalExcluded += result.dropped;
        sectionMinSeatDropped += result.dropped;
      }
      if (kept.length === 0) return null;
      totalRecords += kept.length;
      return recordsToCsvChunk(kept) + '\n';
    };

    const CHUNK_SIZE = 10000;
    const idPipeline: PipelineStage[] = [
      { $match: eventFilter },
      ...unionAllInventorySources(eventFilter),
      // Ordering by event only matters when something is being held back; the
      // plain _id order is left alone otherwise.
      dominatedEvents.size > 0 || sectionMinSeat
        ? { $sort: { mapping_id: 1 as const, _id: 1 as const } }
        : { $sort: { _id: 1 as const } },
      { $project: { _id: 1, mapping_id: 1 } },
    ];
    const allIds: Array<{ _id: string; mapping_id?: string }> = await ConsecutiveGroup.aggregate(idPipeline, {
      allowDiskUse: true, maxTimeMS: 60000,
    });
    const totalDocs = allIds.length;

    if (totalDocs === 0) {
      yield { type: 'data', text: 'ERROR: No inventory data found.\n' };
      yield { type: 'done', error: 'No inventory data found.' };
      return;
    }

    let totalRecords = 0;
    let totalExcluded = 0;

    for (let i = 0; i < totalDocs; i += CHUNK_SIZE) {
      const chunkSlice = allIds.slice(i, i + CHUNK_SIZE);
      const chunkIds = chunkSlice.map(d => d._id);

      const chunkDocs: ConsecutiveGroupDocument[] = await ConsecutiveGroup.aggregate(
        [
          { $match: { _id: { $in: chunkIds } } },
          ...unionAllInventorySources({ _id: { $in: chunkIds } }),
          { $project: projection },
        ] as PipelineStage[],
        { allowDiskUse: true, maxTimeMS: 120000 }
      );

      if (chunkDocs.length > 0) {
        const enrichedDocs: ConsecutiveGroupDocument[] = [];
        for (const doc of chunkDocs) {
          const evData = doc.mapping_id ? eventDetailsMap.get(doc.mapping_id) : undefined;
          const isStandard = doc.inventory?.splitType === 'NEVERLEAVEONE';
          if (isStandard && evData && !evData.includeStandard) continue;
          if (!isStandard && evData && !evData.includeResale) continue;
          doc.event_url = evData?.url || '';
          doc.event_std_adj = evData?.stdAdj ?? 0;
          doc.event_resale_adj = evData?.resaleAdj ?? 0;
          doc.event_broker_adj = evData?.brokerAdj ?? 0;
          doc.event_default_pct = evData?.defaultPct ?? 0;
          enrichedDocs.push(doc);
        }

        if (enrichedDocs.length > 0) {
          const processedBatch = await processBatch(enrichedDocs, noteRules);
          applyCutKeep(processedBatch, cutKeep);
          const beforeBatchFilters = processedBatch.length;
          // Single-pass filter: blocked states + exclusion rules + row-mode
          // min-seat. Section-mode min-seat and dominated listings
          // need the whole event, so those rows are held and judged in
          // flushDeferred once the event has been read in full.
          const filtered: CsvRow[] = [];
          let deferredInBatch = 0;
          for (const r of processedBatch) {
            if (isBlockedVenueState(r)) continue;
            if (!exclusionFilter(r)) continue;
            // Unproven drops are withheld until they have been on sale long enough
            if (!dropQuarantineFilter(r)) { quarantinedCount++; continue; }
            if (minSeatFilter > 0 && !sectionMinSeat && r.quantity <= minSeatFilter) continue;
            if (holdsEvent(r.event_id)) {
              eventDeferred.hold(r.event_id, r);
              deferredInBatch++;
              continue;
            }
            filtered.push(r);
          }
          // Deferred rows are not excluded — they are still being judged.
          totalExcluded += beforeBatchFilters - filtered.length - deferredInBatch;

          if (filtered.length > 0) {
            totalRecords += filtered.length;
            yield { type: 'data', text: recordsToCsvChunk(filtered) + '\n' };
          }
        }
      }

      // The ids are walked event by event, so every held event except the one
      // straddling this chunk's tail has now been read in full and can be
      // judged and released. Reading mapping_id off the id slice rather than
      // the fetched docs keeps this correct however Mongo orders the chunk.
      if (eventDeferred.size > 0) {
        const boundaryEvent = chunkSlice[chunkSlice.length - 1]?.mapping_id;
        for (const rows of eventDeferred.releaseCompleted(boundaryEvent)) {
          const text = flushDeferred(rows);
          if (text) yield { type: 'data', text };
        }
      }

      // Yield control between chunks
      await new Promise(resolve => (typeof setImmediate !== 'undefined' ? setImmediate : setTimeout)(resolve, 0));
    }

    // Whatever the last chunk was still holding.
    for (const rows of eventDeferred.releaseAll()) {
      const text = flushDeferred(rows);
      if (text) yield { type: 'data', text };
    }
    if (dominatedEvents.size > 0) {
      console.log(`[CSV Stream] Dominated listings active on ${dominatedEvents.size} event(s): removed ${dominatedDropped} listings`);
    }
    if (sectionMinSeat) {
      console.log(`[CSV Stream] Min seat filter [section] (<= ${minSeatFilter}): removed ${sectionMinSeatDropped} listings`);
    }

    const duration = Date.now() - startTime;
    console.log(`[CSV Stream] Completed in ${duration}ms: ${totalRecords} records, ${totalExcluded} excluded (${quarantinedCount} withheld as unmatured drops)`);

    if (totalRecords === 0) {
      yield { type: 'data', text: 'ERROR: No inventory data found after applying exclusion rules.\n' };
      yield { type: 'done', error: 'No inventory data found after applying exclusion rules.' };
      return;
    }

    yield { type: 'done', recordCount: totalRecords, excludedCount: totalExcluded, generationTime: duration };
  } catch (error) {
    console.error('[CSV Stream] Error:', error);
    await createErrorLog({
      eventUrl: 'CSV_GENERATION_STREAM',
      errorType: 'DATABASE_ERROR',
      message: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined,
      metadata: { operation: 'generateInventoryCsvStream', timestamp: new Date() }
    });
    // Header already streamed — surface the failure inside the file too.
    yield { type: 'data', text: 'ERROR: Failed to generate CSV.\n' };
    yield { type: 'done', error: 'Failed to generate CSV.' };
  }
}

export async function uploadCsvToSyncService(csvContent: string): Promise<{ success: boolean; message: string; uploadId?: string }> {
  await guardAction(['export', 'events'], 'export.run');
  return withRetry(async () => {
    try {
      // Get sync service credentials from environment variables
      const companyId = process.env.SYNC_COMPANY_ID;
      const apiToken = process.env.SYNC_API_TOKEN;
      
      if (!companyId || !apiToken) {
        throw new Error('Sync service credentials not configured. Please set SYNC_COMPANY_ID and SYNC_API_TOKEN environment variables.');
      }
      
      // Validate CSV content — reject anything with zero data rows (including
      // header-only uploads). A CSV with just the header is "blank" from the
      // receiver's perspective and must never be pushed to sync.
      if (!csvContent || csvContent.trim().length === 0) {
        throw new Error('CSV content is empty or invalid');
      }
      const nonEmptyLines = csvContent.split('\n').filter(l => l.trim().length > 0);
      if (nonEmptyLines.length <= 1) {
        throw new Error(`Refusing to upload blank CSV (${nonEmptyLines.length} line${nonEmptyLines.length === 1 ? '' : 's'} — header only, no data rows).`);
      }
      
      // Initialize sync service
      const syncService = new SyncService(companyId, apiToken);
      
      // Upload CSV content to sync service with timeout
      const uploadPromise = syncService.uploadCsvContentToSync(csvContent);
      const timeoutPromise = new Promise((_, reject) => {
        setTimeout(() => reject(new Error('Upload timeout after 180 seconds')), 180000);
      });
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      const result = await Promise.race([uploadPromise, timeoutPromise]) as any;
      
      // Log detailed server response for debugging
      console.log('=== SERVER UPLOAD RESPONSE ===');
      console.log('Full server response:', JSON.stringify(result, null, 2));
      console.log('Response type:', typeof result);
      console.log('Response keys:', Object.keys(result || {}));
      console.log('==============================');
      
      if ('success' in result && result.success) {
        // Update database with upload status
        await updateSchedulerSettings({
          lastUploadAt: new Date(),
          lastUploadStatus: 'success',
          lastUploadId: (result as { uploadId?: string })?.uploadId
        });
        
        console.log('✅ CSV content uploaded to sync service successfully');
        console.log('Upload ID:', (result as { uploadId?: string })?.uploadId);
        
        return {
          success: true,
          message: 'CSV uploaded to sync service successfully',
          uploadId: (result as { uploadId?: string }).uploadId
        };
      } else {
        console.log('❌ Upload failed - Server response indicates failure');
        console.log('Error message from server:', (result as { message?: string })?.message);
        throw new Error((result as { message?: string }).message || 'Upload failed');
      }
    } catch (error) {
      console.error('Error uploading to sync service:', error);
      
      // Update database with error status
      try {
        await updateSchedulerSettings({
          lastUploadAt: new Date(),
          lastUploadStatus: 'failed',
          lastUploadError: error instanceof Error ? error.message : 'Unknown error occurred'
        });
      } catch (dbError) {
        console.error('Error updating database with upload status:', dbError);
      }
      
      throw error; // Re-throw for retry mechanism
    }
  }, 'CSV Upload', {
    maxRetries: 5, // More retries for upload
    baseDelay: 2000, // Longer delay for network operations
    maxDelay: 30000
  }).catch(error => {
    return {
      success: false,
      message: `Failed to upload CSV to sync service after retries: ${error instanceof Error ? error.message : 'Unknown error'}`
    };
  });
}

export async function deleteInventoryBatchFromSync(inventoryIds: string[]): Promise<{ success: boolean; message: string; successful: string[]; failed: string[] }> {
  await guardAction(['export', 'events'], 'export.run');
  try {
    // Get sync service credentials from environment variables
    const companyId = process.env.SYNC_COMPANY_ID;
    const apiToken = process.env.SYNC_API_TOKEN;
    
    if (!companyId || !apiToken) {
      throw new Error('Sync service credentials not configured. Please set SYNC_COMPANY_ID and SYNC_API_TOKEN environment variables.');
    }
    
    if (!inventoryIds || inventoryIds.length === 0) {
      return {
        success: true,
        message: 'No inventory IDs provided for deletion',
        successful: [],
        failed: []
      };
    }
    
    // Initialize sync service
    const syncService = new SyncService(companyId, apiToken);
    
    // Delete specific inventory items
    const result = await syncService.deleteInventoryBatch(inventoryIds);
    
    console.log('Raw sync service response:', JSON.stringify(result, null, 2));
    
    // Check the actual deletion count from the response
    const deletedCount = (result as { deleted?: number })?.deleted ?? 0;
    const totalRequested = inventoryIds.length;
    
    console.log(`Sync service deletion summary: ${deletedCount}/${totalRequested} items deleted`);
    
    if (deletedCount === 0) {
      console.warn('⚠️  No items were deleted from sync service. This could mean:');
      console.warn('   - Inventory IDs do not exist in sync service');
      console.warn('   - Items were already deleted');
      console.warn('   - API endpoint format issue');
    }
    
    // If we get here without an error, sync service reported success
    // Check common success indicators or assume success if no error was thrown
    const isSuccess = ('success' in result && result.success) || 
                      ('status' in result && result.status === 'success') ||
                      ('error' in result && !result.error) ||
                      !('error' in result); // If no explicit error field, assume success
    
    if (isSuccess) {
      const actuallyDeleted = (result as { deleted?: number })?.deleted ?? 0;
      console.log(`Successfully processed deletion request: ${actuallyDeleted}/${inventoryIds.length} inventory items deleted from sync service`);
      
      return {
        success: true,
        message: `Successfully processed deletion request: ${actuallyDeleted}/${inventoryIds.length} inventory items deleted from sync service`,
        successful: actuallyDeleted > 0 ? inventoryIds.slice(0, actuallyDeleted) : [],
        failed: actuallyDeleted < inventoryIds.length ? inventoryIds.slice(actuallyDeleted) : []
      };
    } else {
      throw new Error((result as { message?: string })?.message || 'Batch inventory deletion failed');
    }
  } catch (error) {
    console.error('Error deleting inventory batch from sync service:', error);
    
    return {
      success: false,
      message: `Failed to delete inventory batch from sync service: ${error instanceof Error ? error.message : 'Unknown error'}`,
      successful: [],
      failed: inventoryIds
    };
  }
}

// Database settings functions
/**
 * Which active events the team notes (-geek) land on: the export adds them when
 * the event name contains an MLB or NFL team name. For the Export CSV page.
 */
export async function getTeamNoteMatches(): Promise<{ active: number; matched: number; byLeague: { MLB: number; NFL: number }; examples: Array<{ name: string; team: string; league: 'MLB' | 'NFL' }> }> {
  await guardAction(['export', 'events']);
  await dbConnect();
  const events = await Event.find({ Skip_Scraping: false }, { Event_Name: 1, _id: 0 }).lean() as Array<{ Event_Name?: string }>;
  const teams = [...MLB_TEAMS.map((t) => [t, 'MLB'] as const), ...NFL_TEAMS.map((t) => [t, 'NFL'] as const)];
  const byLeague = { MLB: 0, NFL: 0 };
  const examples: Array<{ name: string; team: string; league: 'MLB' | 'NFL' }> = [];
  let matched = 0;
  for (const e of events) {
    const name = e.Event_Name ?? '';
    const lower = name.toLowerCase();
    const hit = teams.find(([t]) => lower.includes(t.toLowerCase()));
    if (!hit) continue;
    matched++;
    byLeague[hit[1]]++;
    if (examples.length < 6) examples.push({ name, team: hit[0], league: hit[1] });
  }
  return { active: events.length, matched, byLeague, examples };
}

/**
 * What a -gotick rule does, for the Export CSV page: which events match, and how much
 * of the last scheduled export (after dominated listings and every other filter)
 * would still go to GoTickets versus carry -gotick. Event pages' Always / Never count too.
 */
export async function previewGoRule(rawRule: unknown) {
  await guardAction(['export', 'events']);
  const rule: GoGroup = normalizeGoRule(rawRule);
  // Facts are cached; the last export's counts are one small document, read fresh
  const [{ facts, history }, lastExport, settings, overrides] = await Promise.all([
    loadGoFacts(),
    loadExportCounts(),
    SchedulerSettings.findOne({}, { csvNotesAdd: 1, csvNotesRemove: 1, goQuietNote: 1, goRule: 1 }).lean() as Promise<{ csvNotesAdd?: string[]; csvNotesRemove?: string[]; goQuietNote?: boolean; goRule?: unknown } | null>,
    Event.find({ $or: [{ 'csvNotesAdd.0': { $exists: true } }, { 'csvNotesRemove.0': { $exists: true } }] }, { mapping_id: 1, csvNotesAdd: 1, csvNotesRemove: 1, _id: 0 }).lean() as unknown as
      Promise<Array<{ mapping_id?: string; csvNotesAdd?: string[]; csvNotesRemove?: string[] }>>,
  ]);
  const page = buildCsvNoteRules(settings);
  const own = new Map(overrides.filter(e => e.mapping_id).map(e => [String(e.mapping_id), buildCsvNoteRules(e)]));
  // Held: matches and is not released (near the event / trial) right now
  const matched = facts.filter(f => goHolds(rule, f));
  const matchedIds = new Set(matched.map(f => f.id));
  // The exact notes the export would write, so page-wide and per-event lists are honoured
  const getsGo = (id: string) => hasGoNote(eventInternalNotes(false, matchedIds.has(id), page, own.get(id)));
  // The saved switch and rule: what the export applies today
  const savedRule = normalizeGoRule(settings?.goRule);
  const savedIds = new Set(settings?.goQuietNote ? facts.filter(f => goHolds(savedRule, f)).map(f => f.id) : []);
  const savedGetsGo = (id: string) => hasGoNote(eventInternalNotes(false, savedIds.has(id), page, own.get(id)));
  const held = { events: 0, rows: 0, seats: 0 }, sent = { events: 0, rows: 0, seats: 0 };
  // On GoTickets now: by the -gotick the last export really carried, or, for an
  // export saved before that was recorded, by the saved rule.
  const actualSent = { events: 0, rows: 0, seats: 0 };
  for (const [id, c] of lastExport.byEvent) {
    const t = getsGo(id) ? held : sent;
    t.events++; t.rows += c.rows; t.seats += c.seats;
    if (!(c.goHeld ?? savedGetsGo(id))) { actualSent.events++; actualSent.rows += c.rows; actualSent.seats += c.seats; }
  }
  const byCategory = new Map<string, number>();
  for (const f of matched) byCategory.set(f.category, (byCategory.get(f.category) ?? 0) + 1);
  return {
    active: facts.length,
    matched: matched.length,
    categories: [...new Set(facts.map(f => f.category))].sort(),
    byCategory: [...byCategory].sort((a, b) => b[1] - a[1]),
    lastExportAt: lastExport.at,
    held, sent, actualSent,
    // GoTickets sales on today's events this rule would have kept from happening
    pastCheck: { days: GO_BACKTEST_DAYS, ...backtestGoRule(history, Date.now() - GO_BACKTEST_DAYS * 86_400_000,
      (h, f) => hasGoNote(eventInternalNotes(false, goHolds(rule, f), page, own.get(h.fact.id)))) },
    forcedAlways: [...own.values()].filter(r => includesNote(r.add, GO_NOTE)).length,
    forcedNever: [...own.values()].filter(r => r.remove.has(GO_NOTE)).length,
    // Most seats held back first
    examples: [...matched].sort((a, b) => b.seats - a.seats).slice(0, 10)
      .map(f => ({ name: f.name, category: f.category, seats: f.seats, daysActive: f.daysActive, daysSinceGoSale: f.daysSinceGoSale, sales: f.sales })),
  };
}

/** An event's notes for its event page: its own lists, why each automatic note applies, and the result. */
export async function getEventCsvNotes(eventId: string) {
  await guardAction(['export', 'events']);
  await dbConnect();
  const ev = await Event.findById(eventId, { mapping_id: 1, Event_Name: 1, csvNotesAdd: 1, csvNotesRemove: 1 }).lean() as unknown as
    { mapping_id?: string; Event_Name?: string; csvNotesAdd?: string[]; csvNotesRemove?: string[] } | null;
  if (!ev) return { error: 'Event not found' as const };
  const settings = await SchedulerSettings.findOne({}, { csvNotesAdd: 1, csvNotesRemove: 1, goQuietNote: 1, goRule: 1 }).lean() as { csvNotesAdd?: string[]; csvNotesRemove?: string[]; goQuietNote?: boolean; goRule?: unknown } | null;
  const lower = (ev.Event_Name ?? '').toLowerCase();
  const team = [...MLB_TEAMS, ...NFL_TEAMS].find(t => lower.includes(t.toLowerCase())) ?? null;
  const fact = await loadGoFacts().then(d => d.facts.find(f => f.id === String(ev.mapping_id)) ?? null).catch(() => null);
  const savedRule = normalizeGoRule(settings?.goRule);
  const quiet = fact && goHolds(savedRule, fact) ? fact : null;
  // Only worth saying when the rule matches but lets the event through anyway
  const released = fact && matchGoRule(savedRule, fact) ? goReleased(savedRule, fact) : null;
  const goSwitch = !!settings?.goQuietNote;
  const own = normalizeNoteLists(ev);
  const global = buildCsvNoteRules(settings);
  return {
    own,
    global: normalizeNoteLists(settings),
    team,
    go: { switchOn: goSwitch, quiet: !!quiet, fact, released },
    // Without this event's lists, then with them
    withoutOwn: eventInternalNotes(!!team, goSwitch && !!quiet, global),
    result: eventInternalNotes(!!team, goSwitch && !!quiet, global, buildCsvNoteRules(own)),
  };
}

/** Saves an event's own add/remove notes lists (a note in both stays in add). */
export async function setEventCsvNotes(eventId: string, csvNotesAdd: string[], csvNotesRemove: string[]) {
  await guardAction(['export', 'events'], 'events.edit');
  if (!eventId || !Array.isArray(csvNotesAdd) || !Array.isArray(csvNotesRemove)) return { error: 'Invalid input' };
  await dbConnect();
  const lists = normalizeNoteLists({ csvNotesAdd, csvNotesRemove });
  const res = await Event.updateOne({ _id: eventId }, { $set: lists }).maxTimeMS(5000);
  return res.matchedCount ? { success: true, ...lists } : { error: 'Event not found' };
}

export async function getSchedulerSettings() {
  await guardAction(['export', 'events']);
  await dbConnect();
  try {
    return await SchedulerSettings.findOne({}) || await SchedulerSettings.create({});
  } catch (error) {
    console.error('Error getting scheduler settings:', error);
    throw error;
  }
}

export async function updateSchedulerSettings(updates: {
  lastUploadAt?: Date;
  lastUploadStatus?: 'success' | 'failed' | 'cleared' | 'clear_failed';
  lastUploadId?: string;
  lastUploadError?: string;
  lastClearAt?: Date;
  scheduleRateMinutes?: number;
  uploadToSync?: boolean;
  isScheduled?: boolean;
  eventUpdateFilterMinutes?: number;
  nextRunAt?: Date;
  totalRuns?: number;
  lowSeatAutoStop?: boolean;
  lowSeatThreshold?: number;
  minSeatFilter?: number;
  minSeatFilterMode?: 'row' | 'section';
  dominatedListingsEnabled?: boolean;
  goQuietNote?: boolean;
  goRule?: GoGroup;
  csvNotesAdd?: string[];
  csvNotesRemove?: string[];
}) {
  await guardAction(['export', 'events'], 'export.run');
  await dbConnect();
  try {
    return await SchedulerSettings.findOneAndUpdate({}, updates, { new: true, upsert: true });
  } catch (error) {
    console.error('Error updating scheduler settings:', error);
    throw error;
  }
}

// Auto-Delete Settings functions
export async function getAutoDeleteSettings() {
  await guardAction(['export', 'events']);
  await dbConnect();
  try {
    const settings = await AutoDeleteSettings.findOne().lean();
    if (!settings) {
      const created = await AutoDeleteSettings.create({
        isEnabled: false,
        stopBeforeMinutes: 120,
        scheduleIntervalMinutes: 15
      });
      return JSON.parse(JSON.stringify(created));
    }
    return JSON.parse(JSON.stringify(settings));
  } catch (error) {
    console.error('Error getting auto-delete settings:', error);
    throw error;
  }
}

export async function updateAutoDeleteSettings(updates: {
  isEnabled?: boolean;
  stopBeforeMinutes?: number;
  scheduleIntervalMinutes?: number;
  postEventDeleteEnabled?: boolean;
  postEventDeleteHoursAfter?: number;
  lastRunAt?: Date;
  nextRunAt?: Date;
  totalRuns?: number;
  totalEventsDeleted?: number;
  lastRunStats?: {
    eventsChecked: number;
    eventsDeleted: number;
    eventsStopped: number;
    deletedEventIds: string[];
    errors: string[];
  };
}) {
  await guardAction(['export', 'events'], 'export.run');
  await dbConnect();
  try {
    const result = await AutoDeleteSettings.findOneAndUpdate(
      {},
      { ...updates, updatedAt: new Date() },
      { new: true, upsert: true }
    ).lean();
    return JSON.parse(JSON.stringify(result));
  } catch (error) {
    console.error('Error updating auto-delete settings:', error);
    throw error;
  }
}

// Auto-Delete Functions
export async function runAutoDelete() {
  await guardAction(['export', 'events'], 'export.run');
  try {
    const settings = await getAutoDeleteSettings();
    if (!settings.isEnabled) {
      return {
        success: false,
        message: 'Auto-delete is disabled'
      };
    }

    const stats = await deleteExpiredEvents(settings.stopBeforeMinutes ?? 120, settings.lowSeatThreshold ?? 20);

    // Drops for events that have already started are dead weight regardless of
    // whether the event row itself is being removed, so this is not gated on
    // the hard-delete toggle below.
    const passedDrops = await deleteDropsForPassedEvents();
    const dropMsg = passedDrops.deleted > 0
      ? ` Removed ${passedDrops.deleted} seat drop${passedDrops.deleted > 1 ? 's' : ''} for passed events.`
      : '';

    // Post-event hard-delete: permanently remove events N hours after they pass
    let postDeleteMsg = '';
    if (settings.postEventDeleteEnabled) {
      const hours = settings.postEventDeleteHoursAfter ?? 12;
      const postStats = await deletePassedEvents(hours);
      if (postStats.deleted > 0) {
        postDeleteMsg = ` Permanently deleted ${postStats.deleted} past event${postStats.deleted > 1 ? 's' : ''} (${hours}h after event date).`;
      }
    }

    // Update settings with run statistics
    const intervalMinutes = settings.scheduleIntervalMinutes || 15;
    const nextRunDate = new Date(Date.now() + intervalMinutes * 60 * 1000);
    await updateAutoDeleteSettings({
      lastRunAt: new Date(),
      ...(isNaN(nextRunDate.getTime()) ? {} : { nextRunAt: nextRunDate }),
      totalRuns: (settings.totalRuns || 0) + 1,
      totalEventsDeleted: settings.totalEventsDeleted + stats.eventsDeleted + stats.lowSeatStopped,
      lastRunStats: {
        eventsChecked: stats.totalEventsChecked,
        eventsDeleted: stats.eventsDeleted,
        eventsStopped: stats.eventsStopped,
        deletedEventIds: stats.deletedEventIds,
        errors: stats.errors
      }
    });

    const lowMsg = stats.lowSeatStopped > 0 ? ` Low-seat stopped: ${stats.lowSeatStopped}.` : '';
    return {
      success: true,
      message: `Auto-delete completed. Stopped ${stats.eventsStopped} events and cleared inventory for ${stats.eventsDeleted} events.${lowMsg}${dropMsg}${postDeleteMsg}`,
      stats
    };
  } catch (error) {
    console.error('Error running auto-delete:', error);
    return {
      success: false,
      message: `Auto-delete failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

export async function getAutoDeletePreview(stopBeforeMinutes?: number) {
  await guardAction(['export', 'events']);
  try {
    const settings = await getAutoDeleteSettings();
    const minutes = stopBeforeMinutes ?? settings.stopBeforeMinutes ?? 120;
    const preview = await getExpiredEventsStats(minutes);

    return {
      ...preview,
      stopBeforeMinutes: minutes
    };
  } catch (error) {
    console.error('Error getting auto-delete preview:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
      count: 0,
      events: []
    };
  }
}
