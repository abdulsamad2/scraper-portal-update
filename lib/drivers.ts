import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';
import { fitGlm, type GlmFit } from '@/lib/glm';
import { detectSportFromVenue } from '@/lib/venueToSport';
import { dropActivityFor } from '@/lib/dropLink';
import { ACTIVITY_LEVELS, type DropActivity } from '@/lib/dropLinkRules';
import { eventIndex, keyTime, type EventInfo } from '@/lib/eventIndex';
import { loadNlaOrders } from '@/lib/nlaData';
import { cached } from '@/lib/serverCache';

/**
 * The two models behind the Order analysis page. Server only.
 *
 * NLA causes: a logistic model over finished orders. Each factor's effect is measured with all the others held
 * equal, so a marketplace that only looks bad because its buyers buy late is not blamed for it.
 * Order drivers: a Poisson model of orders per event per day against the listings it had on sale that day
 * (inventory_snapshots), so "more orders" is not just "more listings".
 */

const DAY = 86_400_000;

export const leadLevel = (h: number) => (h < 24 ? 'Under 24 hours' : h < 72 ? '1–3 days' : h < 168 ? '3–7 days' : h < 720 ? '7–30 days' : '30+ days');
export const qtyLevel = (q: number) => (q <= 1 ? '1 ticket' : q === 2 ? '2 tickets' : q <= 4 ? '3–4 tickets' : '5+ tickets');
export const priceLevel = (p: number) => (p < 75 ? 'Under $75' : p < 150 ? '$75–150' : p < 300 ? '$150–300' : p < 600 ? '$300–600' : '$600+');
const hourLevel = (d: Date) => { const h = new Date(d.getTime() - 5 * 3_600_000).getUTCHours(); return h < 6 ? 'Night (0–6)' : h < 12 ? 'Morning (6–12)' : h < 18 ? 'Afternoon (12–18)' : 'Evening (18–24)'; };
const daysLevel = (d: number) => (d < 1 ? 'Under 1 day' : d < 3 ? '1–3 days' : d < 7 ? '3–7 days' : d < 30 ? '7–30 days' : d < 90 ? '30–90 days' : '90+ days');
const sizeLevel = (n: number) => (n < 100 ? 'Under 100' : n < 500 ? '100–500' : n < 1500 ? '500–1,500' : '1,500+');

/** The event's category; for a deleted event, the venue's sport, else a guess from the name. */
function categoryOf(e: EventInfo | undefined, venue?: string, name?: string): string {
  return e?.eventType || detectSportFromVenue(venue) || (/\bvs\.?\b|\bat\b/i.test(name ?? '') ? 'Sports, other' : 'Concert or show');
}

export interface DriversResult { fit: GlmFit; outcomes: number; n: number; from: Date; to: Date }

const SEATS = 'What the seats did before the sale';
const BEFORE_HISTORY = 'Before drop history began';

/** The order's own listing history, when it has one, is more complete than the drop tracker: it sees every change. */
function seatsLevel(origin: { source?: string; minutesListed?: number | null } | undefined, fromDrops: DropActivity | undefined): string {
  const s = origin?.source;
  if (s === 'price_cut' || s === 'drop_price_cut' || s === 'drop_undercut') return 'Price cut in the 48 hours before';
  if (s === 'drop_returned') return 'Seats vanished and came back';
  if (s === 'drop_new_seats') return (origin?.minutesListed ?? 999) < 60 ? 'New seats, under 1 hour before' : 'New seats, 1–48 hours before';
  return fromDrops?.level ?? BEFORE_HISTORY;
}

export interface SeatsGroup { level: string; orders: number; nla: number }

const SETTLED_STATUSES = new Set(['delivered', 'delivery_problem', 'confirmed', 'rejected']);

/** What makes an order end as NLA, over finished orders in [from, to). */
type NlaDriversResult = DriversResult & { seats: SeatsGroup[]; coveredFrom: Date | null; activity: Map<string, DropActivity> };

/** Kept five minutes and shared: the orders are read once (lib/nlaData) and the model fitted once per window. */
export function nlaDrivers(from: number, to: number, market?: string): Promise<NlaDriversResult> {
  return cached(`nla-drivers:${keyTime(from)}:${keyTime(to)}:${market ?? ''}`, 5 * 60_000, () => fitNlaDrivers(from, to, market));
}

