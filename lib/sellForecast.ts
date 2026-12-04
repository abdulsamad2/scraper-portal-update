import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';
import { cached } from '@/lib/serverCache';
import { eventIndex } from '@/lib/eventIndex';
import { learnSelling, forecastEvents, checkSelling, sellThrough, type EventDay, type Forecast, type CheckGroup } from '@/lib/sellModel';

/**
 * The learned selling forecast (lib/sellModel) for the events on sale now, from this database's own daily
 * listing record and orders. Learned again every 15 minutes from the last 28 days, inside the portal.
 */
const HISTORY_DAYS = 28, DAY = 86_400_000;
export const OUTLOOK_KEY = 'selling-outlook';

export interface EventOutlook extends Forecast {
  id: string; mappingId: string; name: string; kind: string; eventAt: string | null; listings: number;
  /** The markup each kind of ticket ships at, in percent: the event's base plus that kind's adjustment, as the CSV applies them */
  markup: { standard: number; resale: number; broker: number };
}
export interface SellingOutlook {
  events: EventOutlook[];
  /** How the method did on its newest week, or null when there is too little before it */
  check: CheckGroup[] | null;
  eventDays: number; orders: number; since: string;
  /** Where the listings sat and where the orders came from over the days on record */
  earn: ReturnType<typeof sellThrough>;
  /** The last finished day on record: the 7-day forecast covers the seven days after it */
  from: string;
}

/** Null when the account has too little daily record to learn from yet. Never throws: a page must load without it. */
export function sellingOutlook(): Promise<SellingOutlook | null> {
  // The catch sits outside the cache, so a failed read is tried again on the next view instead of being kept
  return cached(OUTLOOK_KEY, 15 * 60_000, async () => {
    {
      await dbConnect();
      const db = mongoose.connection.db!;
      const since = new Date(Date.now() - HISTORY_DAYS * DAY).toISOString().slice(0, 10);
      const [index, snaps, live] = await Promise.all([
        eventIndex(),
        db.collection('inventory_snapshots').find({ date: { $gte: since } }, { projection: { _id: 0, date: 1, mapping_id: 1, listings: 1, avgPrice: 1 } }).toArray(),
        db.collection('events').find({ Skip_Scraping: { $ne: true } }, { projection: { mapping_id: 1, Event_Name: 1, Event_DateTime: 1, eventType: 1, priceIncreasePercentage: 1, standardMarkupAdjustment: 1, resaleMarkupAdjustment: 1, brokerMarkupAdjustment: 1 } }).toArray(),
      ]);
      if (!snaps.length) return null;
      // Today's snapshot is taken just after midnight UTC: counted as a day it would hold a full day's listings
      // against a few hours of orders. The model learns from finished days, and the forecast starts with today.
      const current = new Date().toISOString().slice(0, 10);
      const first = snaps.reduce((m, s) => (s.date < m ? s.date : m), '9999'), today = snaps.reduce((m, s) => (s.date < current && s.date > m ? s.date : m), '');
      if (!today) return null;
      const perDay = new Map<string, number>();
      for (const o of await db.collection('orders').find({ order_date: { $gte: new Date(`${first}T00:00:00Z`) } }, { projection: { _id: 0, order_date: 1, pos_event_id: 1 } }).toArray()) {
        const k = `${new Date(o.order_date).toISOString().slice(0, 10)}:${o.pos_event_id}`;
        perDay.set(k, (perDay.get(k) ?? 0) + 1);
      }
      const rows: EventDay[] = [];
      const latest = new Map<string, { date: string; listings: number }>();
      for (const s of snaps) {
        const id = String(s.mapping_id), e = index.get(id);
        const eventAt = e?.Event_DateTime ? new Date(e.Event_DateTime).getTime() : NaN;
        if (!s.listings || !Number.isFinite(eventAt)) continue;
        if (s.date < current) rows.push({ id, date: s.date, daysOut: (eventAt - Date.parse(`${s.date}T12:00:00Z`)) / DAY, kind: e?.eventType || 'Other', listings: s.listings, avgPrice: Number(s.avgPrice) || 0, orders: perDay.get(`${s.date}:${id}`) ?? 0 });
        if (!latest.has(id) || s.date > latest.get(id)!.date) latest.set(id, { date: s.date, listings: s.listings });
      }
      const model = learnSelling(rows);
      if (!model) return null;
      const forecast = forecastEvents(model, rows, today);
      const events: EventOutlook[] = [];
      for (const e of live) {
        const mappingId = String(e.mapping_id), f = forecast.get(mappingId), l = latest.get(mappingId);
        // As actions/csvActions prices them: a broker listing takes the resale adjustment when it has none of its own
        const base = Number(e.priceIncreasePercentage) || 0, resaleAdj = Number(e.resaleMarkupAdjustment) || 0;
        const markup = { standard: base + (Number(e.standardMarkupAdjustment) || 0), resale: base + resaleAdj, broker: base + (Number(e.brokerMarkupAdjustment) || resaleAdj) };
        if (f && l) events.push({ ...f, id: String(e._id), mappingId, name: String(e.Event_Name ?? ''), kind: String(e.eventType || 'Other'), eventAt: e.Event_DateTime ? new Date(e.Event_DateTime).toISOString() : null, listings: l.listings, markup });
      }
      return { events, check: checkSelling(rows, today), earn: sellThrough(rows), eventDays: model.eventDays, orders: model.orders, since: first, from: today };
    }
  }).catch((e) => { console.error('[sellForecast]', e); return null; });
}
