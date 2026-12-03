'use server';
import { guardAction } from '@/lib/actionGuard';

import { loadScorecardData } from '@/lib/scorecardData';
import {
  scoreEvents, summarize, sortRows, periodOf, compareWith, totalsIn, compareMarkets, stockChange, EXCLUDE_DAYS, NEW_EVENT_DAYS,
  type ScoreStatus,
} from '@/lib/scorecard';

/**
 * The scorecard in brief for the dashboard, on the same rules as the full page:
 * this month so far, active events only, orders live from Automatiq.
 */
export async function getScorecardGlimpse() {
  await guardAction(['scorecard']);
  const data = await loadScorecardData();
  const now = Date.now();
  const period = periodOf(undefined, now); // this month
  const rows = scoreEvents(data.events, data.listingsByMappingId, data.orders, now, period);
  const s = summarize(rows);

  // Every order, as on the scorecard: counting only events still active drops each event's sales once it has played
  const active = data.orders;
  const total = totalsIn(active, period.from, period.to);
  // The same days of last month, so the comparison is fair mid-month
  const cmp = compareWith(period, now)!;
  const prev = totalsIn(active, cmp.from, cmp.to);
  const good = total.orders - total.failed, prevGood = prev.orders - prev.failed;

  const inPeriod = active.filter((o) => { const t = o.order_date ? new Date(o.order_date).getTime() : NaN; return t >= period.from && t < period.to; });
  const markets = compareMarkets(inPeriod, new Map(data.events.map((e) => [String(e.mapping_id), e.eventType || 'Untyped'])));

  const stockOf = (mappingId: string) => { const x = data.stock.get(mappingId); return stockChange(x?.first, x?.last); };
  const statuses: ScoreStatus[] = ['selling', 'quiet', 'never', 'dead', 'new'];

  return {
    live: data.live,
    periodLabel: period.label,
    excludeDays: EXCLUDE_DAYS,
    newDays: NEW_EVENT_DAYS,
    events: s.events,
    sales: good,
    salesChange: prevGood ? ((good - prevGood) / prevGood) * 100 : null,
    compare: cmp.label,
    avgSale: total.avgSale,
    seatsPerSale: total.seatsPerSale,
    failRate: total.failRate,
    failed: total.failed,
    dead: s.dead,
    deadListingsShare: s.listings ? (s.listingsDead / s.listings) * 100 : 0,
    newTotal: rows.filter((r) => r.isNew).length,
    newSelling: rows.filter((r) => r.isNew && r.orders > 0).length,
    health: statuses.map((k) => ({ key: k, n: rows.filter((r) => r.status === k).length })),
    top: sortRows(rows.filter((r) => r.orders > 0), 'sales').slice(0, 5).map((r) => ({
      id: r.id, name: r.name, type: r.type, orders: r.orders, avgSale: r.avgSale,
      share: s.orders ? (r.orders / s.orders) * 100 : 0, isNew: r.isNew,
    })),
    exclude: sortRows(rows.filter((r) => r.status === 'dead'), 'listedLongest').slice(0, 5).map((r) => ({
      id: r.id, name: r.name, type: r.type, daysActive: r.daysActive, listings: r.listings, stock: stockOf(r.mappingId),
    })),
    markets: markets.slice(0, 6).map((m) => ({ key: m.key, sales: m.sales, share: m.share, avgTicket: m.avgTicket, pricePosition: m.pricePosition })),
  };
}