async function fitNlaDrivers(from: number, to: number, market?: string): Promise<NlaDriversResult> {
  await dbConnect();
  const start = Number.isFinite(from) ? from : Date.now() - 365 * DAY;
  const [events, all] = await Promise.all([eventIndex(), loadNlaOrders({ from: start, to, market })]);
  const orders = all.filter((o) => SETTLED_STATUSES.has(String(o.status)) && o.occurs_at && o.order_date) as Array<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const when = { $gte: new Date(start), $lt: Number.isFinite(to) ? new Date(to) : undefined };
  const { byOrder: activity, coveredFrom } = await dropActivityFor(orders.map((o) => ({ order_id: String(o.order_id), order_date: o.order_date, pos_event_id: o.pos_event_id, section: o.section, row: o.row })));
  const x = orders.map((o) => ({
    'Marketplace': String(o.marketplace || 'unknown'),
    'Tickets in the order': qtyLevel(Number(o.quantity) || 1),
    'Price per ticket': priceLevel(Number(o.unit_price) || 0),
    'Time before the event': leadLevel((new Date(o.occurs_at).getTime() - new Date(o.order_date).getTime()) / 3_600_000),
    'Kind of event': categoryOf(events.get(String(o.pos_event_id)), o.venue, o.event_name),
    'Time of day (ET)': hourLevel(new Date(o.order_date)),
    [SEATS]: seatsLevel(o.origin, activity.get(String(o.order_id))),
  }));
  if (market) for (const r of x) delete (r as Record<string, string>).Marketplace;
  const y: number[] = orders.map((o) => (o.status === 'rejected' ? 1 : 0));
  const fit = fitGlm({
    family: 'logistic', x, y, minCount: 40, ridge: 1,
    reference: { Marketplace: 'viagogo', 'Tickets in the order': '2 tickets', 'Price per ticket': '$75–150', 'Time before the event': '7–30 days', 'Kind of event': 'NFL', 'Time of day (ET)': 'Afternoon (12–18)', [SEATS]: 'No drop seen' },
  });
  // The plain counts behind the seats factor, for the orders drop history covers
  const seats = [...ACTIVITY_LEVELS].map((level) => ({ level, orders: 0, nla: 0 }));
  x.forEach((r, i) => { const g = seats.find((s) => s.level === r[SEATS]); if (g) { g.orders++; g.nla += y[i]; } });
  return { fit, outcomes: y.reduce((a, b) => a + b, 0), n: y.length, from: when.$gte, to: when.$lt ?? new Date(), seats, coveredFrom, activity };
}

/** What makes listings sell, over the event-days in inventory_snapshots since `from`. */
export function orderDrivers(from: number): Promise<DriversResult & { listingDays: number }> {
  return cached(`order-drivers:${keyTime(from)}`, 5 * 60_000, () => fitOrderDrivers(from));
}

async function fitOrderDrivers(from: number): Promise<DriversResult & { listingDays: number }> {
  await dbConnect();
  const db = mongoose.connection.db!;
  const since = new Date(Number.isFinite(from) ? from : 0).toISOString().slice(0, 10);
  const [events, snaps] = await Promise.all([
    eventIndex(),
    db.collection('inventory_snapshots').find({ date: { $gte: since } }, { projection: { date: 1, mapping_id: 1, listings: 1, avgPrice: 1, byType: 1 } }).toArray(),
  ]);
  const first = snaps.reduce((m, s) => (s.date < m ? s.date : m), '9999');
  const perDay = new Map<string, number>();
  for (const o of await db.collection('orders').find({ order_date: { $gte: new Date(`${first}T00:00:00Z`) } }, { projection: { order_date: 1, pos_event_id: 1 } }).toArray()) {
    const k = `${new Date(o.order_date).toISOString().slice(0, 10)}:${o.pos_event_id}`;
    perDay.set(k, (perDay.get(k) ?? 0) + 1);
  }
  const x: Array<Record<string, string>> = [], y: number[] = [], exposure: number[] = [];
  for (const s of snaps) {
    const e = events.get(String(s.mapping_id));
    if (!s.listings || !e?.Event_DateTime) continue;
    const daysOut = (new Date(e.Event_DateTime).getTime() - new Date(`${s.date}T12:00:00Z`).getTime()) / DAY;
    if (daysOut < -0.5) continue;
    const standard = (s.byType?.Standard?.listings ?? 0) / s.listings;
    x.push({
      'Days to the event': daysLevel(daysOut),
      'Kind of event': e.eventType || 'Other',
      'Average listing price': priceLevel(Number(s.avgPrice) || 0),
      'Ticket mix': standard >= 0.5 ? 'Mostly standard' : 'Mostly resale',
      'Listings on the event': sizeLevel(s.listings),
    });
    y.push(perDay.get(`${s.date}:${s.mapping_id}`) ?? 0);
    exposure.push(s.listings);
  }
  const fit = fitGlm({
    family: 'poisson', x, y, exposure, minCount: 30, ridge: 1,
    reference: { 'Days to the event': '7–30 days', 'Kind of event': 'NBA', 'Average listing price': '$75–150', 'Ticket mix': 'Mostly standard', 'Listings on the event': '500–1,500' },
  });
  return { fit, outcomes: y.reduce((a, b) => a + b, 0), n: y.length, listingDays: exposure.reduce((a, b) => a + b, 0), from: new Date(`${first}T00:00:00Z`), to: new Date() };
}
